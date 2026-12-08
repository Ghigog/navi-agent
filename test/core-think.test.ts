/**
 * A turn she starts herself, through core's runtime (emotions.md §13): shown on the desktop and
 * not sent to a phone, refused while a turn is in hand, and what the desktop reports of their
 * attention reaches the bids loop.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ToolRegistry } from '../src/agent/tools.js';
import { createRuntime } from '../src/core/runtime.js';
import { createEmotionStore } from '../src/core/stores/index.js';
import type { Surface } from '../src/core/server.js';
import { PROTOCOL_VERSION, type CoreFrame, type SurfaceFrame, type WireEvent } from '../src/shared/protocol.js';
import { DEFAULTS } from '../src/shared/settings.js';
import { fakeProvider, textEvent } from './fake-provider.js';

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'navi-think-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

function core() {
  const { provider, streams } = fakeProvider({ turns: [[textEvent('I missed you.')], [textEvent('Me too.')]], complete: async () => 'neutral chat' });
  const reports: unknown[] = [];
  let noticed = 0;
  const runtime = createRuntime({
    settings: () => ({ ...DEFAULTS, provider: 'openai', openaiApiKey: 'k' }),
    createProvider: () => provider,
    registry: new ToolRegistry(),
    emotion: createEmotionStore(dir),
    log: () => {},
    bids: { attention: (r) => { reports.push(r); }, noticed: () => { noticed++; } },
  });
  const connect = (kind: 'desktop' | 'telegram') => {
    const frames: CoreFrame[] = [];
    let handle: (f: SurfaceFrame) => void = () => {};
    const surface: Surface = {
      hello: { t: 'hello', v: PROTOCOL_VERSION, token: '', surface: { id: kind, kind }, capabilities: [], lastSeq: 0, epoch: '' },
      address: 'test',
      send: (f) => { frames.push(f); },
      close: () => {},
      onFrame: (h) => { handle = h; },
      onClose: () => {},
    };
    runtime.onSurface(surface);
    const events = (): WireEvent[] => frames.flatMap((f) => (f.t === 'event' ? [f.event] : []));
    return { frames, events, send: (f: SurfaceFrame) => handle(f) };
  };
  return { runtime, connect, streams, reports, noticed: () => noticed };
}

describe('runtime.think', () => {
  it('speaks on the desktop only, with no user line, and her words stay in the conversation', async () => {
    const { runtime, connect, streams } = core();
    const desk = connect('desktop');
    const phone = connect('telegram');
    await settle();
    const before = phone.events().length;

    expect(await runtime.think('You miss them. Tell them.')).toBe('I missed you.');
    const shown = desk.events().map((e) => e.type);
    expect(shown).toContain('done');
    expect(shown).not.toContain('user');
    expect(phone.events().length).toBe(before);

    // Their answer goes everywhere, as always, and she can see what she said first.
    desk.send({ t: 'send', text: 'aw' });
    await settle();
    expect(phone.events().some((e) => e.type === 'done')).toBe(true);
    expect(streams.at(-1)?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('says nothing with no desktop connected, or while a message is in hand', async () => {
    const lonely = core();
    lonely.connect('telegram');
    await settle();
    expect(await lonely.runtime.think('x')).toBe('');
    expect(lonely.streams).toHaveLength(0);

    const busy = core();
    const desk = busy.connect('desktop');
    await settle();
    desk.send({ t: 'send', text: 'hello' });
    expect(await busy.runtime.think('x')).toBe('');
    await settle();
  });

  it('passes on what the desktop sees of their attention, and a poke as an answer', async () => {
    const { connect, reports, noticed } = core();
    const desk = connect('desktop');
    const phone = connect('telegram');
    desk.send({ t: 'query', id: 1, name: 'attention', args: { idleMs: 1000, app: 'Godot' } });
    phone.send({ t: 'query', id: 2, name: 'attention', args: { idleMs: 5 } });
    desk.send({ t: 'query', id: 3, name: 'wake', args: { reason: 'poke' } });
    desk.send({ t: 'query', id: 4, name: 'wake', args: { reason: 'resume' } });
    await settle();
    expect(reports).toEqual([{ idleMs: 1000, app: 'Godot' }]);
    expect(noticed()).toBe(1);
    expect(desk.frames.filter((f) => f.t === 'reply' && f.ok)).toHaveLength(3);
  });
});
