/**
 * The tools the model chooses among (NAV-154, reshaped by NAV-173, NAV-171): ten, each doing one thing.
 *
 * NAV-154 merged eleven tools into seven, two of them multi-action (`notes { action }`,
 * `remember { kind }`). On `gemma4:e2b` those two were almost never called: she answered "write
 * this down" with "Done, I've saved it" and no call. NAV-173 measured why — mostly the wording of
 * the DONE/FAILED rule, then the multi-action shape — and split the common actions back into
 * single-purpose tools with flat arguments, which a 2B model fills in correctly.
 *
 * Only the model-facing registry changes (risk R7): the protocol's capability names, the safety
 * policy tables, the confirm card, the audit log and the Android tool host all key on the old
 * names, so each tool here is a thin router that calls the existing tool *by its old name* with
 * the arguments it always took. Since NAV-160 every `look` returns text read by macOS, so
 * `where: "window"` runs `look_at_screen` narrowed to the focused window.
 *
 * | Model sees                                  | Runs              | With                       |
 * | ------------------------------------------- | ----------------- | -------------------------- |
 * | look { where: "screen" }                    | look_at_screen    | {}                         |
 * | look { where: "cursor" }                    | look_near_cursor  | {}                         |
 * | look { where: "window" }                    | look_at_screen    | { area: "window" }         |
 * | look { where: "dock" }                      | look_at_screen    | { area: "dock" }           |
 * | look { where: "menu bar" }                  | look_at_screen    | { area: "menu_bar" }       |
 * | look { where: "open windows" }              | look_at_screen    | { area: "windows" }        |
 * | look { where: "notifications" }             | look_at_screen    | { area: "notifications" }  |
 * | save_note { text, tags }                    | save_note         | { text, tags }             |
 * | find_notes { query }                        | list_notes        | { query }                  |
 * | set_reminder { text, when }                 | set_reminder      | { text, when }             |
 * | set_reminder { text, every, on, at }        | set_reminder      | { text, repeat: {…} }      |
 * | set_reminder { stop }                       | remove_reminder   | { id: stop }               |
 * | save_memory { text }                        | remember          | { fact: text }             |
 * | save_memory { text, liked }                 | note_preference   | { about: text, liked }     |
 * | save_memory { …, replaces }                 | the same, with    | { …, replaces }            |
 * | forget_memory { id }                        | forget_memory     | { id }                     |
 * | recall { query }                            | recall            | { query }                  |
 * | point_to { id }                             | point_to          | { id }                     |
 * | guide_through, act_on_ui                    | the same name     | the same args              |
 *
 * NAV-171 adds replace, remove and search to memory as the smallest flat shapes, after NAV-173
 * found `remember { action, kind }` was almost never called: replace is one optional field on the
 * tool she already calls, and remove and search are tools of their own. Ten is the ceiling.
 *
 * What comes back is the old tool's result, with any old tool name in its text rewritten to the
 * new spelling, so a result never tells the model to call a tool it was not given.
 */

import type { ToolSchema } from '../prompt/types.js';
import type { Tool, ToolResult } from './tools.js';
import { isLookKind, LOOK_KINDS } from '../shared/narrow.js';

/** Where a call goes: the old tool's name and the arguments it takes. */
export interface Route {
  tool: string;
  args: Record<string, unknown>;
  /** Run first, and the route stops if it fails: look { app } brings that app to the front, then reads it. */
  before?: { tool: string; args: Record<string, unknown> };
}

/** The ten model-facing names, in the order they are registered. */
export const MODEL_TOOLS = [
  'look', 'point_to', 'save_note', 'find_notes', 'set_reminder', 'save_memory', 'forget_memory', 'recall', 'guide_through', 'act_on_ui',
] as const;
export type ModelTool = (typeof MODEL_TOOLS)[number];

/**
 * No "dock" or "menu bar" of their own (11 December 2026): asked to click in Slack or Notes she
 * chose the Dock and clicked the app's icon. "screen" carries both.
 */
export const LOOK_WHERE = ['cursor', 'screen', 'window', 'open windows', 'notifications'] as const;
/** The looks at what is outside any app's window, where a named app is what to find, not what to read. */
const OUTSIDE_WINDOWS: readonly string[] = ['dock', 'menu bar', 'open windows', 'notifications'];
/** How long look { app } waits after bringing the app forward before it reads the focused window. */
export const BRING_FORWARD_MS = 300;
export const REPEAT_EVERY = ['day', 'week', 'month'] as const;
/**
 * "select" is a drag by another name (Nico chose, 12 December 2026): asked to "select these three
 * lines" she pointed, and on a small model an argument's name outweighs a description.
 */
export const UI_OPS = ['click', 'right_click', 'drag', 'select', 'type', 'focus', 'key', 'scroll'] as const;

const LOOK_ROUTES: Record<(typeof LOOK_WHERE)[number] | 'dock' | 'menu bar', Route> = {
  cursor: { tool: 'look_near_cursor', args: {} },
  screen: { tool: 'look_at_screen', args: {} },
  window: { tool: 'look_at_screen', args: { area: 'window' } },
  // No longer offered; one she sends anyway reads the whole screen, which has both.
  dock: { tool: 'look_at_screen', args: {} },
  'menu bar': { tool: 'look_at_screen', args: {} },
  'open windows': { tool: 'look_at_screen', args: { area: 'windows' } },
  notifications: { tool: 'look_at_screen', args: { area: 'notifications' } },
};

/** Every old tool a model-facing tool may reach. Pass-throughs reach their own name. */
export const ROUTES_TO: Record<ModelTool, readonly string[]> = {
  look: ['look_near_cursor', 'look_at_screen', 'switch_to_window'],
  point_to: ['point_to'],
  save_note: ['save_note'],
  find_notes: ['list_notes'],
  set_reminder: ['set_reminder', 'remove_reminder'],
  save_memory: ['remember', 'note_preference'],
  forget_memory: ['forget_memory'],
  recall: ['recall'],
  guide_through: ['guide_through'],
  act_on_ui: ['act_on_ui'],
};

/** How an old name is spelled to the model now. */
const NEW_SPELLING: Record<string, string> = {
  look_at_screen: 'look (where "screen")',
  look_near_cursor: 'look (where "cursor")',
  observe_ui: 'look (where "window")',
  list_notes: 'find_notes',
  remove_reminder: 'set_reminder (stop)',
  note_preference: 'save_memory (with liked)',
};
const OLD_NAMES = new RegExp(`\\b(${Object.keys(NEW_SPELLING).join('|')})\\b`, 'g');

/** Rewrites old tool names in a result's text. One pass, so a rewrite is never rewritten again. */
export function respell(text: string): string {
  return text.replace(OLD_NAMES, (name) => NEW_SPELLING[name] ?? name);
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const choices = (list: readonly string[]): string => list.map((c) => `"${c}"`).join(', ');

/** A closed choice. `ToolSchema`'s property type has no `enum`, but the providers pass it through as JSON Schema. */
const oneOf = (values: readonly string[], description: string): { type: string; description: string } =>
  ({ type: 'string', enum: [...values], description }) as { type: string; description: string };

/** Copies the given keys that the model actually sent. */
function pick(args: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (args[k] !== undefined) out[k] = args[k];
  return out;
}

/**
 * The user's words for a one-off time, tidied the way a small model mangles them: "20 minutes"
 * and "20 minutes from now" both mean "in 20 minutes", which is the form `resolveWhen` reads.
 * Nothing is calculated here; it only restores the words the user said.
 */
export function tidyWhen(when: string): string {
  const w = when.trim().replace(/\s+from now$/i, '').replace(/\s+later$/i, '');
  if (/^(\d+|an?|one|two|three|four|five|ten|twenty|thirty|half an?)\s*(min|mins|minutes?|hours?|hrs?|days?|weeks?)$/i.test(w)) {
    return `in ${w}`;
  }
  return w;
}

/** `liked` as a model may send it: a boolean, or the word for one. */
function likedOf(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === 'yes') return true;
  if (v === 'false' || v === 'no') return false;
  return undefined;
}

const TIME_OF_DAY = /\d\s*(am|pm)\b|\d:\d\d|\b(noon|midday|midnight|morning|afternoon|evening|night)\b/i;

/**
 * The repeat object from the flat fields, putting each of her words where it belongs: she often
 * writes the time of day in `when` ("3pm") or `on` ("8am"), or the day of the month in `at`
 * ("1st of the month").
 * Only moves words between fields; `resolveRepeat` still reads them and refuses what it cannot.
 */
export function repeatOf(every: string, on?: string, at?: string, when?: string): Record<string, string> {
  let day: string | undefined;
  let time = at;
  // "8am" in `on` (9 December 2026: every day at 8am came as { every: day, on: "8am" }) is the time.
  for (const said of [on, when, at]) {
    if (said === undefined) continue;
    const [before, after] = said.split(/\s+at\s+/i) as [string, string | undefined];
    if (after !== undefined && time === undefined) time = after;
    const part = after !== undefined ? before : said;
    if (TIME_OF_DAY.test(part)) time ??= part;
    else if (every !== 'day') day ??= part;
  }
  if (time !== undefined && !TIME_OF_DAY.test(time)) time = undefined;
  if (every === 'month' && day !== undefined) day = /(\d{1,2})/.exec(day)?.[1] ?? day;
  if (every === 'day') day = undefined;
  return { every, ...(day === undefined ? {} : { on: day }), ...(time === undefined ? {} : { at: time }) };
}

function reminderRoute(args: Record<string, unknown>): Route | { error: string } {
  const what = text(args['text']);
  const stop = text(args['stop']) ?? text(args['id']);
  if (stop !== undefined) return { tool: 'remove_reminder', args: { id: stop } };
  if (what === undefined) return { error: 'the "text" field is missing' };

  // The nested shape the old tool takes, passed through as it is.
  const nested = args['repeat'];
  if (nested !== null && typeof nested === 'object' && Object.keys(nested).length > 0) {
    return { tool: 'set_reminder', args: { text: what, repeat: nested } };
  }

  const when = text(args['when']);
  const at = text(args['at']);
  // `repeat: "week"` is how she most often half-remembers `every`.
  const every = text(args['every']) ?? (typeof nested === 'string' ? text(nested) : undefined);
  if (every !== undefined) return { tool: 'set_reminder', args: { text: what, repeat: repeatOf(every, text(args['on']), at, when) } };

  // "Tomorrow at 3pm" came as { on: "tomorrow", when: "3pm" } (9 December 2026): the day is kept.
  const on = text(args['on']);
  const dated = on === undefined || when === undefined || when.toLowerCase().includes(on.toLowerCase())
    ? when ?? on
    : TIME_OF_DAY.test(when) && !/\bat\b/i.test(when) ? `${on} at ${when}` : `${on} ${when}`;
  const words = dated === undefined ? at ?? '' : at === undefined || dated.includes(at) ? dated : `${dated} at ${at}`;
  return { tool: 'set_reminder', args: { text: what, when: tidyWhen(words) } };
}

/**
 * Where a call goes, or the error to hand back to the model. Pure, so the table test can check
 * every action against it without running anything.
 */
export function route(name: string, args: Record<string, unknown>): Route | { error: string } {
  switch (name) {
    case 'look': {
      const where = args['where'];
      const to = typeof where === 'string' && Object.hasOwn(LOOK_ROUTES, where) ? LOOK_ROUTES[where as keyof typeof LOOK_ROUTES] : undefined;
      // An app they name is read where it is, whatever is in front: its window, brought forward.
      // Not on a look outside any window: "right-click CurseForge in my Dock" names the icon, not a window to read.
      const app = OUTSIDE_WINDOWS.includes(where as string) ? undefined : text(args['app']);
      // What the look is after (16 December 2026): passed on as it is, for the look to rank by.
      const wanted = { ...pick(args, ['for']), ...(isLookKind(args['kind']) ? { kind: args['kind'] } : {}) };
      if (app !== undefined) return { tool: 'look_at_screen', args: { area: 'window', ...wanted }, before: { tool: 'switch_to_window', args: { name: app } } };
      if (!to) return { error: `look needs "where": one of ${choices(LOOK_WHERE)}.` };
      return { tool: to.tool, args: { ...to.args, ...wanted } };
    }
    case 'save_note':
      return { tool: 'save_note', args: pick(args, ['text', 'tags']) };
    case 'find_notes':
      return { tool: 'list_notes', args: { query: text(args['query']) ?? '' } };
    case 'set_reminder':
      return reminderRoute(args);
    case 'save_memory': {
      // `text` is the field; the old names are taken too, because a model that half-remembers a
      // schema should still have its words kept.
      const said = text(args['text']) ?? text(args['fact']) ?? text(args['about']) ?? '';
      const liked = likedOf(args['liked']);
      const replaces = text(args['replaces']);
      if (replaces !== undefined && liked === undefined && /^\W*p/i.test(replaces)) {
        // Changing a preference without saying which side: it stays on the side it was (NAV-171).
        return { tool: 'note_preference', args: { about: said, replaces } };
      }
      const also = replaces === undefined ? {} : { replaces };
      if (liked !== undefined || args['kind'] === 'preference') {
        return { tool: 'note_preference', args: { about: said, liked: liked ?? true, ...also } };
      }
      return { tool: 'remember', args: { fact: said, ...also } };
    }
    case 'point_to': {
      const id = text(args['id']);
      return id === undefined ? { error: 'the "id" field is missing' } : { tool: 'point_to', args: { id } };
    }
    case 'forget_memory':
      return { tool: 'forget_memory', args: { id: text(args['id']) ?? '' } };
    case 'recall':
      return { tool: 'recall', args: { query: text(args['query']) ?? '' } };
    case 'guide_through':
      return { tool: name, args };
    case 'act_on_ui': {
      // An item from her look named under the inner tool's other field ("handle": "e9") is still that item.
      const handle = text(args['handle']);
      if (text(args['id']) === undefined && handle !== undefined && /^e\d+$/.test(handle)) {
        const { handle: _, ...rest } = args;
        return { tool: name, args: { ...rest, id: handle } };
      }
      return { tool: name, args };
    }
    default:
      return { error: `No tool named "${name}".` };
  }
}

/**
 * Whether a call changes something the user owns, which earns it a receipt (NAV-155). Looking,
 * pointing, walking through and finding notes are not changes.
 */
export function changes(name: string, _args: Record<string, unknown>): boolean {
  switch (name) {
    case 'save_note':
    case 'set_reminder':
    case 'save_memory':
    case 'forget_memory':
    case 'act_on_ui':
      return true;
    default:
      return false;
  }
}

const obj = (properties: Record<string, unknown>, required: string[] = []): ToolSchema['parameters'] =>
  ({ type: 'object', properties, required }) as ToolSchema['parameters'];
const str = (description: string) => ({ type: 'string', description });
const num = (description: string) => ({ type: 'number', description });

/**
 * The schemas. Each description says what the tool does, never when to use it (CLAUDE.md); every
 * closed choice is an enum (NAV-173: the tools are about half the static prefix).
 */
const SCHEMAS: Record<ModelTool, ToolSchema> = {
  look: {
    name: 'look',
    description: 'Read what is on the user\'s screen. Each item it finds gets an id that clicking and pointing take.',
    parameters: obj({
      where: oneOf(LOOK_WHERE, '"cursor" for "this"/"here" or what they point at, "screen" for the whole screen with its Dock and menu bar, "window" for its buttons and fields, "open windows" for every window\'s title and place, "notifications" for the ones that came in lately.'),
      app: str('An app they name, e.g. "WhatsApp": its window is brought forward and read.'),
      for: str('What you are looking for there, in a few words, e.g. "Mum\'s chat": the ten items most like it are listed.'),
      kind: oneOf(LOOK_KINDS, 'Only items of this kind.'),
    }, ['where']),
  },
  point_to: {
    name: 'point_to',
    description: 'Point at one item from your last look.',
    parameters: obj({ id: str('The item id, e.g. "e2".') }, ['id']),
  },
  save_note: {
    name: 'save_note',
    description: 'Save a note for them to find later, in their words.',
    parameters: obj({ text: str('The note, in their words.') }, ['text']),
  },
  find_notes: {
    name: 'find_notes',
    description: 'Look up their notes and reminders.',
    parameters: obj({ query: str('Words to look for, or empty for all.') }),
  },
  set_reminder: {
    name: 'set_reminder',
    description: 'Remind the user of something later, or stop a repeating reminder.',
    parameters: obj({
      text: str('What to remind them of.'),
      when: str('One-off: their words, e.g. "in 20 minutes", "tomorrow at 3pm".'),
      every: oneOf(REPEAT_EVERY, 'For a repeating reminder: how often.'),
      on: str('For a repeating reminder: weekday, or day of the month like "1".'),
      at: str('For a repeating reminder: time of day, e.g. "8am".'),
      stop: str('Only to stop a repeating reminder: its id from find_notes.'),
    }),
  },
  save_memory: {
    name: 'save_memory',
    description: 'Save something to your memory of them, kept across days.',
    parameters: obj({
      text: str('One short sentence, e.g. "Their sister is Maya."'),
      liked: { type: 'boolean', description: 'Only for feedback on you: true if they liked it.' },
      replaces: str('Only to update one already in your memory: its id.'),
    }, ['text']),
  },
  forget_memory: {
    name: 'forget_memory',
    description: 'Forget one thing in your memory of them.',
    parameters: obj({ id: str('Its id in your memory.') }, ['id']),
  },
  recall: {
    name: 'recall',
    description: 'Search your past conversations.',
    parameters: obj({ query: str('Words to look for.') }, ['query']),
  },
  guide_through: {
    name: 'guide_through',
    description: 'Walk the user through steps on screen, all steps in one call.',
    parameters: obj({
      steps: str('JSON array of {"text","x","y"}, x and y 0 to 1000.'),
    }, ['steps']),
  },
  act_on_ui: {
    name: 'act_on_ui',
    description: 'Click, right-click, drag, select, type, press a key or scroll on something from your look.',
    parameters: obj({
      op: oneOf(UI_OPS, 'What to do. "select" selects the text from "id" through "to".'),
      id: str('The item to act on, e.g. "e1".'),
      to: str('For "drag": the item id to let go at. For "select": the last item to select.'),
      handle: str('Element handle from look "window".'),
      text: str('For "type".'),
      combo: str('For "key", e.g. "cmd+a".'),
      dx: num('For "scroll".'),
      dy: num('For "scroll".'),
    }, ['op']),
  },
};

/**
 * The model-facing tools over `underlying`, the existing tools by their old names. A tool is
 * offered when at least one tool it reaches is present; an action whose tool is absent says so,
 * as any unknown tool does.
 */
/**
 * "dock" and "menu bar" are no longer offered, but she still sent "menu bar" (2 of 2 on one case,
 * 11 December 2026) and, refused, gave up. Both are on the screen look, so that is what she gets.
 */
export function lookArgs(args: Record<string, unknown>): Record<string, unknown> {
  // An app named with them is an icon or a menu to find there, not a window to bring forward.
  if (args['where'] !== 'dock' && args['where'] !== 'menu bar') return args;
  const { app: _app, ...rest } = args;
  return { ...rest, where: 'screen' };
}

export function mergeTools(underlying: readonly Tool[]): Tool[] {
  const byName = new Map(underlying.map((t) => [t.schema.name, t]));

  const dispatch = async (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
    const r = route(name, args);
    if ('error' in r) return { content: r.error, isError: true };
    const tool = byName.get(r.tool);
    if (!tool) return { content: `${respell(r.tool)} is not available here.`, isError: true };
    if (r.before) {
      const first = byName.get(r.before.tool);
      if (!first) return { content: `${respell(r.before.tool)} is not available here.`, isError: true };
      const brought = await first.run(r.before.args);
      if (brought.isError === true) return { ...brought, content: respell(brought.content) };
      // The window it brought forward takes a moment to become the focused one.
      await new Promise((resolve) => setTimeout(resolve, BRING_FORWARD_MS));
    }
    const result = await tool.run(r.args);
    return { ...result, content: respell(result.content) };
  };

  const merged: Tool[] = [];
  for (const name of MODEL_TOOLS) {
    if (!ROUTES_TO[name].some((t) => byName.has(t))) continue;
    merged.push({
      schema: SCHEMAS[name],
      run: (args) => dispatch(name, args),
      changes: (args) => changes(name, args),
      ...(name === 'look' ? { prepare: lookArgs } : {}),
    });
  }
  return merged;
}

/** The look's schema, for the eval to measure it without `for` and `kind` (`--look-plain`). */
export const LOOK_SCHEMA = SCHEMAS.look;
