/**
 * The tools the model chooses among (NAV-154): seven, plainly described.
 *
 * A small model picks well among five to eight tools and badly among twelve, so the model-facing
 * registry merges today's tools into seven. Only the model-facing registry changes (risk R7): the
 * protocol's capability names, the safety policy tables, the confirm card, the audit log and the
 * Android tool host all key on the old names, so each merged tool is a thin router that calls the
 * existing tool *by its old name* with the arguments it always took. Since NAV-160 every `look`
 * returns text read by macOS, so `where: "window"` runs `look_at_screen` narrowed to the focused
 * window; its accessibility items keep their `act_on_ui` handles, and `act_on_ui` still asks the
 * same gate on the desktop.
 *
 * | Model sees                              | Runs              | With                 |
 * | --------------------------------------- | ----------------- | -------------------- |
 * | look { where: "screen" }                | look_at_screen    | {}                   |
 * | look { where: "cursor" }                | look_near_cursor  | {}                   |
 * | look { where: "window" }                | look_at_screen    | { area: "window" }   |
 * | notes { action: "save", text, tags }    | save_note         | { text, tags }       |
 * | notes { action: "list" }                | list_notes        | { query: "" }        |
 * | notes { action: "search", query }       | list_notes        | { query }            |
 * | notes { action: "remove_reminder", id } | remove_reminder   | { id }               |
 * | remember { kind: "fact", text }         | remember          | { fact: text }       |
 * | remember { kind: "preference", ... }    | note_preference   | { about: text, liked }|
 * | point_to, set_reminder, guide_through, act_on_ui | the same name | the same args    |
 *
 * What comes back is the old tool's result, with any old tool name in its text rewritten to the
 * new spelling, so a result never tells the model to call a tool it was not given.
 */

import type { ToolSchema } from '../prompt/types.js';
import { ONLY_WHEN_ASKED } from './screen.js';
import type { Tool, ToolResult } from './tools.js';

/** Where a merged call goes: the old tool's name and the arguments it takes. */
export interface Route {
  tool: string;
  args: Record<string, unknown>;
}

/** The seven model-facing names, in the order they are registered. */
export const MODEL_TOOLS = ['look', 'point_to', 'notes', 'set_reminder', 'remember', 'guide_through', 'act_on_ui'] as const;
export type ModelTool = (typeof MODEL_TOOLS)[number];

export const LOOK_WHERE = ['cursor', 'screen', 'window'] as const;
export const NOTES_ACTIONS = ['save', 'list', 'search', 'remove_reminder'] as const;
export const REMEMBER_KINDS = ['fact', 'preference'] as const;
export const UI_OPS = ['click', 'type', 'focus', 'key', 'scroll'] as const;

const LOOK_ROUTES: Record<(typeof LOOK_WHERE)[number], Route> = {
  cursor: { tool: 'look_near_cursor', args: {} },
  screen: { tool: 'look_at_screen', args: {} },
  window: { tool: 'look_at_screen', args: { area: 'window' } },
};

/** Every old tool a merged tool may reach, by merged tool. Pass-throughs reach their own name. */
export const ROUTES_TO: Record<ModelTool, readonly string[]> = {
  look: ['look_near_cursor', 'look_at_screen'],
  point_to: ['point_to'],
  notes: ['save_note', 'list_notes', 'remove_reminder'],
  set_reminder: ['set_reminder'],
  remember: ['remember', 'note_preference'],
  guide_through: ['guide_through'],
  act_on_ui: ['act_on_ui'],
};

/** How an old name is spelled to the model now. */
const NEW_SPELLING: Record<string, string> = {
  look_at_screen: 'look (where "screen")',
  look_near_cursor: 'look (where "cursor")',
  observe_ui: 'look (where "window")',
  save_note: 'notes (action "save")',
  list_notes: 'notes (action "list")',
  remove_reminder: 'notes (action "remove_reminder")',
  note_preference: 'remember (kind "preference")',
};
const OLD_NAMES = new RegExp(`\\b(${Object.keys(NEW_SPELLING).join('|')})\\b`, 'g');

/** Rewrites old tool names in a result's text. One pass, so a rewrite is never rewritten again. */
export function respell(text: string): string {
  return text.replace(OLD_NAMES, (name) => NEW_SPELLING[name] ?? name);
}

const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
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
 * Where a merged call goes, or the error to hand back to the model. Pure, so the table test can
 * check every action against it without running anything.
 */
export function route(name: string, args: Record<string, unknown>): Route | { error: string } {
  switch (name) {
    case 'look': {
      const where = args['where'];
      const to = typeof where === 'string' && Object.hasOwn(LOOK_ROUTES, where) ? LOOK_ROUTES[where as keyof typeof LOOK_ROUTES] : undefined;
      if (!to) return { error: `look needs "where": one of ${choices(LOOK_WHERE)}.` };
      return { tool: to.tool, args: { ...to.args } };
    }
    case 'notes': {
      switch (args['action']) {
        case 'save': return { tool: 'save_note', args: pick(args, ['text', 'tags']) };
        case 'list': return { tool: 'list_notes', args: { query: '' } };
        case 'search': return { tool: 'list_notes', args: { query: text(args['query']) ?? '' } };
        case 'remove_reminder': return { tool: 'remove_reminder', args: pick(args, ['id']) };
        default: return { error: `notes needs "action": one of ${choices(NOTES_ACTIONS)}.` };
      }
    }
    case 'remember': {
      // `text` is the field; the old names are taken too, because a model that half-remembers a
      // schema should still have its words kept.
      const said = text(args['text']) ?? text(args['fact']) ?? text(args['about']);
      switch (args['kind']) {
        case 'fact': return { tool: 'remember', args: { fact: said ?? '' } };
        case 'preference': return { tool: 'note_preference', args: { about: said ?? '', liked: args['liked'] } };
        default: return { error: `remember needs "kind": one of ${choices(REMEMBER_KINDS)}.` };
      }
    }
    case 'point_to':
    case 'set_reminder':
    case 'guide_through':
    case 'act_on_ui':
      return { tool: name, args };
    default:
      return { error: `No tool named "${name}".` };
  }
}

/**
 * Whether a merged call changes something the user owns, which earns it a receipt (NAV-155).
 * Looking, pointing and walking through are not changes; listing notes is not either.
 */
export function changes(name: string, args: Record<string, unknown>): boolean {
  switch (name) {
    case 'notes': return args['action'] === 'save' || args['action'] === 'remove_reminder';
    case 'set_reminder':
    case 'remember':
    case 'act_on_ui':
      return true;
    default:
      return false;
  }
}

const LOOK: ToolSchema = {
  name: 'look',
  description:
    'Use this when the user asks about something on their screen: "cursor" for the thing under ' +
    'their pointer ("this", "here"), "screen" for the whole screen, "window" for the buttons and ' +
    'fields of the window they are in. It returns a picture for "cursor" and "screen", and a list ' +
    'of the window\'s elements with handles for act_on_ui for "window".' + ONLY_WHEN_ASKED,
  parameters: {
    type: 'object',
    properties: {
      where: oneOf(LOOK_WHERE, 'What to look at.'),
    },
    required: ['where'],
  },
};

const NOTES: ToolSchema = {
  name: 'notes',
  description:
    'Use this when the user wants something written down in their own words, wants to see or ' +
    'search what they saved, or wants a repeating reminder stopped. It returns what was saved, ' +
    'the matching notes and reminders with their ids, or what was removed.',
  parameters: {
    type: 'object',
    properties: {
      action: oneOf(NOTES_ACTIONS, 'What to do.'),
      text: { type: 'string', description: 'For "save": the note, in the user\'s own words.' },
      tags: { type: 'string', description: 'For "save": optional comma-separated labels.' },
      query: { type: 'string', description: 'For "search": words to look for.' },
      id: { type: 'string', description: 'For "remove_reminder": the id in square brackets that "list" shows.' },
    },
    required: ['action'],
  },
};

const REMEMBER: ToolSchema = {
  name: 'remember',
  description:
    'Use this when the user tells you something lasting about themselves ("fact"), or says ' +
    'plainly that they liked or disliked how you did something ("preference"). It returns what ' +
    'was kept.',
  parameters: {
    type: 'object',
    properties: {
      kind: oneOf(REMEMBER_KINDS, 'What sort of thing it is.'),
      text: {
        type: 'string',
        description:
          'For "fact": one short third-person sentence, e.g. "They work on an app called Navi." ' +
          'For "preference": what it was about, in a few words.',
      },
      liked: { type: 'boolean', description: 'For "preference": true if they liked it, false if not.' },
    },
    required: ['kind', 'text'],
  },
};

/** New wording for the tools that keep their name; their parameters are the old tool's own. */
const PASS_THROUGH: Record<'point_to' | 'set_reminder' | 'guide_through' | 'act_on_ui', string> = {
  point_to:
    'Use this when the user asks you to show, point out or find one thing on their screen. It ' +
    'returns where on the screen you are now pointing.',
  set_reminder:
    'Use this when the user wants reminding at a time, passing the time exactly as they said it, ' +
    'or `repeat` instead for every day, week or month. It returns the time you set, or tells you ' +
    'to ask them when they meant if it was vague.',
  guide_through:
    'Use this when the user asks you to walk them through something on screen step by step, ' +
    'sending every step in one call. It returns how many steps were shown.',
  act_on_ui:
    'Use this when the user asks you to click, type, focus, press a key or scroll in an app, ' +
    'using a handle from look with "window" where you have one. It returns what was done, or ' +
    'why not; the user is always asked first.',
};

/** Respells every `description` in a parameter tree, so no field points at a tool she was not given. */
function respellDescriptions(node: unknown): void {
  if (node === null || typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  if (typeof obj['description'] === 'string') obj['description'] = respell(obj['description']);
  for (const v of Object.values(obj)) respellDescriptions(v);
}

function passThroughSchema(old: ToolSchema, description: string): ToolSchema {
  const parameters = structuredClone(old.parameters) as ToolSchema['parameters'];
  respellDescriptions(parameters.properties);
  // `op` is a closed choice, so it is an enum rather than a list in a sentence.
  if (old.name === 'act_on_ui') {
    const op = (parameters.properties as Record<string, Record<string, unknown>>)['op'];
    if (op) op['enum'] = [...UI_OPS];
  }
  return { ...old, description, parameters };
}

/**
 * The seven model-facing tools over `underlying`, the existing tools by their old names. A merged
 * tool is offered when at least one tool it reaches is present; an action whose tool is absent
 * says so, as any unknown tool does.
 */
export function mergeTools(underlying: readonly Tool[]): Tool[] {
  const byName = new Map(underlying.map((t) => [t.schema.name, t]));

  const dispatch = async (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
    const r = route(name, args);
    if ('error' in r) return { content: r.error, isError: true };
    const tool = byName.get(r.tool);
    if (!tool) return { content: `${respell(r.tool)} is not available here.`, isError: true };
    const result = await tool.run(r.args);
    return { ...result, content: respell(result.content) };
  };

  const schemaFor = (name: ModelTool): ToolSchema | null => {
    switch (name) {
      case 'look': return LOOK;
      case 'notes': return NOTES;
      case 'remember': return REMEMBER;
      default: {
        const old = byName.get(name);
        return old ? passThroughSchema(old.schema, PASS_THROUGH[name]) : null;
      }
    }
  };

  const merged: Tool[] = [];
  for (const name of MODEL_TOOLS) {
    if (!ROUTES_TO[name].some((t) => byName.has(t))) continue;
    const schema = schemaFor(name);
    if (schema) merged.push({ schema, run: (args) => dispatch(name, args), changes: (args) => changes(name, args) });
  }
  return merged;
}
