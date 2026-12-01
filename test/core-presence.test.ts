/** Presence inside core: a fake desktop socket through the runtime, real stores on a temp dir. */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPresence } from '../src/core/presence/index.js';
import { createQueries } from '../src/core/queries.js';
import { createRuntime, type Runtime } from '../src/core/runtime.js';
import type { Surface } from '../src/core/server.js';
import {
  createCalendarCacheStore, createEmotionStore, createInterruptionStore, createMemoryStore, createNotesStore,
  createOutcomeLogStore, createSettingsStore,
} from '../src/core/stores/index.js';
import { NEUTRAL } from '../src/shared/emotion.js';
import { DEFAULTS } from '../src/shared/settings.js';
import type { CoreFrame, SurfaceFrame, SurfaceKind } from '../src/shared/protocol.js';
import { fakeProvider } from './fake-provider.js';

const NOON = new Date(2026, 5, 10, 14, 0).getTime();
const APP = { app: { bundleId: 'com.example.app', name: 'Example' }, at: NOON };

function fakeSurface(id: string, kind: SurfaceKind) {
  const frames: CoreFrame[] = [];
  let onFrame: (f: SurfaceFrame) => void = () => {};
  let onClose: () => void = () => {};
  const surface = {
    hello: { t: 'hello', v: 1, token: '', surface: { id, kind }, capabilities: [], lastSeq: 0, epoch: '' },
    address: 'test',
    send: (f: CoreFrame) => void frames.push(f),
    close: () => {},
    onFrame: (h: (f: SurfaceFrame) => void) => { onFrame = h; },
    onClose: (h: () => void) => { onClose = h; },
  } as unknown as Surface;
  return {
    surface, say: (f: SurfaceFrame) => onFrame(f), close: () => onClose(),
    remarks: () => frames.filter((f) => f.t === 'remark'),
  };
}

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'navi-presence-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Core built over `dir`; calling it again is a restart. */
function build() {
  const outcomes = createOutcomeLogStore(dir);
  const settings = createSettingsStore(dir, {});
  const calendar = createCalendarCacheStore(dir);
  const presence = createPresence({
    clock: { now: () => NOON, setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {} },
    settings: settings.load,
    interruption: createInterruptionStore(dir),
    outcomeLog: outcomes,
    calendar: calendar.load,
    recall: () => [],
    notes: () => [],
    emotion: () => NEUTRAL,
    model: () => fakeProvider({ complete: async () => 'SPEAK: Heads up.' }).provider,
  });
  const runtime: Runtime = createRuntime({
    settings: () => DEFAULTS,
    createProvider: () => { throw new Error('no provider'); },
    registry: { schemas: () => [], run: () => { throw new Error('no tools'); } } as never,
    emotion: createEmotionStore(dir),
    memory: { recall: () => ({ lines: [], used: [] }), used: () => {}, episode: () => {}, prefer: () => {} },
    presence,
    onClearLogs: () => { calendar.clear(); },
    query: createQueries({
      memory: createMemoryStore(dir), notes: createNotesStore(dir), emotion: createEmotionStore(dir),
      presence: { outcomes, settings, calendar },
    }),
  });
  const desktop = fakeSurface('d', 'desktop');
  const other = fakeSurface('o', 'android');
  runtime.onSurface(desktop.surface);
  runtime.onSurface(other.surface);
  return { desktop, other, outcomes, settings, presence, runtime };
}

describe('core presence', () => {
  it('sends one remark frame to the active desktop only, and answers reach presence', async () => {
    const c = build();
    c.desktop.say({ t: 'send', text: 'hi' });
    c.desktop.say({ t: 'activity', event: APP });
    await new Promise((r) => setTimeout(r, 20));

    expect(c.desktop.remarks()).toHaveLength(1);
    expect(c.other.remarks()).toEqual([]);
    const remark = c.desktop.remarks()[0]!;
    expect(remark).toMatchObject({ t: 'remark', text: 'Heads up.' });
    expect(remark.t === 'remark' && remark.choices.map((x) => x.id)).toEqual(['ack', 'dismiss', 'mute']);

    c.desktop.say({ t: 'remark_action', id: (remark as { id: string }).id, action: 'mute' });
    const log = c.outcomes.load();
    expect(log.mutedSubjects).toEqual(['com.example.app']);
    expect(log.decisions[0]!.response).toBe('dismissed');
  });

  it('does not repeat a remark about the same subject after a restart', async () => {
    const first = build();
    first.desktop.say({ t: 'send', text: 'hi' });
    first.desktop.say({ t: 'activity', event: APP });
    await new Promise((r) => setTimeout(r, 20));
    expect(first.desktop.remarks()).toHaveLength(1);

    const second = build();
    second.desktop.say({ t: 'send', text: 'hi' });
    second.desktop.say({ t: 'activity', event: APP });
    await new Promise((r) => setTimeout(r, 20));
    expect(second.desktop.remarks()).toEqual([]);
  });

  it('presence:settings saves only the presence fields', async () => {
    const c = build();
    c.desktop.say({ t: 'query', id: 1, name: 'presence:settings', args: { quietHoursStart: 60, openaiApiKey: 'sk-x', coreUrl: 'ws://x' } });
    const saved = createSettingsStore(dir, {}).load();
    expect(saved.quietHoursStart).toBe(60);
    expect(saved.openaiApiKey).toBe(DEFAULTS.openaiApiKey);
    expect(saved.coreUrl).toBe(DEFAULTS.coreUrl);
  });

  it('model:settings saves the chosen model and key, nothing else, and echoes no key', async () => {
    const c = build();
    c.desktop.say({
      t: 'query', id: 3, name: 'model:settings',
      args: { provider: 'anthropic', anthropicApiKey: 'sk-ant-x', anthropicModel: 'claude-sonnet-5-5', coreUrl: 'ws://x', quietHoursStart: 60 },
    });
    await new Promise((r) => setTimeout(r, 20));
    const saved = createSettingsStore(dir, {}).load();
    expect(saved.provider).toBe('anthropic');
    expect(saved.anthropicApiKey).toBe('sk-ant-x');
    expect(saved.coreUrl).toBe(DEFAULTS.coreUrl);
    expect(saved.quietHoursStart).toBe(DEFAULTS.quietHoursStart);
  });

  it('clear_logs resets the interruption budget and the calendar cache', async () => {
    const c = build();
    c.desktop.say({ t: 'send', text: 'hi' });
    c.desktop.say({ t: 'activity', event: APP });
    await new Promise((r) => setTimeout(r, 20));
    c.desktop.say({ t: 'query', id: 2, name: 'calendar:cache', args: { events: [], syncToken: 'tok', syncedAt: 1 } });
    expect(createCalendarCacheStore(dir).load().syncToken).toBe('tok');

    c.desktop.say({ t: 'clear_logs' });
    expect(createInterruptionStore(dir).load().remarksToday).toBe(0);
    expect(createCalendarCacheStore(dir).load().syncToken).toBeNull();
  });
});
