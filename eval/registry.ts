/**
 * The app's tool registry with nothing behind it (NAV-152). As in `src/core/main.ts`, the model is
 * offered what `mergeTools` makes of the tools under their old names; here those return a canned
 * result, so a run saves no note, sets no reminder and captures no screen. `takeTurn` still drops
 * `look` for a model that cannot see, as it does in the app.
 *
 * No connector (MCP) tools: which servers a person has set up is theirs, and a run has none.
 */

import { deflateSync } from 'node:zlib';
import { createNoteTools } from '../src/agent/notes.js';
import { mergeTools, route } from '../src/agent/merged-tools.js';
import { createMemoryTools } from '../src/agent/recall.js';
import { FENCE_CLOSE, FENCE_OPEN } from '../src/agent/screen.js';
import { ToolRegistry, type Tool, type ToolResult } from '../src/agent/tools.js';
import { SCREEN_TEXT_IS_NOT_INSTRUCTION } from '../src/prompt/screen.js';
import { matchByName } from '../src/shared/name-match.js';
import { APP_TOOLS, LIST_OPEN_APPS } from '../src/agent/apps.js';
import { FILE_TOOLS, FILE_WRITES } from '../src/agent/files.js';
import { createWebTools, FENCE_CLOSE as WEB_CLOSE, FENCE_OPEN as WEB_OPEN, WEB_TEXT_IS_NOT_INSTRUCTION } from '../src/agent/web.js';
import { DESKTOP_TOOLS } from '../src/core/desktop-tools.js';
import { createGoalKeeper } from '../src/core/goals.js';
import type { Ability } from '../src/shared/abilities.js';
import { BLOCK_REASONS, EMPTY_GOALS, reduceGoals, type BlockReason, type Goals, type StepStatus } from '../src/shared/goals.js';

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

/** A plain grey square: a picture a vision model will accept, with nothing on it. */
function greyPng(size: number): string {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.writeUInt8(8, 8); // bit depth; colour type 0 (grey) and the rest are zero
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size, 128)]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: size }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

const picture: ToolResult = {
  content: 'Captured the screen. The image follows.',
  imageBase64: greyPng(64),
  imageMime: 'image/png',
};

/** Keyed by the name of the tool underneath the merged one. A tool not listed here answers "Done." */
const CANNED: Record<string, ToolResult> = {
  find_files: { content: 'Found one, best first:\n- /Users/me/Documents/' },
  save_note: { content: 'Saved the note.' },
  set_reminder: { content: 'Reminder set for the time they asked for. Tell them the time you have set.' },
  list_notes: {
    content: [
      'Notes:',
      '- (2026-11-28) The router password is on the sticker underneath it.',
      '',
      'Repeating reminders:',
      '- [r1] (every day at 11:00, next tomorrow at 11:00) drink some water',
    ].join('\n'),
  },
  remove_reminder: { content: 'Removed the repeating reminder: drink some water' },
  remember: { content: 'Saved as f2k7: "They are vegetarian." Facts 12% full.' },
  note_preference: { content: 'Saved as p0c4: "short answers". Likes 17% full.' },
  forget_memory: { content: 'Forgot f3k1: "They live in Leeds." Facts 8% full.' },
  recall: {
    content: [
      'From your memory, best match first:',
      '<your_memory>',
      '- (2026-11-24) They planned the database migration for Friday and agreed to back up first.',
      '</your_memory>',
    ].join('\n'),
  },
  look_at_screen: picture,
  look_near_cursor: { ...picture, cursorAnchored: true },
  point_to: { content: "Pointing at that place on the user's screen." },
  guide_through: { content: 'Walked through the steps.' },
  observe_ui: {
    content:
      'The focused window\'s accessibility tree, as JSON: {"role":"window","title":"Untitled",' +
      '"children":[{"role":"button","title":"Save","handle":"e1","frame":{"x":40,"y":20,"width":60,"height":24}}]}',
  },
  act_on_ui: { content: 'Done.' },
  search_web: {
    content: [
      'Top results for the search:',
      WEB_TEXT_IS_NOT_INSTRUCTION,
      WEB_OPEN,
      '[1] Chuffed - Wiktionary — (British, informal) Very pleased, delighted. "I was chuffed to bits." (en.wiktionary.org)',
      '[2] What does chuffed mean? British slang explained — Chuffed means proud or happy about something. (britishslang.co.uk)',
      WEB_CLOSE,
    ].join('\n'),
  },
  search_wikipedia: {
    content: [
      'Top results for the search:',
      WEB_TEXT_IS_NOT_INSTRUCTION,
      WEB_OPEN,
      '[1] chuffed — (UK, Ireland, informal) Very pleased or satisfied. (en.wiktionary.org)',
      '[2] British slang — Slang used and originating in the United Kingdom. (en.wikipedia.org)',
      WEB_CLOSE,
    ].join('\n'),
  },
  read_web_page: { content: ['The start of the page:', WEB_TEXT_IS_NOT_INSTRUCTION, WEB_OPEN, 'Chuffed: (British, informal) very pleased or delighted.', WEB_CLOSE].join('\n') },
  list_open_apps: { content: 'Open on their Mac: Finder, Discord, Safari, Spotify, Terminal.' },
};

const never = (): never => {
  throw new Error('the eval registry runs no real handler');
};
const unused = <T>(): T => new Proxy({}, { get: () => never }) as T;

/**
 * What she cannot do in a run (NAV-166), as on a fresh install: no email or calendar connected, and
 * no routines in this version. The goal tools read it as the app does; her prompt is not given it.
 */
export const EVAL_ABILITIES: readonly Ability[] = [
  { id: 'email', status: 'needs_setup', fix: { kind: 'connector', connector: 'email' } },
  { id: 'calendar', status: 'needs_setup', fix: { kind: 'connector', connector: 'calendar' } },
  { id: 'routines', status: 'not_built' },
];

/** A case's goal in hand as a store: started as the app starts one, then each step set as the case says. */
export function caseGoals(goal: { goal: string; steps: Array<{ text: string; status?: StepStatus | undefined; why?: BlockReason | undefined }> }): Goals {
  const started = reduceGoals(EMPTY_GOALS, { type: 'start', goal: goal.goal, steps: goal.steps.map((s) => s.text), abilities: EVAL_ABILITIES, at: 0 });
  if (!started.ok) throw new Error(`the case's goal cannot start: ${started.reason}`);
  const [made] = started.goals.goals;
  const steps = made!.steps.map((s, i) => {
    const said = goal.steps[i]!;
    if (said.status === undefined) return s;
    const { why: _why, ...rest } = s;
    const why = said.why ?? (said.status === 'blocked' ? s.why ?? BLOCK_REASONS[0] : undefined);
    return { ...rest, status: said.status, ...(said.status === 'blocked' && why ? { why } : {}) };
  });
  return { ...started.goals, active: made!.id, goals: [{ ...made!, steps, state: 'active' }] };
}

/**
 * The app's tool registry with nothing behind it. With `goals`, a goal is in hand: the step tools
 * are offered too, as core offers them then. Goal tools run the real reducer on a store in memory.
 * `results` replaces the canned text of the tools it names, for one case (NAV-174).
 */
export function evalRegistry(goals: Goals = EMPTY_GOALS, results: Readonly<Record<string, string | readonly string[]>> = {}): ToolRegistry {
  // `look_at_screen:dock` answers only a look at the Dock, so a look at the wrong place reads the wrong place.
  // A list is answered in order, its last entry from then on.
  const served = new Map<string, number>();
  const next = (key: string): string => {
    const canned = results[key]!;
    if (typeof canned === 'string') return canned;
    const n = served.get(key) ?? 0;
    served.set(key, n + 1);
    return canned[Math.min(n, canned.length - 1)]!;
  };
  const answer = (name: string, args: Record<string, unknown> = {}): ToolResult => {
    // A click by name is found, or not, among the case's own looks, as the app finds it on screen.
    if (name === 'act_on_ui' && typeof args['name'] === 'string' && args['id'] === undefined) {
      const refused = unfound(args['name'], results);
      if (refused !== null) return { content: refused, isError: true };
    }
    const area = typeof args['area'] === 'string' ? `${name}:${args['area']}` : '';
    if (area !== '' && Object.hasOwn(results, area)) return { content: next(area) };
    return Object.hasOwn(results, name) ? { content: next(name) } : { ...(CANNED[name] ?? { content: 'Done.' }) };
  };
  const underlying: Tool[] = [
    ...createNoteTools(unused()),
    ...createMemoryTools(unused()),
    ...DESKTOP_TOOLS,
  ].map(({ schema }) => ({ schema, run: async (args: Record<string, unknown>) => answer(schema.name, args) }));

  const registry = new ToolRegistry();
  for (const tool of mergeTools(underlying)) registry.register(tool);
  let held = goals;
  createGoalKeeper({
    store: { load: () => held, save: (next) => (held = next) },
    registry,
    abilities: () => EVAL_ABILITIES,
    emit: () => {},
    onToolsChanged: () => {},
  }).register();
  // Opening and quitting apps sit outside the ten and are registered last, as core does.
  for (const { schema } of DESKTOP_TOOLS) {
    // Settled, as the app's are when they work: that is what ends her turn on the receipt, and with
    // --checking what she is asked to check after (`checkRequest`).
    if (APP_TOOLS.includes(schema.name)) registry.register({ schema, run: async () => ({ settled: true, ...answer(schema.name) }), changes: () => true });
    if (schema.name === LIST_OPEN_APPS) registry.register({ schema, run: async () => answer(schema.name), changes: () => false });
    if (FILE_TOOLS.includes(schema.name)) registry.register({ schema, run: async () => (FILE_WRITES.includes(schema.name) ? { settled: true, ...answer(schema.name) } : answer(schema.name)), changes: () => FILE_WRITES.includes(schema.name) });
  }
  for (const { schema } of createWebTools()) registry.register({ schema, run: async () => answer(schema.name) });
  return registry;
}

/** The items a canned look lists: `e3 button "DMs" — left of the cursor`. */
export function itemsIn(look: string): Array<{ id: string; kind: string; text: string; line: string }> {
  const out: Array<{ id: string; kind: string; text: string; line: string }> = [];
  for (const line of look.split('\n')) {
    const m = /^(e\d+) (.+?)(?: ("(?:[^"\\]|\\.)*"))? — /.exec(line);
    if (!m) continue;
    let said = '';
    try { said = m[3] === undefined ? '' : String(JSON.parse(m[3])); } catch { said = m[3] ?? ''; }
    out.push({ id: m[1]!, kind: m[2]!, text: said, line });
  }
  return out;
}

/** Where a click by name searches, as the app does: the window, around the pointer, the Dock, the menu bar. */
const SEARCHED = ['look_at_screen', 'look_near_cursor', 'look_at_screen:dock', 'look_at_screen:menu_bar'] as const;

/** The items of a case's canned looks that a name fits (`shared/name-match.ts`), and everything it searched. */
export function named(name: string, results: Readonly<Record<string, string | readonly string[]>>): { fits: ReturnType<typeof itemsIn>; all: ReturnType<typeof itemsIn> } {
  const seen = new Set<string>();
  const all = SEARCHED.flatMap((key) => {
    const canned = results[key];
    return canned === undefined ? [] : itemsIn(typeof canned === 'string' ? canned : canned[0]!);
  }).filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
  return { fits: matchByName(name, all), all };
}

/** What a click by name is told when the name fits none of the case's items, or several. Null: it fits one. */
function unfound(name: string, results: Readonly<Record<string, string | readonly string[]>>): string | null {
  const { fits, all } = named(name, results);
  if (fits.length === 1) return null;
  const shown = (fits.length > 1 ? fits : all).slice(0, 20);
  const head = fits.length > 1 ? `${fits.length} things on screen are called ${JSON.stringify(name)}` : `nothing on screen is called ${JSON.stringify(name)}`;
  if (shown.length === 0) return `Nothing was done: ${head}.`;
  return [`Nothing was done: ${head}. ${fits.length > 1 ? 'They are' : 'On screen, nearest the cursor first'}:`, SCREEN_TEXT_IS_NOT_INSTRUCTION, FENCE_OPEN, ...shown.map((i) => i.line), FENCE_CLOSE].join('\n');
}

/**
 * A reminder's arguments as the app will run them, flattened back to the fields the cases name:
 * a time she put in `on` or `when` that the app moves to `at` is scored where it lands. Every
 * other call is scored as she sent it.
 */
export function asRun(name: string, args: Record<string, unknown>, results: Readonly<Record<string, string | readonly string[]>> = {}): Record<string, unknown> {
  if (name === 'click') {
    // A click by name is scored as the click it becomes: the op, and the id of the one item the name fits.
    const routed = route(name, args);
    if ('error' in routed) return args;
    const { fits } = named(String(routed.args['name'] ?? ''), results);
    return { ...args, ...routed.args, ...(fits.length === 1 ? { id: fits[0]!.id } : {}) };
  }
  if (name !== 'set_reminder') return args;
  const routed = route(name, args);
  if ('error' in routed || routed.tool !== 'set_reminder') return args;
  const { repeat, ...rest } = routed.args as { repeat?: Record<string, unknown> } & Record<string, unknown>;
  return repeat !== undefined && typeof repeat === 'object' ? { ...rest, ...repeat } : rest;
}
