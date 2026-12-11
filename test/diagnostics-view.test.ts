/** NAV-157: Settings › Diagnostics, the desktop's own entries, and the dot on the fairy's menu. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifyHere, createDiagnosticsHub } from '../src/main/diagnostics.js';
import { fairyMenuTemplate } from '../src/main/quit.js';
import type { Diagnostic } from '../src/core/stores/diagnostics-store.js';
import { copyDetails, describeDiagnostic, newestFirst } from '../src/shared/diagnostics-view.js';
import { explainFailure } from '../src/shared/failures.js';
import { DEFAULTS } from '../src/shared/settings.js';

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'navi-diag-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const entry = (at: number, kind: Diagnostic['kind'] = 'model_unreachable', detail = 'fetch failed: ECONNREFUSED'): Diagnostic =>
  ({ at, kind, detail, ...explainFailure(kind, DEFAULTS) });

describe('what Settings renders for a diagnostic', () => {
  it('has the plain cause, the fix, the time and the raw detail', () => {
    const view = describeDiagnostic(entry(5000), (at) => `t=${at}`);
    expect(view).toEqual({
      title: 'model unreachable',
      cause: expect.stringContaining('Ollama is not running'),
      fix: 'Open Ollama, then wake her.',
      time: 't=5000',
      detail: 'fetch failed: ECONNREFUSED',
    });
  });

  it('lists newest first and copies every field', () => {
    const list = [entry(1000, 'no_key', 'x'), entry(3000), entry(2000, 'muddled', 'y')];
    expect(newestFirst(list).map((d) => d.at)).toEqual([3000, 2000, 1000]);
    const text = copyDetails(list);
    expect(text.indexOf('model_unreachable')).toBeLessThan(text.indexOf('muddled'));
    expect(text).toContain('Fix: Open Ollama, then wake her.');
    expect(text).toContain('Detail: y');
  });

  it('the Diagnostics section has its buttons, and Wake her sends core the `wake` query', () => {
    const html = readFileSync('src/renderer/settings.html', 'utf8');
    for (const id of ['wake-her', 'open-log', 'clear-diagnostics', 'diagnostics-list', 'feelings-list', 'feelings-wheel', 'senses-log']) expect(html).toContain(`id="${id}"`);
    // No Copy details, and nothing to refresh by hand: the page updates itself (Nico, 11 Dec 2026).
    for (const id of ['copy-diagnostics', 'refresh-diagnostics', 'refresh-feelings', 'refresh-touches', 'test-sections']) expect(html).not.toContain(`id="${id}"`);
    expect(readFileSync('src/main/index.ts', 'utf8')).toMatch(/'diagnostics:wake'.*askCore\('wake', \{ reason: 'user' \}/);
    expect(readFileSync('src/main/settings-preload.ts', 'utf8')).toContain("invoke('diagnostics:wake')");
  });
});

describe('the desktop\'s diagnostics', () => {
  it('records voice problems and merges them with core\'s, newest first', async () => {
    let now = 10_000;
    const hub = createDiagnosticsHub({ dir, settings: () => DEFAULTS, fromCore: async () => [entry(5000)], now: () => now });
    hub.record('voice_failed', 'microphone permission denied');
    now = 20_000;
    hub.record('voice_failed', 'second');
    const list = await hub.list();
    expect(list.map((d) => d.at)).toEqual([20_000, 10_000, 5000]);
    expect(list[1]).toMatchObject({ kind: 'voice_failed', detail: 'microphone permission denied' });
  });

  it('still lists its own when core cannot be reached', async () => {
    const hub = createDiagnosticsHub({ dir, settings: () => DEFAULTS, fromCore: () => Promise.reject(new Error('down')), now: () => 1 });
    hub.record('voice_failed', 'x');
    expect(await hub.list()).toHaveLength(1);
  });

  it('is unseen until the list is looked at, and again after something new', async () => {
    let now = 100;
    const hub = createDiagnosticsHub({ dir, settings: () => DEFAULTS, fromCore: async () => [], now: () => now });
    expect(await hub.hasUnseen()).toBe(false);
    hub.record('voice_failed', 'x');
    expect(await hub.hasUnseen()).toBe(true);
    await hub.list(false);
    expect(await hub.hasUnseen()).toBe(true);
    await hub.list(true);
    expect(await hub.hasUnseen()).toBe(false);
    now = 200;
    hub.record('voice_failed', 'y');
    expect(await hub.hasUnseen()).toBe(true);
  });

  it('hides what was cleared, and anything older than a day', async () => {
    const day = 24 * 60 * 60 * 1000;
    let now = 10 * day;
    const core = [entry(8 * day), entry(10 * day - 1000)];
    const fromCore = async () => core;
    const hub = createDiagnosticsHub({ dir, settings: () => DEFAULTS, fromCore, now: () => now });
    expect((await hub.list()).map((d) => d.at)).toEqual([10 * day - 1000]);
    hub.clear();
    expect(await hub.list()).toEqual([]);
    expect(await hub.hasUnseen()).toBe(false);
    now += 5000;
    hub.record('voice_failed', 'new');
    expect((await hub.list()).map((d) => d.detail)).toEqual(['new']);
  });

  it('does not blame the model for a failure that is not the model\'s', () => {
    expect(classifyHere(new Error('connect ECONNREFUSED 127.0.0.1:7777'), DEFAULTS)).toBe('unknown');
  });
});

describe('the fairy menu', () => {
  const actions = { openChat: () => {}, openSettings: () => {}, quit: () => {} };
  it('puts a dot on Settings only while something is unseen', () => {
    expect(fairyMenuTemplate({ ...actions, settingsUnseen: true })[1]?.label).toContain('●');
    expect(fairyMenuTemplate({ ...actions, settingsUnseen: false })[1]?.label).toBe('Settings…');
    expect(fairyMenuTemplate(actions)[1]?.label).toBe('Settings…');
  });

  it('offers Connect while she lives here, and Disconnect while she lives elsewhere', () => {
    const calls: string[] = [];
    const connection = { connect: () => calls.push('connect'), disconnect: () => calls.push('disconnect') };
    const here = fairyMenuTemplate({ ...actions, connection: { ...connection, home: 'here' } })[2]!;
    const there = fairyMenuTemplate({ ...actions, connection: { ...connection, home: 'elsewhere' } })[2]!;
    expect(here.label).toBe('Connect to another Navi…');
    expect(there.label).toContain('Disconnect');
    (here.click as () => void)();
    (there.click as () => void)();
    expect(calls).toEqual(['connect', 'disconnect']);
  });
});
