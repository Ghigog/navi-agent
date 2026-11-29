/**
 * Approval requests are core events (EPIC-6-T2): the runtime's gate broadcasts `confirm` to every
 * surface, the first `answer` wins, and the rest are told with `confirmClosed`.
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEmotionStore } from '../src/core/stores/index.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRuntime, CALL_DEADLINE_MS, type Runtime } from '../src/core/runtime.js';
import type { Surface } from '../src/core/server.js';
import { DEFAULTS } from '../src/shared/settings.js';
import type { Action } from '../src/shared/policy.js';
import type { CoreFrame, SurfaceFrame, WireEvent } from '../src/shared/protocol.js';

function fakeSurface(id: string) {
  const frames: CoreFrame[] = [];
  let onFrame: (f: SurfaceFrame) => void = () => {};
  let onClose: () => void = () => {};
  const surface = {
    hello: { t: 'hello', v: 1, token: '', surface: { id, kind: 'desktop' }, capabilities: [], lastSeq: 0, epoch: '' },
    address: 'test',
    send: (f: CoreFrame) => void frames.push(f),
    close: () => {},
    onFrame: (h: (f: SurfaceFrame) => void) => { onFrame = h; },
    onClose: (h: () => void) => { onClose = h; },
  } as unknown as Surface;
  const events = (): WireEvent[] =>
    frames.flatMap((f) => (f.t === 'event' ? [f.event] : []));
  return { surface, events, say: (f: SurfaceFrame) => onFrame(f), close: () => onClose() };
}

const WRITE: Action = {
  name: 'send_message',
  server: 'gmail',
  args: { to: 'a@b.c', body: 'Hi,\nsee you at 5.' },
};

function setup(): { runtime: Runtime; a: ReturnType<typeof fakeSurface>; b: ReturnType<typeof fakeSurface> } {
  const runtime = createRuntime({
    settings: () => DEFAULTS,
    createProvider: () => { throw new Error('no provider'); },
    registry: { schemas: () => [], run: () => { throw new Error('no tools'); } } as never,
    emotion: createEmotionStore(mkdtempSync(join(tmpdir(), 'navi-approval-'))),
    memory: { recall: () => ({ lines: [], used: [] }), used: () => {}, episode: () => {}, prefer: () => {} },
  });
  const a = fakeSurface('a');
  const b = fakeSurface('b');
  runtime.onSurface(a.surface);
  runtime.onSurface(b.surface);
  return { runtime, a, b };
}

const confirms = (s: ReturnType<typeof fakeSurface>) => s.events().filter((e) => e.type === 'confirm');
const closed = (s: ReturnType<typeof fakeSurface>) => s.events().filter((e) => e.type === 'confirmClosed');

afterEach(() => vi.useRealTimers());

describe('core approval', () => {
  it('broadcasts a confirm with server, tool and the exact args to every surface', () => {
    const { runtime, a, b } = setup();
    void runtime.gate.attempt(WRITE);
    for (const s of [a, b]) {
      expect(confirms(s)).toEqual([
        expect.objectContaining({ type: 'confirm', id: 0, server: 'gmail', tool: 'send_message', args: WRITE.args }),
      ]);
    }
  });

  it('proceeds once on the first yes and closes the card everywhere, naming who answered', async () => {
    const { runtime, a, b } = setup();
    const attempt = runtime.gate.attempt(WRITE);
    b.say({ t: 'answer', id: 0, yes: true });
    a.say({ t: 'answer', id: 0, yes: false });
    expect((await attempt).proceed).toBe(true);
    for (const s of [a, b]) expect(closed(s)).toEqual([{ type: 'confirmClosed', id: 0, by: 'b' }]);
  });

  it('refuses on no', async () => {
    const { runtime, a } = setup();
    const attempt = runtime.gate.attempt(WRITE);
    a.say({ t: 'answer', id: 0, yes: false });
    expect((await attempt).proceed).toBe(false);
  });

  it('numbers confirmations upward from zero', () => {
    const { runtime, a } = setup();
    void runtime.gate.attempt(WRITE);
    void runtime.gate.attempt(WRITE);
    expect(confirms(a).map((e) => (e as { id: number }).id)).toEqual([0, 1]);
  });

  it('resolves as no and closes the card when nobody answers in time', async () => {
    vi.useFakeTimers();
    const { runtime, a, b } = setup();
    const attempt = runtime.gate.attempt(WRITE);
    await vi.advanceTimersByTimeAsync(CALL_DEADLINE_MS);
    expect((await attempt).proceed).toBe(false);
    for (const s of [a, b]) expect(closed(s)).toHaveLength(1);
  });

  it('resolves as no when every surface disconnects', async () => {
    const { runtime, a, b } = setup();
    const attempt = runtime.gate.attempt(WRITE);
    a.close();
    b.close();
    expect((await attempt).proceed).toBe(false);
  });

  it('refuses everything after a cancel frame with halt', async () => {
    const { runtime, a } = setup();
    a.say({ t: 'cancel', halt: true });
    const attempt = runtime.gate.attempt(WRITE);
    expect((await attempt).proceed).toBe(false);
    expect(runtime.gate.halted()).toBe(true);
  });
});
