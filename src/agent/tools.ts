/**
 * The tool registry.
 *
 * Tools are declared once, here, and reach the model as native tool-call schemas. Nothing
 * decides which tool to use by matching substrings against the user's prompt.
 *
 * NAV-83 is why that sentence is emphatic. The Godot build had ~150 hardcoded trigger
 * substrings in `PROMPT_SKILL_RULES` that picked a skill *before the model was consulted*.
 * Native tool calling was added later and the two routers competed, with the substring one
 * always winning: "here" forced a screenshot, and so did "find", "move", "chat" and "app".
 * Do not reintroduce it in any form, including as a "fast path" or a "hint".
 */

import type { ToolSchema } from '../prompt/types.js';

export interface ToolResult {
  /** Text handed back to the model as the tool result. */
  content: string;
  /** Present when the tool produced an image, e.g. a screen capture. */
  imageBase64?: string;
  /** MIME type of `imageBase64`. Defaults to image/jpeg, which is what the captures are. */
  imageMime?: string;
  /**
   * True when the image is the cursor-anchored crop (NAV-99).
   *
   * It reaches the prompt rather than staying here: the agent loop turns it into the
   * `cursorAnchored` flag, and Layer 3 then explains to the model what the crop is centred on.
   * Without that the model reads "this" as "near the fairy", which is the bug NAV-99 exists to
   * have fixed.
   */
  cursorAnchored?: boolean;
  isError?: boolean;
  /**
   * Set by an action that did exactly what was asked, with nothing the user needs to hear about
   * it: no caveat, no surprise, no information they asked for. When every call in a round is a
   * settled change, the loop ends the turn there instead of asking the model to talk about it,
   * and the receipt is the whole reply. Anything with something to say leaves this unset.
   */
  settled?: boolean;
  /** A few words to show on the action's receipt, e.g. when a reminder was set for. */
  receipt?: string;
}

export interface Tool {
  schema: ToolSchema;
  run(args: Record<string, unknown>): Promise<ToolResult>;
  /**
   * Whether a call with these arguments changes something the user owns (a note, a reminder,
   * her memory, their apps), which is what earns a receipt (NAV-155). Absent means it does not.
   */
  changes?(args: Record<string, unknown>): boolean;
  /**
   * Her arguments as the tool reads them, before they are checked: a value it no longer offers
   * but still understands (look's old "menu bar") is put the way it is offered now.
   */
  prepare?(args: Record<string, unknown>): Record<string, unknown>;
}

/** The first word of every result the model sees on success (NAV-155). */
export const DONE = 'DONE.';

/**
 * The one shape a tool result reaches the model in (NAV-155): `DONE.` or `FAILED: <reason>.`,
 * then whatever the handler said. Applied by the registry, never by a handler, so no handler can
 * forget it and the model reads the truth about a call the same way every time.
 */
export function statusLine(ok: boolean, reason = ''): string {
  if (ok) return DONE;
  const plain = reason.trim().replace(/[.\s]+$/, '');
  return `FAILED: ${plain === '' ? 'it did not work' : plain}.`;
}

/** `content` with its status line in front. A failure's content is its reason. */
export function withStatus(ok: boolean, content: string): string {
  if (ok) return content.trim() === '' ? DONE : `${DONE}\n${content}`;
  return statusLine(false, content);
}

/** A short form of a failure's reason, for the ledger: its first sentence, at most `words` words. */
export function shortReason(content: string, words = 5): string {
  const first = (content.replace(/^FAILED:\s*/, '').split(/(?<=[.:;!?])\s|\n/)[0] ?? '').replace(/[.:;!?\s]+$/, '');
  const list = first.split(/\s+/).filter((w) => w !== '');
  return list.length <= words ? list.join(' ') : `${list.slice(0, words).join(' ')}…`;
}

type JsonType = 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object' | 'null';

function isType(value: unknown, type: string): boolean {
  switch (type as JsonType) {
    case 'string': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return typeof value === 'number' && Number.isInteger(value);
    case 'boolean': return typeof value === 'boolean';
    case 'array': return Array.isArray(value);
    case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'null': return value === null;
    // A type this checker does not know is not grounds to refuse the call.
    default: return true;
  }
}

const A: Record<string, string> = { string: 'text', number: 'a number', integer: 'a whole number', boolean: 'true or false', array: 'a list', object: 'an object', null: 'null' };

/**
 * Checks a call's arguments against its schema: required keys, each key's type, and enums. Only
 * the top level, which is all the built-in tools have; anything deeper is the handler's to judge.
 * Returns the reason, naming the field, or null when the arguments fit.
 */
export function checkArgs(schema: ToolSchema, args: Record<string, unknown>): string | null {
  const props = (schema.parameters.properties ?? {}) as Record<string, { type?: unknown; enum?: unknown }>;
  for (const key of schema.parameters.required ?? []) {
    if (args[key] === undefined || args[key] === null) return `the "${key}" field is missing`;
  }
  for (const [key, value] of Object.entries(args)) {
    const prop = props[key];
    if (prop === undefined || value === undefined) continue;
    const types = Array.isArray(prop.type) ? (prop.type as string[]) : typeof prop.type === 'string' ? [prop.type] : [];
    if (types.length > 0 && !types.some((t) => isType(value, t))) {
      return `the "${key}" field must be ${types.map((t) => A[t] ?? t).join(' or ')}`;
    }
    if (Array.isArray(prop.enum) && !prop.enum.includes(value)) {
      return `the "${key}" field must be one of ${prop.enum.map((v) => JSON.stringify(v)).join(', ')}`;
    }
  }
  return null;
}

export class ToolRegistry {
  private readonly tools = new Map<string, Tool>();

  register(tool: Tool): void {
    this.tools.set(tool.schema.name, tool);
  }

  /** The tool registered under this name, if any. */
  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  /** Removes a tool, e.g. when the MCP server that provided it disconnects. Unknown names are ignored. */
  unregister(name: string): void {
    this.tools.delete(name);
  }

  /** The same tools less some, e.g. a source closed for the rest of a session. */
  without(names: readonly string[]): ToolRegistry {
    const less = new ToolRegistry();
    for (const [name, tool] of this.tools) if (!names.includes(name)) less.register(tool);
    return less;
  }

  schemas(): ToolSchema[] {
    return [...this.tools.values()].map((t) => t.schema);
  }

  /** Why a call would be refused before it ran (unknown tool, arguments that do not fit), or null (NAV-176). */
  refusal(name: string, args: Record<string, unknown>): string | null {
    const tool = this.tools.get(name);
    return tool === undefined ? `No tool named "${name}" exists` : checkArgs(tool.schema, tool.prepare?.(args) ?? args);
  }

  /** Whether this call changes something the user owns, and so earns a receipt (NAV-155). */
  changes(name: string, args: Record<string, unknown>): boolean {
    return this.tools.get(name)?.changes?.(args) === true;
  }

  /**
   * Runs a tool the model asked for, and says how it ended in the result's first words: `DONE.`
   * or `FAILED: <reason>.` (NAV-155). This is the model-facing registry, so the status describes
   * the call the model made, whatever ran underneath it.
   *
   * Arguments are checked against the tool's schema first; a call that does not fit fails naming
   * the field, and the handler is never called. An unknown name is reported back the same way
   * rather than thrown: models do occasionally hallucinate a tool name, and the useful response
   * is to tell it so and let it correct itself, not to abort the turn.
   */
  async run(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const raw = await this.runBare(name, args);
    return { ...raw, content: withStatus(raw.isError !== true, raw.content) };
  }

  /**
   * A made-up tool name, answered with what exists. The tools whose names share a part with hers
   * come with what they do, so she can choose among them herself: on 10 Dec 2026 gemma4:e2b asked
   * for `close_app` twice, was handed a bare list of 21 names, and said it did not know why it failed.
   * This reads her own call, never what the user said.
   */
  private unknown(name: string): string {
    const parts = new Set(name.toLowerCase().split(/[^a-z0-9]+/).filter((p) => p.length > 2));
    const near = [...this.tools.values()].filter((t) => t.schema.name.toLowerCase().split(/[^a-z0-9]+/).some((p) => parts.has(p)));
    const all = `All tools: ${[...this.tools.keys()].join(', ')}.`;
    if (near.length === 0) return `No tool named "${name}" exists. ${all}`;
    const described = near.map((t) => `${t.schema.name}: ${(t.schema.description ?? '').split(/(?<=\.)\s/)[0]}`).join(' ');
    return `No tool named "${name}" exists. Tools with a name like it: ${described} ${all}`;
  }

  private async runBare(name: string, given: Record<string, unknown>): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) return { content: this.unknown(name), isError: true };
    const args = tool.prepare?.(given) ?? given;
    const wrong = checkArgs(tool.schema, args);
    if (wrong !== null) return { content: wrong, isError: true };
    try {
      return await tool.run(args);
    } catch (err) {
      return { content: `${name} broke: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
  }
}
