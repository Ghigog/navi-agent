import { describe, expect, it, vi } from 'vitest';
import { createSurfaceEvents } from '../src/main/surface-events.js';
import { FAILURE_KINDS, stateEvent } from '../src/shared/failures.js';
import type { EventFrame, WireEvent } from '../src/shared/protocol.js';

let seq = 0;
const frame = (event: WireEvent): EventFrame => ({ t: 'event', seq: ++seq, at: 0, turn: 1, event });
const emotion = (name: string): WireEvent => ({
  type: 'emotion', emotion: name, relationship: 'friend', tint: { r: 1, g: 2, b: 3 },
} as WireEvent);

function setup(voiceOn = false) {
  const chat = { send: vi.fn(), show: vi.fn(), focus: vi.fn() };
  const fairy = { send: vi.fn(), show: vi.fn(), focus: vi.fn() };
  const bubble = vi.fn();
  const out = { push: vi.fn(), finish: vi.fn(), stop: vi.fn() };
  const events = createSurfaceEvents({
    chat, fairy, bubble, voice: { enabled: () => voiceOn, out: () => out }, surfaceId: 'desktop',
  });
  return { events, chat, fairy, bubble, out };
}

describe('surface events', () => {
  it('shows how she feels when she comes close, before she says anything', () => {
    const { events, fairy } = setup();
    events.handle(frame(emotion('sadness')));
    fairy.send.mockClear();
    events.handle(frame({ type: 'near' }));
    expect(fairy.send.mock.calls.map((c) => c[0])).toEqual(['emoji']);
  });

  it('streams a reply to the chat window and toggles busy on the fairy', () => {
    const { events, chat, fairy } = setup();
    for (const e of [{ type: 'start' }, { type: 'delta', text: 'Hi' }, { type: 'done', text: 'Hi', cancelled: false }] as WireEvent[]) {
      events.handle(frame(e));
    }
    expect(chat.send.mock.calls.map((c) => (c[1] as WireEvent).type)).toEqual(['start', 'delta', 'done']);
    expect(fairy.send.mock.calls.filter((c) => c[0] === 'busy')).toEqual([['busy', true], ['busy', false]]);
  });

  it('tints on every emotion and shows an emoji only when the emotion changes', () => {
    const { events, fairy } = setup();
    events.handle(frame(emotion('curiosity')));
    events.handle(frame(emotion('curiosity')));
    events.handle(frame(emotion('happiness')));
    const sent = fairy.send.mock.calls.map((c) => c[0]);
    expect(sent.filter((c) => c === 'tint')).toHaveLength(3);
    // The first reading is a baseline, the repeat is no change: one emoji, for curiosity -> happiness.
    expect(sent.filter((c) => c === 'emoji')).toHaveLength(1);
  });

  it('answers a kind or mean message with its emoji and a glow or dim, one emoji a turn', () => {
    const { events, fairy } = setup();
    const said = (channel: string) => fairy.send.mock.calls.filter((c) => c[0] === channel).map((c) => c[1]);
    events.handle(frame(emotion('fear')));
    events.handle(frame({ type: 'start' }));
    events.handle(frame({ ...emotion('fear'), reaction: 'mean' } as WireEvent));
    // The same turn then changes her emotion: the hurt emoji was this turn's, so nothing more.
    events.handle(frame(emotion('sadness')));
    events.handle(frame({ type: 'done', text: 'oh', cancelled: false }));
    expect(said('glow')).toEqual(['mean']);
    expect(said('emoji')).toHaveLength(1);
    expect(['🥺', '😞']).toContain(said('emoji')[0]);

    events.handle(frame({ type: 'start' }));
    events.handle(frame({ ...emotion('sadness'), reaction: 'kind' } as WireEvent));
    expect(said('glow')).toEqual(['mean', 'kind']);
    expect(['💖', '🥰', '✨']).toContain(said('emoji')[1]);
  });

  it('shows an emoji when the intensity of her emotion steps up', () => {
    const { events, fairy } = setup();
    events.handle(frame({ ...emotion('fear'), intensity: 1 } as WireEvent));
    events.handle(frame({ ...emotion('fear'), intensity: 2 } as WireEvent));
    events.handle(frame({ ...emotion('fear'), intensity: 1 } as WireEvent));
    expect(fairy.send.mock.calls.filter((c) => c[0] === 'emoji')).toHaveLength(1);
    expect(fairy.send.mock.calls.filter((c) => c[0] === 'glow')).toHaveLength(0);
  });

  it('brings her bubble up for a turn she started herself (a touch, a bid), and only for that', () => {
    const onOwnTurn = vi.fn();
    const events = createSurfaceEvents({
      chat: { send: vi.fn() }, fairy: { send: vi.fn() }, bubble: vi.fn(),
      voice: { enabled: () => false, out: () => null }, surfaceId: 'desktop', onOwnTurn,
    });
    events.handle(frame({ type: 'start' }));
    expect(onOwnTurn).not.toHaveBeenCalled();
    events.handle(frame({ type: 'start', own: true }));
    expect(onOwnTurn).toHaveBeenCalledTimes(1);
  });

  it('brings her bubble up for her answer to something said here, not to another surface', () => {
    const onOwnTurn = vi.fn();
    const events = createSurfaceEvents({
      chat: { send: vi.fn() }, fairy: { send: vi.fn() }, bubble: vi.fn(),
      voice: { enabled: () => false, out: () => null }, surfaceId: 'desktop', onOwnTurn,
    });
    events.handle(frame({ type: 'user', text: 'hi', from: 'telegram' } as WireEvent));
    events.handle(frame({ type: 'start' }));
    expect(onOwnTurn).not.toHaveBeenCalled();
    events.handle(frame({ type: 'user', text: "Don't worry about it.", from: 'desktop' } as WireEvent));
    events.handle(frame({ type: 'start' }));
    expect(onOwnTurn).toHaveBeenCalledTimes(1);
    // Only the turn that answers it.
    events.handle(frame({ type: 'start' }));
    expect(onOwnTurn).toHaveBeenCalledTimes(1);
  });

  it('sends a reminder to the bubble and never shows or focuses a window', () => {
    const { events, chat, fairy, bubble } = setup(true);
    events.handle(frame({ type: 'reminder', text: 'stand up' }));
    expect(bubble).toHaveBeenCalledWith('⏰ stand up');
    expect(chat.send).toHaveBeenCalledWith('chat:event', { type: 'reminder', text: 'stand up' });
    for (const w of [chat, fairy]) {
      expect(w.show).not.toHaveBeenCalled();
      expect(w.focus).not.toHaveBeenCalled();
    }
  });

  it('speaks the reply when voice output is on, and stays quiet when it is off', () => {
    const on = setup(true);
    on.events.handle(frame({ type: 'delta', text: 'Hi' }));
    on.events.handle(frame({ type: 'done', text: 'Hi', cancelled: false }));
    expect(on.out.push).toHaveBeenCalledWith('Hi');
    expect(on.out.finish).toHaveBeenCalled();

    const off = setup(false);
    off.events.handle(frame({ type: 'delta', text: 'Hi' }));
    expect(off.out.push).not.toHaveBeenCalled();
  });

  it('says she is speaking the moment the turn starts, not once the first sentence is ready (NAV-182)', () => {
    const { events, chat } = setup(true);
    events.handle(frame({ type: 'start' }));
    // The chat window's typewriter has to know this before any text arrives, or it races ahead
    // of her voice and shows the whole reply before piper has produced a sound.
    expect(chat.send).toHaveBeenCalledWith('chat:speaking', true);

    const { events: off, chat: offChat } = setup(false);
    off.handle(frame({ type: 'start' }));
    expect(offChat.send).not.toHaveBeenCalledWith('chat:speaking', true);
  });

  it('ends a failed turn without a word, and leaves a turn alone on busy', () => {
    const { events, chat, fairy, bubble, out } = setup(true);
    events.handle(frame({ type: 'start' }));
    events.handle(frame({ type: 'state', state: 'busy', kind: 'busy', accepted: false, from: 'desktop' }));
    expect(fairy.send.mock.calls.filter((c) => c[0] === 'busy')).toEqual([['busy', true]]);
    expect(out.stop).toHaveBeenCalledTimes(1);

    events.handle(frame({ type: 'state', state: 'asleep', kind: 'model_unreachable' }));
    expect(fairy.send.mock.calls.filter((c) => c[0] === 'busy')).toEqual([['busy', true], ['busy', false]]);
    expect(out.stop).toHaveBeenCalledTimes(2);
    expect(out.push).not.toHaveBeenCalled();
    expect(bubble).not.toHaveBeenCalled();
    expect(chat.send).toHaveBeenCalledWith('chat:event', { type: 'state', state: 'asleep', kind: 'model_unreachable' });
  });

  it("does not repeat this desktop's own message, but shows one from another surface", () => {
    const { events, chat } = setup();
    events.handle(frame({ type: 'user', text: 'mine', from: 'desktop' }));
    events.handle(frame({ type: 'user', text: 'from phone', from: 'telegram' }));
    expect(chat.send).toHaveBeenCalledTimes(1);
    expect(chat.send).toHaveBeenCalledWith('chat:event', { type: 'user', text: 'from phone', from: 'telegram' });
  });

  it('replays the last provider and emotion to a chat window that loaded late', () => {
    const { events, chat } = setup();
    events.handle(frame({ type: 'provider', model: 'm', remote: false }));
    events.handle(frame(emotion('curiosity')));
    chat.send.mockClear();
    events.replayState();
    expect(chat.send.mock.calls.map((c) => (c[1] as WireEvent).type)).toEqual(['provider', 'emotion']);
  });

  it('pushes each mcp event to the open Settings window', () => {
    const settings = { send: vi.fn() };
    const chat = { send: vi.fn() };
    const events = createSurfaceEvents({
      chat, fairy: { send: vi.fn() }, settings, bubble: vi.fn(),
      voice: { enabled: () => false, out: () => null }, surfaceId: 'desktop',
    });
    const servers = [{ name: 'files', state: 'connected', tools: 7 }];
    events.handle(frame({ type: 'mcp', servers } as unknown as WireEvent));
    expect(settings.send).toHaveBeenCalledWith('mcp:servers', servers);
  });

  it('forwards body events to the fairy and reports asleep, ready and looking (NAV-158)', () => {
    const chat = { send: vi.fn() };
    const fairy = { send: vi.fn() };
    const onAsleep = vi.fn();
    const onLooking = vi.fn();
    const events = createSurfaceEvents({
      chat, fairy, bubble: vi.fn(), voice: { enabled: () => false, out: () => null }, surfaceId: 'desktop', onAsleep, onLooking,
    });
    const send = (event: WireEvent): void => events.handle(frame(event));
    send({ type: 'state', state: 'asleep', kind: 'model_unreachable' });
    send({ type: 'presence', state: 'warming' });
    expect(onAsleep.mock.calls).toEqual([[true]]);
    send({ type: 'presence', state: 'ready' });
    expect(onAsleep.mock.calls).toEqual([[true], [false]]);
    send({ type: 'start' });
    send({ type: 'tool', name: 'look', state: 'start' });
    send({ type: 'tool', name: 'look', state: 'ok' });
    expect(onLooking.mock.calls).toEqual([[true], [false]]);
    expect(fairy.send.mock.calls.filter((c) => c[0] === 'body')).toHaveLength(6);
    send(emotion('curiosity'));
    expect(fairy.send.mock.calls.filter((c) => c[0] === 'body')).toHaveLength(6);
  });

  it('says nothing and shows no bubble for any failure (NAV-157)', () => {
    for (const kind of FAILURE_KINDS) {
      const { events, bubble, out } = setup(true);
      const state = stateEvent(kind);
      events.handle(frame({ type: 'start' }));
      if (state) events.handle(frame(state));
      events.handle(frame({ type: 'error', message: '' }));
      expect(bubble).not.toHaveBeenCalled();
      expect(out.push).not.toHaveBeenCalled();
    }
  });
});
