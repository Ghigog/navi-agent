import { describe, expect, it } from 'vitest';
import {
  checkVersion,
  encode,
  isClose,
  parseSurfaceFrame,
  PROTOCOL_VERSION,
  type WireEvent,
} from '../src/shared/protocol.js';

const hello = {
  t: 'hello', v: 1, token: 'tok', surface: { id: 'desktop-mac', kind: 'desktop' },
  capabilities: ['screen', 'ui'], lastSeq: 4182, epoch: 'e9f1',
};
const parse = (x: unknown) => parseSurfaceFrame(JSON.stringify(x));

describe('parseSurfaceFrame', () => {
  it('returns a typed hello with every field', () => {
    expect(parse(hello)).toEqual(hello);
  });

  it('closes 4000 on malformed JSON, unknown t, non-object, or a send whose text is not a string', () => {
    for (const raw of ['{nope', '[]', '"hi"', JSON.stringify({ t: 'dance' }), JSON.stringify({ text: 'x' }),
      JSON.stringify({ t: 'send', text: 5 })]) {
      const r = parseSurfaceFrame(raw);
      expect(isClose(r) && r.code).toBe(4000);
      expect(isClose(r) && r.reason).toMatch(/\S/);
    }
  });

  it('rejects a hello with a bad kind, a non-integer lastSeq or a missing token', () => {
    expect(parse({ ...hello, surface: { id: 'x', kind: 'toaster' } })).toMatchObject({ code: 4000 });
    expect(parse({ ...hello, lastSeq: 1.5 })).toMatchObject({ code: 4000 });
    expect(parse({ ...hello, token: undefined })).toMatchObject({ code: 4000 });
  });

  it('drops non-string capabilities and duplicates', () => {
    expect(parse({ ...hello, capabilities: ['ui', 3, 'ui', ''] })).toMatchObject({ capabilities: ['ui'] });
  });

  it('parses each command and drops optional fields of the wrong type', () => {
    expect(parse({ t: 'send', text: 'hi', context: { cursor: { x: 1 } } })).toEqual({ t: 'send', text: 'hi', context: { cursor: { x: 1 } } });
    expect(parse({ t: 'send', text: 'hi', context: 'no' })).toEqual({ t: 'send', text: 'hi' });
    expect(parse({ t: 'cancel', turn: 'x', halt: true })).toEqual({ t: 'cancel', halt: true });
    expect(parse({ t: 'answer', id: 3, yes: true })).toEqual({ t: 'answer', id: 3, yes: true });
    expect(parse({ t: 'answer', id: 3, yes: 'true' })).toMatchObject({ code: 4000 });
    expect(parse({ t: 'remark_action', action: 'dismiss' })).toEqual({ t: 'remark_action', action: 'dismiss' });
    expect(parse({ t: 'remark_action', action: 'mute', id: 'r1' })).toEqual({ t: 'remark_action', action: 'mute', id: 'r1' });
    expect(parse({ t: 'remark_action', action: 'mute', id: 7 })).toEqual({ t: 'remark_action', action: 'mute' });
    expect(parse({ t: 'feedback', turn: 2, up: false })).toEqual({ t: 'feedback', turn: 2, up: false });
    expect(parse({ t: 'result', callId: 'c-1', ok: false, reason: 'denied' })).toEqual({ t: 'result', callId: 'c-1', ok: false, reason: 'denied' });
    expect(parse({ t: 'result', callId: 'c-1', ok: true, data: { a: 1 } })).toEqual({ t: 'result', callId: 'c-1', ok: true, data: { a: 1 } });
    expect(parse({ t: 'ack', seq: -1 })).toMatchObject({ code: 4000 });
    expect(parse({ t: 'ack', seq: 9 })).toEqual({ t: 'ack', seq: 9 });
    expect(parse({ t: 'presence', foreground: true })).toEqual({ t: 'presence', foreground: true });
    expect(parse({ t: 'caps', capabilities: ['screen'] })).toEqual({ t: 'caps', capabilities: ['screen'] });
    expect(parse({ t: 'clear_logs' })).toEqual({ t: 'clear_logs' });
    expect(parse({ t: 'query', id: 1, name: 'notes:get' })).toEqual({ t: 'query', id: 1, name: 'notes:get' });
    expect(isClose(parse({ t: 'query', id: 1, name: '' }))).toBe(true);
  });

  it('keeps image/* entries with data on a send, drops others, and caps at four', () => {
    const img = { mime: 'image/jpeg', data: 'AAAA' };
    expect(parse({ t: 'send', text: 'look', images: [img, { mime: 'text/plain', data: 'x' }, { mime: 'image/png', data: '' }, 7] }))
      .toEqual({ t: 'send', text: 'look', images: [img] });
    expect(parse({ t: 'send', text: 'x', images: [{ mime: 'text/plain', data: 'x' }] })).toEqual({ t: 'send', text: 'x' });
    const r = parse({ t: 'send', text: 'x', images: Array(6).fill(img) });
    expect(!isClose(r) && r.t === 'send' && r.images?.length).toBe(4);
  });

  it('parses draft_answer; edit needs text, send and discard drop it', () => {
    expect(parse({ t: 'draft_answer', id: 2, action: 'edit', text: 'hi' })).toEqual({ t: 'draft_answer', id: 2, action: 'edit', text: 'hi' });
    const r = parse({ t: 'draft_answer', id: 2, action: 'edit' });
    expect(isClose(r) && r.code).toBe(4000);
    expect(isClose(r) && r.reason).toMatch(/text/);
    expect(parse({ t: 'draft_answer', id: 2, action: 'send', text: 'x' })).toEqual({ t: 'draft_answer', id: 2, action: 'send' });
    expect(parse({ t: 'draft_answer', id: 2, action: 'discard' })).toEqual({ t: 'draft_answer', id: 2, action: 'discard' });
    expect(parse({ t: 'draft_answer', id: 2, action: 'nope' })).toMatchObject({ code: 4000 });
    expect(parse({ t: 'draft_answer', id: 'x', action: 'send' })).toMatchObject({ code: 4000 });
  });

  it('parses activity and rejects a malformed one', () => {
    const event = { app: { bundleId: 'com.x', name: 'X' }, at: 5 };
    expect(parse({ t: 'activity', event: { ...event, extra: 1 } })).toEqual({ t: 'activity', event });
    expect(parse({ t: 'activity', event: { app: {}, at: 5 } })).toMatchObject({ code: 4000 });
  });
});

describe('checkVersion', () => {
  it('accepts the current and previous version', () => {
    expect(checkVersion(PROTOCOL_VERSION)).toBeNull();
    expect(checkVersion(PROTOCOL_VERSION - 1)).toBeNull();
  });

  it('closes 4002 naming the supported range for v 7', () => {
    const r = checkVersion(7);
    expect(r?.code).toBe(4002);
    expect(r?.reason).toContain('1 to 2');
  });
});

describe('encode', () => {
  it('round-trips an event frame', () => {
    const event: WireEvent = { type: 'user', text: 'hi', from: 'desktop-mac' };
    const frame = { t: 'event', seq: 1, at: 2, turn: 3, event } as const;
    expect(JSON.parse(encode(frame))).toEqual(frame);
  });
});
