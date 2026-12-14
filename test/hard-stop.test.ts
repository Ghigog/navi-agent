/**
 * Fatigue's hard stop through core's runtime: critical memory pressure or heat on this Mac puts
 * her to sleep and unloads her model; no wake or health check brings her back, the Mac
 * recovering does. Fake surfaces, a fake model, no network.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ToolRegistry } from '../src/agent/tools.js';
import { createRuntime } from '../src/core/runtime.js';
import { createFatigueMeter } from '../src/core/fatigue.js';
import { createDiagnosticsStore } from '../src/core/stores/diagnostics-store.js';
import { createEmotionStore, createFatigueStore } from '../src/core/stores/index.js';
import type { Surface } from '../src/core/server.js';
import { HARD_STOP_HOLD_MS, type StrainReport } from '../src/shared/fatigue.js';
import { PROTOCOL_VERSION, type CoreFrame, type SurfaceFrame, type WireEvent } from '../src/shared/protocol.js';
import { DEFAULTS, type Settings } from '../src/shared/settings.js';
import { fakeProvider, textEvent } from './fake-provider.js';

const START = 1_000_000;
let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'navi-hard-stop-'));
  vi.useFakeTimers({ now: START });
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(10); };

const calm: StrainReport = {
  memory: 'normal', thermal: 'nominal', onBattery: false, battery: 80, lowPower: false, onScreen: true, appMb: 700, modelMb: 5000,
  cpu: null, herCpu: null, gpu: null, memFree: null,
};

function core(initial: Partial<Settings> = {}) {
  const settings: Settings = { ...DEFAULTS, ...initial };
  let release: (() => void) | null = null;
  const fake = fakeProvider({
    stream: () => (async function* () {
      if (release === null) await new Promise<void>((r) => { release = r; });
      yield textEvent('hi');
    })(),
  });
  let unloads = 0;
  fake.provider.unload = async () => { unloads++; };
  const diagnostics = createDiagnosticsStore(dir);
  const fatigue = createFatigueMeter({ store: createFatigueStore(dir), settings: () => settings });
  const frames: CoreFrame[] = [];
  const runtime = createRuntime({
    settings: () => settings,
    createProvider: () => fake.provider,
    registry: new ToolRegistry(),
    emotion: createEmotionStore(dir),
    diagnostics,
    fatigue,
    log: () => {},
    query: () => ({}),
  });
  let handle: (f: SurfaceFrame) => void = () => {};
  const surface: Surface = {
    hello: { t: 'hello', v: PROTOCOL_VERSION, token: '', surface: { id: 'desk', kind: 'desktop' }, capabilities: [], lastSeq: 0, epoch: '' },
    address: '127.0.0.1',
    send: (f) => { frames.push(f); },
    close: () => {},
    onFrame: (h) => { handle = h; },
    onClose: () => {},
  };
  runtime.onSurface(surface);
  const events = (): WireEvent[] =>
    frames.flatMap((f) => (f.t === 'event' && f.event.type !== 'provider' && f.event.type !== 'emotion' ? [f.event] : []));
  const take = (): WireEvent[] => { const out = events(); frames.length = 0; return out; };
  return {
    fake, fatigue, diagnostics, take,
    unloads: () => unloads,
    finish: () => { release?.(); release = () => {}; },
    replyNow: () => { release = () => {}; },
    strain: (r: Partial<StrainReport>) => handle({ t: 'query', id: 7, name: 'strain', args: { ...calm, ...r } }),
    say: (text = 'hello') => handle({ t: 'send', text }),
    wake: (reason: string) => handle({ t: 'query', id: 1, name: 'wake', args: { reason } }),
  };
}

const RESTING = { type: 'state', state: 'asleep', kind: 'short_of_memory' } as const;
const READY = { type: 'presence', state: 'ready' } as const;

describe('the hard stop', () => {
  it('puts her to sleep on critical memory pressure and unloads her model', async () => {
    const c = core();
    await settle();
    c.take();
    c.strain({ memory: 'critical' });
    await settle();
    expect(c.take()).toEqual([RESTING]);
    expect(c.unloads()).toBe(1);
    expect(c.diagnostics.list()[0]).toMatchObject({ kind: 'short_of_memory', detail: expect.stringMatching(/critical memory pressure/) });
    expect(c.fatigue.today().hardStops).toBe(1);
  });

  it('calls critical heat too hot', async () => {
    const c = core();
    await settle();
    c.take();
    c.strain({ thermal: 'critical' });
    await settle();
    expect(c.take()).toEqual([{ ...RESTING, kind: 'too_hot' }]);
  });

  it('records a warning but does nothing about it', async () => {
    const c = core();
    await settle();
    c.take();
    c.strain({ memory: 'warning', thermal: 'serious', lowPower: true, onBattery: true, battery: 5 });
    await settle();
    expect(c.take()).toEqual([]);
    expect(c.unloads()).toBe(0);
    expect(c.fatigue.today().minutes.memoryWarning).toBe(1);
  });

  it('does not take a message, and no wake or health check brings her back', async () => {
    const c = core();
    c.replyNow();
    c.strain({ memory: 'critical' });
    await settle();
    c.take();
    c.say();
    c.wake('user');
    c.wake('poke');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(c.take()).toEqual([{ ...RESTING, accepted: false, from: 'desk' }]);
    expect(c.fake.streams).toHaveLength(0);
  });

  it('lets her wake once the Mac has recovered, after a short hold, without loading the model', async () => {
    const c = core();
    c.strain({ memory: 'critical' });
    await settle();
    await settle();
    c.take();
    c.strain({ memory: 'warning' });
    await settle();
    expect(c.take()).toEqual([]);
    await vi.advanceTimersByTimeAsync(HARD_STOP_HOLD_MS);
    c.strain({ memory: 'critical' });
    await settle();
    // Still critical: the hold starts again, and the model is unloaded again in case anything loaded it.
    expect(c.unloads()).toBe(2);
    await vi.advanceTimersByTimeAsync(HARD_STOP_HOLD_MS);
    c.strain({ memory: 'normal' });
    await settle();
    expect(c.take()).toEqual([READY]);
    expect(c.fake.streams).toHaveLength(0);
    c.replyNow();
    c.say();
    await settle();
    expect(c.take().map((e) => e.type)).toEqual(['user', 'start', 'delta', 'done']);
  });

  it('lets a turn in hand finish before unloading', async () => {
    const c = core();
    c.say();
    await settle();
    c.strain({ memory: 'critical' });
    await settle();
    expect(c.unloads()).toBe(0);
    c.finish();
    await settle();
    expect(c.unloads()).toBe(1);
    expect(c.take().map((e) => e.type)).toEqual(['user', 'start', 'delta', 'done', 'state']);
  });

  it('does nothing when her model is not on this Mac', async () => {
    const c = core({ ollamaBaseUrl: 'http://nuc.tail:11434' });
    await settle();
    c.take();
    c.strain({ memory: 'critical' });
    await settle();
    expect(c.take()).toEqual([]);
    expect(c.unloads()).toBe(0);
    expect(c.fatigue.today().minutes.memoryCritical).toBe(1);
  });

  it('stays resting when the turn in hand then fails', async () => {
    const c = core();
    let calls = 0;
    c.fake.provider.stream = () => (calls++, async function* () {
      await new Promise((r) => setTimeout(r, 1000));
      throw new TypeError('fetch failed');
    })();
    c.say();
    await settle();
    c.strain({ memory: 'critical' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.take().slice(-1)).toEqual([RESTING]);
    expect(c.diagnostics.list().map((d) => d.kind)).toEqual(['short_of_memory']);
    // No health check reloads her model behind the Mac's back.
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(calls).toBe(1);
  });
});
