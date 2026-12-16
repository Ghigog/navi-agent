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
import { ToolRegistry, type Tool, type ToolResult } from '../src/agent/tools.js';
import { APP_TOOLS, LIST_OPEN_APPS, OPEN_APP, THEN_OPEN, openedText, SWITCH_TO_WINDOW, windowText } from '../src/agent/apps.js';
import { FILE_TOOLS, FILE_WRITES } from '../src/agent/files.js';
import { MAC_TOOLS, SEND_EMAIL, SEND_IMESSAGE } from '../src/agent/mac-tools.js';
import { createWebTools, FENCE_CLOSE as WEB_CLOSE, FENCE_OPEN as WEB_OPEN, WEB_TEXT_IS_NOT_INSTRUCTION } from '../src/agent/web.js';
import { DESKTOP_TOOLS } from '../src/core/desktop-tools.js';
import { handsSchema } from '../src/agent/claude-hands.js';
import { lookFor } from '../src/agent/screen.js';
import type { Ranker } from '../src/agent/rank.js';
import { moreLine, narrow } from '../src/shared/narrow.js';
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

/** The items of a canned look: the lines between its fence markers. */
const itemsOf = (text: string | undefined): string[] => {
  if (text === undefined) return [];
  const open = text.indexOf('<<<SCREEN');
  const close = text.indexOf('SCREEN>>>');
  return open < 0 || close < open ? [] : text.slice(open + '<<<SCREEN'.length, close).split('\n').filter((l) => /^e\d+ /.test(l.trim()));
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
  read_email: { content: 'Newest in their inbox in Mail:\n1. From Sam Lee <sam@example.com>, "Lunch Friday?", today 09:12, unread. It says: "Are we still on for Friday? I can do 1pm."' },
  send_email: { content: 'The email to Sam Lee <sam@example.com> was sent from Mail.' },
  read_calendar: { content: 'Today: 09:00–09:15 Standup (Work); 15:00–16:00 Dentist at High St (Home).' },
  send_text_message: { content: 'The iMessage to Mum <+447700900123> was sent.' },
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
/** A case's canned answers, by the name of the tool underneath. A list is answered in order. */
export function answerer(results: Readonly<Record<string, string | readonly string[]>> = {}): (name: string, args?: Record<string, unknown>) => ToolResult {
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
  const first = (canned: string | readonly string[] | undefined): string | undefined => (canned === undefined || typeof canned === 'string' ? canned : canned[0]);
  const answer = (name: string, args: Record<string, unknown> = {}): ToolResult => {
    const area = typeof args['area'] === 'string' ? `${name}:${args['area']}` : '';
    // A screen look carries the Dock and menu bar, as the app's does: the case's own, after its screen.
    if (name === 'look_at_screen' && args['area'] === undefined && Object.hasOwn(results, name)) {
      const extra = ['look_at_screen:dock', 'look_at_screen:menu_bar'].flatMap((k) => itemsOf(first(results[k])));
      if (extra.length > 0) {
        const text = next(name);
        const at = text.indexOf('SCREEN>>>');
        return { content: at < 0 ? text : `${text.slice(0, at)}${extra.join('\n')}\n${text.slice(at)}` };
      }
    }
    if (area !== '' && Object.hasOwn(results, area)) return { content: next(area) };
    return Object.hasOwn(results, name) ? { content: next(name) } : { ...(CANNED[name] ?? { content: 'Done.' }) };
  };
  return answer;
}

/** Scores a narrowed canned look by meaning, as the app does; unset, by shared words only. */
let ranker: Ranker | null = null;
export function setEvalRanker(r: Ranker | null): void {
  ranker = r;
}

const ITEM_LINE = /^(e\d+) (.*?)(?: ("(?:[^"\\]|\\.)*"))? — (.*)$/;

/**
 * A canned look answered as the app answers a look with `for` or `kind` (16 December 2026):
 * the first list's items ranked by `shared/narrow.ts`, ten shown with their own ids, and the line
 * counting the rest. Ids are kept, so a case's expected id means the same item either way.
 */
export async function narrowCanned(content: string, args: Record<string, unknown>): Promise<string> {
  const wanted = lookFor(args);
  if (wanted === null) return content;
  const lines = content.split('\n');
  const open = lines.indexOf('<<<SCREEN');
  const close = lines.indexOf('SCREEN>>>', open + 1);
  if (open < 1 || close < 0) return content;
  const items = lines.slice(open + 1, close).flatMap((line) => {
    const m = ITEM_LINE.exec(line);
    if (!m) return [];
    let text = '';
    try { text = m[3] ? String(JSON.parse(m[3])) : ''; } catch { text = m[3] ?? ''; }
    return [{ line, kind: m[2]!, text }];
  });
  if (items.length === 0) return content;
  const scores = wanted.query && ranker ? await ranker(wanted.query, items.map((i) => `${i.kind} ${i.text}`)) : null;
  const { shown, more } = narrow(items, { ...wanted, scores });
  const header = lines.slice(0, open).map((l, i) => i !== 0 ? l : l.replace(/\((\d+) items?, ([^)]*)\)/, () =>
    `(${shown.length} item${shown.length === 1 ? '' : 's'}, ${wanted.query ? `closest to ${JSON.stringify(wanted.query)} first` : 'nearest the cursor first'})`));
  const after = moreLine(more, wanted.query);
  return [...header, '<<<SCREEN', ...shown.map((i) => i.line), 'SCREEN>>>', ...(after ? [after] : []), ...lines.slice(close + 1)].join('\n');
}

const LOOKS = new Set(['look_at_screen', 'look_near_cursor']);

/** The desktop's tools under their own names, answering from a case: what Claude is given in a handed job. */
export function cannedDesktop(results: Readonly<Record<string, string | readonly string[]>> = {}): Tool[] {
  const answer = answerer(results);
  return DESKTOP_TOOLS.map(({ schema }) => ({ schema, run: async (args: Record<string, unknown>) => answer(schema.name, args) }));
}

export function evalRegistry(
  goals: Goals = EMPTY_GOALS,
  results: Readonly<Record<string, string | readonly string[]>> = {},
  mac = false,
  /** `ask_claude`, when the case is run with Claude as her hands: what a job comes back as. */
  hands?: (job: string, results: Readonly<Record<string, string | readonly string[]>>) => Promise<ToolResult>,
): ToolRegistry {
  const answer = answerer(results);
  const underlying: Tool[] = [
    ...createNoteTools(unused()),
    ...createMemoryTools(unused()),
    ...DESKTOP_TOOLS,
  ].map(({ schema }) => ({
    schema,
    run: async (args: Record<string, unknown>): Promise<ToolResult> => {
      const said = answer(schema.name, args);
      return LOOKS.has(schema.name) && typeof said.content === 'string' ? { ...said, content: await narrowCanned(said.content, args) } : said;
    },
  }));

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
    // --checking what she is asked to check after (`checkRequest`). Bringing a window forward is
    // not, as in the app: it is how typing or pasting there starts.
    const goesOn = schema.name === SWITCH_TO_WINDOW;
    // What the app says after opening or bringing forward, not "Done.": she reads that and nothing
    // else before her next step (12 December 2026: told "Done." she opened WhatsApp twice).
    const said = (args: Record<string, unknown>): ToolResult | undefined => {
      const name = typeof args['name'] === 'string' && args['name'].trim() !== '' ? args['name'].trim() : undefined;
      if (name === undefined || Object.hasOwn(results, schema.name)) return undefined;
      const inside = typeof args[THEN_OPEN] === 'string' && args[THEN_OPEN].trim() !== '' ? args[THEN_OPEN].trim() : undefined;
      if (schema.name === OPEN_APP && inside !== undefined) return { content: `${openedText({ name })} Clicked "${inside}" in its window.` };
      if (schema.name === OPEN_APP) return { content: openedText({ name }) };
      if (schema.name === SWITCH_TO_WINDOW) return { content: windowText('front', name) };
      return undefined;
    };
    if (APP_TOOLS.includes(schema.name)) registry.register({ schema, run: async (args) => ({ ...(goesOn ? {} : { settled: true }), ...(said(args) ?? answer(schema.name)) }), changes: () => true });
    if (schema.name === LIST_OPEN_APPS) registry.register({ schema, run: async () => answer(schema.name), changes: () => false });
    if (FILE_TOOLS.includes(schema.name)) registry.register({ schema, run: async () => (FILE_WRITES.includes(schema.name) ? { settled: true, ...answer(schema.name) } : answer(schema.name)), changes: () => FILE_WRITES.includes(schema.name) });
  }
  for (const { schema } of createWebTools()) registry.register({ schema, run: async () => answer(schema.name) });
  // The Mac's Mail, Calendar and Messages, when the case has them connected: last, as core adds them.
  if (mac) {
    for (const { schema } of DESKTOP_TOOLS) {
      if (!MAC_TOOLS.includes(schema.name)) continue;
      const sends = schema.name === SEND_EMAIL || schema.name === SEND_IMESSAGE;
      registry.register({ schema, run: async () => ({ ...(sends ? { settled: true } : {}), ...answer(schema.name) }), changes: () => sends });
    }
  }
  // Claude as her hands (agent/claude-hands.ts): last, as core adds it, only when asked for.
  if (hands) {
    registry.register({
      schema: handsSchema,
      run: async (args) => hands(typeof args['job'] === 'string' ? args['job'] : '', results),
      changes: () => true,
    });
  }
  return registry;
}

/**
 * A reminder's arguments as the app will run them, flattened back to the fields the cases name:
 * a time she put in `on` or `when` that the app moves to `at` is scored where it lands. Every
 * act_on_ui is scored as routed, so an id she sent as "handle" counts as the id it runs as. Every
 * other call is scored as she sent it.
 */
export function asRun(name: string, args: Record<string, unknown>): Record<string, unknown> {
  // An item id sent as "handle", which the app reads as the id (merged-tools.ts).
  if (name === 'act_on_ui') {
    const routed = route(name, args);
    return 'error' in routed ? args : routed.args;
  }
  if (name !== 'set_reminder') return args;
  const routed = route(name, args);
  if ('error' in routed || routed.tool !== 'set_reminder') return args;
  const { repeat, ...rest } = routed.args as { repeat?: Record<string, unknown> } & Record<string, unknown>;
  return repeat !== undefined && typeof repeat === 'object' ? { ...rest, ...repeat } : rest;
}
