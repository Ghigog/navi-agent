/**
 * The eight model-facing tools (NAV-154, reshaped by NAV-173).
 *
 * The test that matters is R7's: a merged call must do exactly what the old call did — reach the
 * same handler with the same arguments, get the same policy decision, and leave the same audit
 * entry — because the policy tables, the confirm card, the audit log and the surfaces all key on
 * the old names. Each row runs the merged call on one set of real tools and the old call on an
 * identical second set, and compares everything observable.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeTools, MODEL_TOOLS, repeatOf, respell, route, tidyWhen } from '../src/agent/merged-tools.js';
import { AFTER_A_LOOK, offeredTools } from '../src/agent/loop.js';
import { createNoteTools } from '../src/agent/notes.js';
import { createMemoryTools } from '../src/agent/recall.js';
import { createScreenTools, type ScreenPort, type ScreenReader } from '../src/agent/screen.js';
import { createGuidanceTool } from '../src/agent/guidance.js';
import { createUiTools, type UiPort } from '../src/agent/ui.js';
import { ToolRegistry, type Tool, type ToolResult } from '../src/agent/tools.js';
import type { Provider } from '../src/agent/client.js';
import { DESKTOP_TOOLS } from '../src/core/desktop-tools.js';
import { createRuntime } from '../src/core/runtime.js';
import type { Surface } from '../src/core/server.js';
import { createEmotionStore } from '../src/core/stores/index.js';
import { createGate } from '../src/main/gate.js';
import { addNote, addReminder, deleteNote, EMPTY_NOTES, repeating, searchNotes, upcoming, type Notes } from '../src/shared/notes.js';
import { decide, INITIAL_POLICY } from '../src/shared/policy.js';
import { EMPTY, entries, entryId, recordEpisode, remember, type Memory } from '../src/shared/memory.js';
import { DEFAULTS } from '../src/shared/settings.js';
import type { CallFrame, CoreFrame, SurfaceFrame } from '../src/shared/protocol.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const NOW = Date.UTC(2026, 10, 30, 10, 0, 0);
const APP = { bundleId: 'com.example.app', name: 'Example' };
const WINDOW = {
  handle: 'el_1', role: 'window', title: 'Example', value: null,
  frame: { x: 0, y: 0, width: 800, height: 600 }, enabled: true, focused: true, secure: false, children: [],
};

beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(NOW); });
afterEach(() => { vi.restoreAllMocks(); });

/** One set of today's real tools, each wrapped so the handler it reached is on record. */
function stand() {
  const reached: Array<{ tool: string; args: Record<string, unknown> }> = [];

  const screen: ScreenPort = {
    access: () => 'granted',
    displayAt: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
    pixelSize: () => ({ width: 2880, height: 1800 }),
    capture: async (_d, region) => ({ base64: 'AAAA', width: region?.width ?? 1440, height: region?.height ?? 900 }),
  };
  const reader: ScreenReader = {
    elementAt: async () => ({ element: { role: 'button', title: 'Save', value: null, description: null, frame: { x: 90, y: 90, width: 60, height: 20 } }, neighbours: [] }),
    ocr: async () => ({ lines: [], withheld: 0 }),
    frontmostApp: async () => null,
    focusedWindow: async () => { throw new Error('unused'); },
    dockItems: async () => [{ title: 'Finder', frame: { x: 10, y: 860, width: 40, height: 40 } }],
    menuBarItems: async () => [{ kind: 'status', title: 'Wi-Fi', app: { bundleId: 'com.apple.controlcenter', name: 'Control Center' }, frame: { x: 1200, y: 0, width: 30, height: 24 } }],
    windows: async () => [{ app: { bundleId: 'com.apple.Notes', name: 'Notes' }, title: 'Shopping', frame: { x: 100, y: 100, width: 600, height: 400 }, focused: true }],
  };
  const screenTools = createScreenTools({ screen, reader, cursor: () => ({ x: 100, y: 100 }), point: async () => {} });
  screenTools.freeze({ x: 100, y: 100 });
  /** A look this turn, so an id means something. Run on the raw tool, so the record of reached handlers stays clean. */
  const lookFirst = async () => { await screenTools.tools.find((t) => t.schema.name === 'look_near_cursor')!.run({}); };

  const port = {
    focusedWindow: async () => WINDOW,
    describeElement: async () => ({ app: APP, secure: false, role: 'button', title: 'Save', enabled: true }),
    focusedElementSecure: async () => ({ secure: false, app: APP }),
    clickElement: async () => undefined, setValue: async () => undefined, focusWindow: async () => undefined,
    clickPoint: async () => undefined, rightClickPoint: async () => undefined,
    glide: async () => ({ arrived: true, handMs: 0, yank: null }), typeText: async () => undefined, key: async () => undefined,
    scroll: async () => undefined, appAtPoint: async () => APP, frontmostApp: async () => APP,
  } as unknown as UiPort;
  const gate = createGate({ allowedApps: () => [APP.bundleId], confirm: async () => true, now: () => 0 });

  let notes: Notes = addReminder(addNote(EMPTY_NOTES, 'The SSE parser is flaky', [], NOW).store,
    'Water the plants', NOW + 3_600_000, NOW, { every: 'day', at: '09:00' }).store;
  // Memory with one fact to replace or forget, and one session summary to recall (NAV-171).
  let memory: Memory = recordEpisode(remember(structuredClone(EMPTY), SEEDED_FACT, NOW), 'They planned the database migration.', NOW);
  const access = { load: () => memory, save: (m: Memory) => { memory = m; }, now: () => NOW };

  const underlying: Tool[] = [
    ...screenTools.tools,
    createGuidanceTool({ displayAt: screen.displayAt, cursor: () => ({ x: 0, y: 0 }), guide: async (s) => ({ shown: s.length }) }),
    ...createUiTools({ port, gate, item: (id) => screenTools.item(id), find: (name) => screenTools.find(name) }),
    ...createNoteTools({
      save: (text, tags) => { const r = addNote(notes, text, tags); notes = r.store; return r.note; },
      remind: (text, due, repeat) => { const r = addReminder(notes, text, due, Date.now(), repeat); notes = r.store; return r.note; },
      search: (q) => searchNotes(notes, q),
      upcoming: () => upcoming(notes, NOW),
      repeating: () => repeating(notes),
      remove: (id) => { notes = deleteNote(notes, id); },
    }, () => NOW),
    ...createMemoryTools(access),
  ].map((t) => ({ schema: t.schema, run: (args) => { reached.push({ tool: t.schema.name, args }); return t.run(args); } }));

  const reminderId = repeating(notes)[0]!.id;
  // What she knows, without the ids that come from a module-wide counter.
  const known = () => ({ entries: entries(memory), episodes: memory.episodes.map((e) => [e.text, e.uses]) });
  return { underlying, merged: mergeTools(underlying), lookFirst, reached, gate, notes: () => notes, known, reminderId };
}

const SEEDED_FACT = 'They live in Leeds.';
const SEEDED = entryId('fact', SEEDED_FACT);

type Row = [merged: string, mergedArgs: Record<string, unknown>, old: string, oldArgs: Record<string, unknown>];

/** Every action of every merged tool, and the old call it replaces. `ID` is the seeded reminder's id. */
const ROWS: Row[] = [
  ['look', { where: 'screen' }, 'look_at_screen', {}],
  ['look', { where: 'cursor' }, 'look_near_cursor', {}],
  ['look', { where: 'window' }, 'look_at_screen', { area: 'window' }],
  ['look', { where: 'dock' }, 'look_at_screen', { area: 'dock' }],
  ['look', { where: 'menu bar' }, 'look_at_screen', { area: 'menu_bar' }],
  ['look', { where: 'open windows' }, 'look_at_screen', { area: 'windows' }],
  ['look', { where: 'notifications' }, 'look_at_screen', { area: 'notifications' }],
  ['point_to', { id: 'e1' }, 'point_to', { id: 'e1' }],
  ['save_note', { text: 'Buy milk', tags: 'shopping' }, 'save_note', { text: 'Buy milk', tags: 'shopping' }],
  ['find_notes', {}, 'list_notes', { query: '' }],
  ['find_notes', { query: 'parser' }, 'list_notes', { query: 'parser' }],
  ['set_reminder', { stop: 'ID' }, 'remove_reminder', { id: 'ID' }],
  ['set_reminder', { text: 'Call mum', when: 'in 20 minutes' }, 'set_reminder', { text: 'Call mum', when: 'in 20 minutes' }],
  ['set_reminder', { text: 'Stretch', every: 'day', at: '3pm' }, 'set_reminder', { text: 'Stretch', repeat: { every: 'day', at: '3pm' } }],
  ['set_reminder', { text: 'Stretch', repeat: { every: 'day', at: '3pm' } }, 'set_reminder', { text: 'Stretch', repeat: { every: 'day', at: '3pm' } }],
  ['save_memory', { text: 'They work on Navi.' }, 'remember', { fact: 'They work on Navi.' }],
  ['save_memory', { text: 'short answers', liked: true }, 'note_preference', { about: 'short answers', liked: true }],
  ['save_memory', { text: 'They live in Bristol.', replaces: SEEDED }, 'remember', { fact: 'They live in Bristol.', replaces: SEEDED }],
  ['forget_memory', { id: SEEDED }, 'forget_memory', { id: SEEDED }],
  ['recall', { query: 'the migration' }, 'recall', { query: 'the migration' }],
  ['guide_through', { steps: '[{"text":"Open","x":1,"y":2}]' }, 'guide_through', { steps: '[{"text":"Open","x":1,"y":2}]' }],
  ['act_on_ui', { op: 'click', handle: 'el_1' }, 'act_on_ui', { op: 'click', handle: 'el_1' }],
  ['act_on_ui', { op: 'type', text: 'hello' }, 'act_on_ui', { op: 'type', text: 'hello' }],
  ['act_on_ui', { op: 'key', combo: 'cmd+a' }, 'act_on_ui', { op: 'key', combo: 'cmd+a' }],
  ['click', { name: 'Save' }, 'act_on_ui', { op: 'click', name: 'Save' }],
  ['click', { name: 'Save', button: 'right' }, 'act_on_ui', { op: 'right_click', name: 'Save' }],
];

/** Note ids (`newNoteId`) replaced by a placeholder, wherever they appear. */
const anonymous = (x: unknown): unknown => JSON.parse(JSON.stringify(x).replace(/\bn[a-z0-9]+-[a-z0-9]+\b/g, 'ID'));

const withId = (args: Record<string, unknown>, id: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(args).map(([k, v]) => [k, v === 'ID' ? id : v]));

describe('through the registry, every result starts with its status (NAV-155)', () => {
  const registered = () => {
    const s = stand();
    const registry = new ToolRegistry();
    for (const t of s.merged) registry.register(t);
    return { ...s, registry };
  };

  it.each(ROWS)('%s %j says DONE.', async (name, args) => {
    const s = registered();
    await s.lookFirst();
    const result = await s.registry.run(name, withId(args, s.reminderId));
    expect(result.content).toMatch(/^DONE\.(\n|$)/);
  });

  // find_notes with nothing lists everything, which is what it is for.
  it.each(MODEL_TOOLS.filter((n) => n !== 'find_notes').map((n) => [n]))('%s with no arguments says FAILED, naming the field, and runs nothing', async (name) => {
    const s = registered();
    const result = await s.registry.run(name, {});
    // point_to and act_on_ui have required fields too; every merged tool does.
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/^FAILED: the "[a-z_]+" field is missing\.$/);
    expect(s.reached).toEqual([]);
  });

  it.each(MODEL_TOOLS.map((n) => [n]))('%s failing in its handler says FAILED: with the reason', async (name) => {
    const s = registered();
    s.registry.unregister(name);
    s.registry.register({
      schema: s.merged.find((t) => t.schema.name === name)!.schema,
      run: async () => ({ content: 'Screen capture is blocked.', isError: true }),
    });
    const args = Object.fromEntries(ROWS.filter(([n]) => n === name).map(([, a]) => Object.entries(a)).at(0) ?? []);
    expect((await s.registry.run(name, args)).content).toBe('FAILED: Screen capture is blocked.');
  });

  it('a wrong enum or type names the field', async () => {
    const s = registered();
    expect((await s.registry.run('look', { where: 'ceiling' })).content).toBe('FAILED: the "where" field must be one of "cursor", "screen", "window", "dock", "menu bar", "open windows", "notifications".');
    expect((await s.registry.run('save_memory', { text: 7 })).content).toBe('FAILED: the "text" field must be text.');
    expect((await s.registry.run('set_reminder', { text: 'x', every: 'fortnight' })).content).toBe('FAILED: the "every" field must be one of "day", "week", "month".');
    expect(s.reached).toEqual([]);
  });

  it('marks as changes exactly the calls that change something', () => {
    const s = registered();
    const changed = ROWS.filter(([n, a]) => s.registry.changes(n, a)).map(([n]) => n);
    expect(changed).toEqual([
      'save_note', 'set_reminder', 'set_reminder', 'set_reminder', 'set_reminder',
      'save_memory', 'save_memory', 'save_memory', 'forget_memory', 'act_on_ui', 'act_on_ui', 'act_on_ui', 'click', 'click',
    ]);
  });
});

describe('every merged action does what the old tool did', () => {
  it.each(ROWS)('%s %j runs %s', async (mergedName, mergedArgs, oldName, oldArgs) => {
    const viaMerged = stand();
    const viaOld = stand();
    const tool = viaMerged.merged.find((t) => t.schema.name === mergedName)!;
    const old = viaOld.underlying.find((t) => t.schema.name === oldName)!;
    await viaMerged.lookFirst();
    await viaOld.lookFirst();

    const got: ToolResult = await tool.run(withId(mergedArgs, viaMerged.reminderId));
    const want: ToolResult = await old.run(withId(oldArgs, viaOld.reminderId));

    // The same handler, with the same arguments.
    expect(viaMerged.reached).toEqual([{ tool: oldName, args: withId(oldArgs, viaMerged.reminderId) }]);
    // The same policy decision: the policy is asked about the old name, and only ever that.
    expect(decide({ name: viaMerged.reached[0]!.tool }, INITIAL_POLICY)).toEqual(decide({ name: oldName }, INITIAL_POLICY));
    // The same audit entries, under the old name (act_on_ui writes them; reads write none).
    expect(viaMerged.gate.log()).toEqual(viaOld.gate.log());
    // The same effect, and the same answer, spelled in the new names.
    // Note ids come from a module-wide counter, so each stand's are told apart only by number.
    expect(anonymous(viaMerged.notes())).toEqual(anonymous(viaOld.notes()));
    expect(viaMerged.known()).toEqual(viaOld.known());
    expect(anonymous(got)).toEqual(anonymous({ ...want, content: respell(want.content) }));
    expect(got.isError).toBeFalsy();
  });

  it('covers every action of every closed choice', () => {
    const covered = new Set(ROWS.map(([n, a]) => `${n}:${String(a['where'] ?? '')}`));
    for (const where of ['cursor', 'screen', 'window', 'dock', 'menu bar', 'open windows', 'notifications']) expect(covered).toContain(`look:${where}`);
    // Every old tool is reached by some row, so every route is checked against the old call.
    const reached = new Set(ROWS.map(([, , old]) => old));
    for (const old of ['save_note', 'list_notes', 'set_reminder', 'remove_reminder', 'remember', 'note_preference', 'forget_memory', 'recall']) expect(reached).toContain(old);
    for (const name of MODEL_TOOLS) expect(ROWS.some(([n]) => n === name)).toBe(true);
  });

  it('an act_on_ui through the merged tool is audited under act_on_ui\'s action, as a confirmed write', async () => {
    const s = stand();
    await s.merged.find((t) => t.schema.name === 'act_on_ui')!.run({ op: 'click', handle: 'el_1' });
    expect(s.gate.log().map((e) => [e.action.name, e.tier, e.verdict])).toEqual([
      ['click_element', 'write', 'awaiting-confirmation'],
      ['click_element', 'write', 'allowed'],
    ]);
  });
});

describe('the merged schemas', () => {
  it('are eleven, in order, over the full set of today\'s tools', () => {
    expect(stand().merged.map((t) => t.schema.name)).toEqual([...MODEL_TOOLS]);
    expect(MODEL_TOOLS).toEqual([
      'look', 'point_to', 'save_note', 'find_notes', 'set_reminder', 'save_memory', 'forget_memory', 'recall', 'click', 'guide_through', 'act_on_ui',
    ]);
  });

  it('give memory flat arguments, no action or kind switch (NAV-173, NAV-171)', () => {
    const props = (name: string) => Object.keys(stand().merged.find((t) => t.schema.name === name)!.schema.parameters.properties);
    expect(props('save_memory')).toEqual(['text', 'liked', 'replaces']);
    expect(props('forget_memory')).toEqual(['id']);
    expect(props('recall')).toEqual(['query']);
  });

  it('use an enum for every closed choice', () => {
    const props = (name: string) =>
      stand().merged.find((t) => t.schema.name === name)!.schema.parameters.properties as Record<string, { enum?: string[] }>;
    expect(props('look')['where']?.enum).toEqual(['cursor', 'screen', 'window', 'dock', 'menu bar', 'open windows', 'notifications']);
    expect(props('act_on_ui')['op']?.enum).toEqual(['click', 'right_click', 'drag', 'type', 'focus', 'key', 'scroll']);
    expect(props('set_reminder')['every']?.enum).toEqual(['day', 'week', 'month']);
  });

  it('say what look does, not when to use it', () => {
    expect(stand().merged.find((t) => t.schema.name === 'look')!.schema.description)
      .toBe("Read what is on the user's screen. Each item it finds gets an id that clicking and pointing take.");
  });

  it('never mention a tool name the model is not given', () => {
    const merged = stand().merged;
    const text = JSON.stringify(merged.map((t) => t.schema));
    for (const old of ['look_at_screen', 'look_near_cursor', 'observe_ui', 'list_notes', 'remove_reminder', 'note_preference']) {
      expect(text).not.toContain(old);
    }
  });

  it('leave the old tools\' own schemas alone', () => {
    const s = stand();
    expect(s.underlying.map((t) => t.schema.name)).toEqual([
      'look_at_screen', 'look_near_cursor', 'point_to', 'guide_through', 'observe_ui', 'act_on_ui',
      'save_note', 'set_reminder', 'list_notes', 'remove_reminder', 'remember', 'note_preference', 'forget_memory', 'recall',
    ]);
    expect(s.underlying.find((t) => t.schema.name === 'act_on_ui')!.schema.parameters.properties['op'])
      .not.toHaveProperty('enum');
  });
});

describe('routing', () => {
  it('takes an item from her look given as "handle" as the id', () => {
    expect(route('act_on_ui', { op: 'right_click', handle: 'e9' })).toEqual({ tool: 'act_on_ui', args: { op: 'right_click', id: 'e9' } });
    expect(route('click', { name: 'DMs', app: 'Slack' })).toEqual({
      tool: 'act_on_ui', args: { op: 'click', name: 'DMs' }, before: { tool: 'switch_to_window', args: { name: 'Slack' } },
    });
    expect(route('click', { app: 'Slack' })).toEqual({ error: 'the "name" field is missing' });
    expect(route('act_on_ui', { op: 'click', handle: 'AXButton-3' })).toEqual({ tool: 'act_on_ui', args: { op: 'click', handle: 'AXButton-3' } });
  });

  it('reads an app they name by bringing it forward first', () => {
    expect(route('look', { where: 'window', app: ' WhatsApp ' })).toEqual({
      tool: 'look_at_screen', args: { area: 'window' }, before: { tool: 'switch_to_window', args: { name: 'WhatsApp' } },
    });
    expect(route('look', { where: 'cursor' })).toEqual({ tool: 'look_near_cursor', args: {} });
  });

  it('reads the Dock, not an app, when a Dock look names one (10 December 2026)', () => {
    expect(route('look', { where: 'dock', app: 'CurseForge' })).toEqual({ tool: 'look_at_screen', args: { area: 'dock' } });
  });

  it('stops before reading when the app cannot be brought forward', async () => {
    const ran: string[] = [];
    const tool = (name: string, result: { content: string; isError?: boolean }) => ({
      schema: { name, description: '', parameters: { type: 'object' as const, properties: {}, required: [] } },
      run: async () => { ran.push(name); return result; },
    });
    const [look] = mergeTools([
      tool('look_at_screen', { content: 'read' }), tool('look_near_cursor', { content: 'read' }),
      tool('switch_to_window', { content: 'WhatsApp is not open.', isError: true }),
    ]);
    expect(await look!.run({ where: 'window', app: 'WhatsApp' })).toMatchObject({ isError: true, content: 'WhatsApp is not open.' });
    expect(ran).toEqual(['switch_to_window']);
  });

  it('refuses a missing or unknown choice rather than guessing one', async () => {
    const s = stand();
    const run = (name: string, args: Record<string, unknown>) => s.merged.find((t) => t.schema.name === name)!.run(args);
    expect(await run('look', {})).toMatchObject({ isError: true, content: expect.stringMatching(/"cursor", "screen", "window"/) });
    expect(await run('set_reminder', { when: 'tomorrow' })).toMatchObject({ isError: true, content: 'the "text" field is missing' });
    expect(s.reached).toEqual([]);
  });

  it('keeps a replaced preference on its side when she does not say which (NAV-171)', () => {
    expect(route('save_memory', { text: 'no emoji at all', replaces: 'p1a2' })).toEqual({ tool: 'note_preference', args: { about: 'no emoji at all', replaces: 'p1a2' } });
    expect(route('save_memory', { text: 'x', replaces: 'f1a2' })).toEqual({ tool: 'remember', args: { fact: 'x', replaces: 'f1a2' } });
    expect(route('forget_memory', { id: ' f1a2 ' })).toEqual({ tool: 'forget_memory', args: { id: 'f1a2' } });
    expect(route('recall', { query: 'migration' })).toEqual({ tool: 'recall', args: { query: 'migration' } });
  });

  it('takes the old field names for save_memory, since a model may half-remember them', () => {
    expect(route('save_memory', { kind: 'fact', fact: 'They use vim.' })).toEqual({ tool: 'remember', args: { fact: 'They use vim.' } });
    expect(route('save_memory', { kind: 'preference', about: 'emoji', liked: false }))
      .toEqual({ tool: 'note_preference', args: { about: 'emoji', liked: false } });
    expect(route('save_memory', { text: 'emoji', liked: 'false' })).toEqual({ tool: 'note_preference', args: { about: 'emoji', liked: false } });
  });

  it('puts a reminder\'s words where they belong, without working anything out', () => {
    // The shapes gemma4:e2b sent on the harness (NAV-173).
    expect(route('set_reminder', { text: 'x', every: 'week', on: 'Friday', when: '3pm' }))
      .toEqual({ tool: 'set_reminder', args: { text: 'x', repeat: { every: 'week', on: 'Friday', at: '3pm' } } });
    expect(route('set_reminder', { text: 'x', every: 'month', at: '1st of the month' }))
      .toEqual({ tool: 'set_reminder', args: { text: 'x', repeat: { every: 'month', on: '1' } } });
    expect(route('set_reminder', { text: 'x', repeat: 'week', when: 'Friday', at: '3pm' }))
      .toEqual({ tool: 'set_reminder', args: { text: 'x', repeat: { every: 'week', on: 'Friday', at: '3pm' } } });
    expect(route('set_reminder', { text: 'x', when: 'tomorrow', at: '3pm' })).toEqual({ tool: 'set_reminder', args: { text: 'x', when: 'tomorrow at 3pm' } });
    expect(repeatOf('day', 'monday', '8am')).toEqual({ every: 'day', at: '8am' });
    // And the shapes it sent on 9 December 2026: the day in `on` beside the time, the time in `on`.
    expect(route('set_reminder', { text: 'x', on: 'tomorrow', when: '3pm' })).toEqual({ tool: 'set_reminder', args: { text: 'x', when: 'tomorrow at 3pm' } });
    expect(route('set_reminder', { text: 'x', every: 'day', on: '8am' }))
      .toEqual({ tool: 'set_reminder', args: { text: 'x', repeat: { every: 'day', at: '8am' } } });
    expect(route('set_reminder', { text: 'x', every: 'month', on: '1' }))
      .toEqual({ tool: 'set_reminder', args: { text: 'x', repeat: { every: 'month', on: '1' } } });
    expect(tidyWhen('20 minutes from now')).toBe('in 20 minutes');
    expect(tidyWhen('20 minutes')).toBe('in 20 minutes');
    expect(tidyWhen('tomorrow at 3pm')).toBe('tomorrow at 3pm');
  });

  it('stops a repeating reminder only when given an id', () => {
    expect(route('set_reminder', { stop: 'r1' })).toEqual({ tool: 'remove_reminder', args: { id: 'r1' } });
    expect(route('set_reminder', { text: 'x', when: 'tomorrow', stop: '' })).toEqual({ tool: 'set_reminder', args: { text: 'x', when: 'tomorrow' } });
  });

  it('respells old names in results, once', () => {
    expect(respell('Use look_at_screen instead. Use list_notes to find it. remove_reminder.'))
      .toBe('Use look (where "screen") instead. Use find_notes to find it. set_reminder (stop).');
    expect(respell('remember and point_to stay as they are')).toBe('remember and point_to stay as they are');
  });

  it('offers a merged tool only when something behind it is present', () => {
    const notesOnly = createNoteTools({
      save: () => { throw new Error(); }, remind: () => { throw new Error(); }, search: () => [],
      upcoming: () => [], repeating: () => [], remove: () => {},
    });
    expect(mergeTools(notesOnly).map((t) => t.schema.name)).toEqual(['save_note', 'find_notes', 'set_reminder']);
  });
});

describe('a text-only model', () => {
  const provider = (acceptsImages: boolean) => ({ acceptsImages: async () => acceptsImages }) as unknown as Provider;

  it('is offered look too, since a look returns text (NAV-160)', async () => {
    const schemas = stand().merged.map((t) => t.schema);
    for (const canSee of [false, true]) {
      expect((await offeredTools(provider(canSee), schemas, undefined, undefined, true)).map((t) => t.name)).toEqual([...MODEL_TOOLS]);
      // Before a look, all but the tools that act on what a look found (NAV-174).
      expect((await offeredTools(provider(canSee), schemas)).map((t) => t.name)).toEqual(MODEL_TOOLS.filter((n) => !AFTER_A_LOOK.includes(n)));
    }
  });
});

describe('in core, as registered on desktop', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });

  /** core/main.ts's composition: notes, memory and the routed desktop tools, merged. */
  function core() {
    dir = mkdtempSync(join(tmpdir(), 'navi-merged-'));
    const registry = new ToolRegistry();
    const runtime = createRuntime({
      settings: () => DEFAULTS,
      createProvider: () => { throw new Error('no model in this test'); },
      registry,
      emotion: createEmotionStore(dir),
      memory: { snapshot: () => '', episode: () => {}, prefer: () => {} },
    });
    const builtIn: Tool[] = [
      ...createNoteTools({ save: () => { throw new Error(); }, remind: () => { throw new Error(); }, search: () => [], upcoming: () => [], repeating: () => [], remove: () => {} }),
      ...createMemoryTools({ load: () => structuredClone(EMPTY), save: () => {} }),
      ...DESKTOP_TOOLS.map(({ schema, needs }) => runtime.routedTool(schema, needs)),
    ];
    for (const tool of mergeTools(builtIn)) registry.register(tool);
    return { registry, runtime };
  }

  it('registry.schemas() returns the eight', () => {
    expect(core().registry.schemas().map((s) => s.name)).toEqual([...MODEL_TOOLS]);
  });

  it.each([
    [{ where: 'screen' }, 'look_at_screen', 'screen', {}],
    [{ where: 'cursor' }, 'look_near_cursor', 'screen', {}],
    [{ where: 'window' }, 'look_at_screen', 'screen', { area: 'window' }],
  ])('look %j reaches the surface as a call for %s needing %s', async (args, tool, needs, sentArgs) => {
    const { registry, runtime } = core();
    const sent: CoreFrame[] = [];
    let deliver: (f: SurfaceFrame) => void = () => {};
    const surface: Surface = {
      hello: { t: 'hello', v: 1, token: 't', surface: { id: 'd', kind: 'desktop' }, capabilities: ['screen', 'ui', 'pointing'], lastSeq: 0, epoch: '' },
      address: 'test',
      send: (f) => { sent.push(f); },
      close: () => {},
      onFrame: (h) => { deliver = h; },
      onClose: () => {},
    };
    runtime.onSurface(surface);

    const pending = registry.run('look', args);
    const call = await vi.waitFor(() => {
      const c = sent.find((f): f is CallFrame => f.t === 'call');
      if (!c) throw new Error('no call yet');
      return c;
    });
    expect(call).toMatchObject({ tool, needs, args: sentArgs });

    deliver({ t: 'result', callId: call.callId, ok: true, data: { content: `ran ${tool}` } });
    expect((await pending).content).toBe(`DONE.\n${respell(`ran ${tool}`)}`);
  });

  it('with no desktop, says look is unavailable in the new spelling', async () => {
    const result = await core().registry.run('look', { where: 'cursor' });
    expect(result).toMatchObject({ isError: true, content: expect.stringMatching(/^FAILED: look \(where "cursor"\) is unavailable/) });
  });
});
