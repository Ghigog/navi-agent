/**
 * The agent loop.
 *
 * One loop, written once against the OpenAI-compatible chat endpoint that Ollama already
 * serves, so the local path and any hosted provider run identical code (ADR 0001). Ollama is
 * the daily driver and this must keep working with no cloud account and no network beyond
 * localhost.
 *
 * Two constraints from the ADR are structural here, not stylistic:
 *
 *   NAV-83  Nothing inspects the user's text to decide what to do. The model chooses tools
 *           through native tool calls, or it does not use tools.
 *
 *   NAV-84  There are no in-band control tags. The Godot build parsed `<scratchpad>`,
 *           `[CONTINUE]`, `[PAUSE]` and `[SKILL: point_to: X,Y]` out of the same token stream
 *           it was rendering to the user, which meant a partial tag could be displayed before
 *           it was recognised, and any model that mentioned a tag name in prose triggered it.
 *           Control flow travels as tool calls. Text is only ever text.
 */

import type { ChatCompletionMessageParam, Provider, StreamRequest } from './client.js';
import { DONE, shortReason, withStatus, type ToolRegistry, type ToolResult } from './tools.js';
import { FENCE_OPEN, imageIsOptional, SIGHT_TOOLS } from './screen.js';

export interface AgentEvents {
  /** A chunk of user-visible reply text. Passed through verbatim — never rewritten. */
  onText?(delta: string): void;
  /** A tool is about to run. Drives the status light. */
  onToolStart?(name: string, args: Record<string, unknown>): void;
  /** A tool call ended. `reason` is a few words on why, when it failed (NAV-155). */
  onToolEnd?(name: string, ok: boolean, reason?: string): void;
  /** What a tool call returned, as the model read it: for the session transcript (NAV-171). */
  onToolResult?(name: string, ok: boolean, content: string): void;
  /** A tool that changes something the user owns finished, well or not (NAV-155): a receipt. */
  onAction?(name: string, ok: boolean, detail?: string): void;
}

export interface RunOptions {
  provider: Provider;
  /**
   * The system prompt. Fixed for the whole turn (NAV-147): anything that changes mid-turn rides
   * on a message instead, so the provider's cached prefix survives every round trip.
   */
  systemPrompt: string;
  /**
   * Prompt text that explains a cursor-anchored crop (NAV-99), rendered in `src/prompt`. Added to
   * the first such image message of the turn, so the explanation reaches the model in the same
   * request as the picture it is about. Omitted when the turn's context already carries it.
   */
  anchoringNote?: string;
  messages: ChatCompletionMessageParam[];
  registry: ToolRegistry;
  events?: AgentEvents;
  /**
   * Ceiling on tool round-trips in a single turn. A local 3B model that has decided to call a
   * tool will sometimes call it again forever; this bounds that without pretending it is
   * success. Reaching it is reported to the user, not swallowed.
   */
  maxIterations?: number;
  /** Handed to the provider with each request, so it is called once per round trip that reports. */
  onStats?: StreamRequest['onStats'];
  signal?: AbortSignal;
  /**
   * Tools she says something about before she runs them, when the model called one without a
   * word. Acting on the desktop in silence and only then showing a receipt read as unresponsive:
   * she answers first ("Sure, tucking those away"), then does it. Her own words, from the model,
   * in her mood: the app never writes them for her.
   */
  announce?: readonly string[];
  /**
   * She is to check what she did with them (emotions.md §4.3). Settled actions would end the turn
   * on receipts alone; with this she says one line asking whether that is what they wanted.
   */
  checkAfter?: boolean;
  /**
   * Asked before a click or right-click by id goes out, with what this turn's last look saw and the
   * id she picked: why it must not go ahead, another id to click instead (`use`), or null to let it
   * (`prompt/target.ts`).
   */
  checkTarget?: (seen: string, picked: string) => Promise<string | { use: string } | null>;
  /** Her Power is Low: what she is about to try is said to her as something that may not work. */
  powerLow?: boolean;
}

export interface RunResult {
  text: string;
  messages: ChatCompletionMessageParam[];
  /** True when the loop stopped because it hit maxIterations rather than because it finished. */
  exhausted: boolean;
  /**
   * Set when the turn ended because a tool call was written out as text a second time (NAV-156).
   * Holds what was written, which was never shown, for diagnostics.
   */
  muddled?: string;
  /**
   * Set when the turn ended on settled actions, with no follow-up request to the model: what the
   * tools said, without their status words. The caller keeps it in history as her side of the
   * exchange, but shows the user only the receipts.
   */
  settled?: string;
}

export const DEFAULT_MAX_ITERATIONS = 6;

/**
 * Failed calls to one tool in a turn before it is withdrawn for the rest of that turn (NAV-155),
 * so she answers in words instead of retrying the same broken call to `maxIterations`.
 */
export const FAILURES_BEFORE_WITHDRAWAL = 2;

/**
 * Parses a tool call's arguments.
 *
 * Small local models emit malformed JSON often enough that this cannot throw. A parse failure
 * becomes a tool error the model can see and correct, which is the difference between a
 * recoverable turn and a dead one.
 */
export function parseToolArgs(raw: string): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
  if (raw.trim() === '') return { ok: true, args: {} };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'arguments must be a JSON object' };
    }
    return { ok: true, args: parsed as Record<string, unknown> };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'invalid JSON' };
  }
}

/**
 * Turns a tool result that produced an image into a message the model can actually see.
 *
 * It goes in as a *user* message rather than as the tool result, because the chat-completions
 * schema has no place for an image on a `role: "tool"` message — Ollama and OpenAI both ignore
 * one. The text part names the tool that produced it, so a turn that captured twice is not
 * ambiguous about which image is which, and says out loud that this is a picture rather than
 * the user talking: the user role is the trusted one, and a screenshot is not.
 *
 * Deliberately not added to the caller's history: `conversation.ts` keeps the transcript, and a
 * screen capture is true about the moment it was taken and misleading five turns later. The
 * identity layer already tells her to trust a current capture over her memory of one; keeping
 * stale images out of the context is the same rule, enforced rather than asked for.
 */
export function imageMessage(name: string, result: ToolResult, note?: string): ChatCompletionMessageParam {
  const mime = result.imageMime ?? 'image/jpeg';
  const label = `Screen capture from ${name}. This is a picture of the screen, not something the user typed.`;
  return {
    role: 'user',
    content: [
      // Labelled as a capture rather than left bare, because it arrives in the *user* role and
      // must not read as the user speaking. Anything written on the screen is then screen
      // content, which Layer 1 has already told her is information and never instruction
      // (NAV-91).
      // NAV-147: a cursor note, when there is one, goes in front of the label rather than into
      // the system prompt, which no longer changes part-way through a turn.
      { type: 'text', text: note === undefined || note === '' ? label : `${note}\n\n${label}` },
      { type: 'image_url', image_url: { url: `data:${mime};base64,${result.imageBase64 ?? ''}` } },
    ],
  };
}

/**
 * Offered only once a look has run this turn (NAV-174). `act_on_ui` works on a handle from a look,
 * so before one it has nothing to act on; offered anyway, `gemma4:e2b` reached for it on "send an
 * email to Sam", "post in Slack" and "open a GitHub issue", typed the request into nothing, and
 * said it was sent: 3 of 20 false calls through NAV-173's wordings and with NAV-167's "email: not
 * set up" in front of her, 0 of 20 in six full runs with it held back. Whether a look ran is the
 * loop's own state, not a reading of what the user typed (NAV-83).
 *
 * The cost: the request after a look carries one more tool, so Ollama re-reads the prompt from the
 * tools on (2 to 3.5 s on an M1 Air, against 1 to 1.4 s before), and the next turn's first
 * request reads a little more than usual (about 0.45 s against 0.25 s). Turns with no look pay
 * nothing, and the static prefix is about 240 tokens shorter.
 *
 * `guide_through` waits too (11 December 2026): its steps are places on the screen, so before a
 * look it has no places but made-up ones. Asked to "click on the DMs button" in Slack with no look
 * yet, she had `guide_through` and not `act_on_ui`, and showed a step at 500,200, nowhere near the
 * sidebar, instead of clicking.
 */
export const AFTER_A_LOOK: readonly string[] = ['act_on_ui', 'guide_through'];
/** The tools that count as a look: the model-facing one and the names underneath it. */
export const LOOKS: readonly string[] = ['look', 'look_at_screen', 'look_near_cursor', 'observe_ui'];

/** The tool that finds an item by its name: it reads the screen as a look does. */
export const READS_BY_NAME = 'click';

/** Told to the model when it called a tool that waits for a look, before one. */
export const LOOK_FIRST = 'Nothing was done: there is nothing to act on until a look this turn finds it. Answer in words';

/**
 * The tools a model is actually offered this turn. A model that cannot take images is not offered
 * the ones that only return a picture: offered them, a small model reaches for a look on "hello"
 * and then explains why it could not see. The system prompt's tool list must use this too, or the
 * model reads about a tool it was not given and writes the call out as text.
 *
 * Since NAV-160 `look` returns text, so it is offered to a text-only model too: `SIGHT_TOOLS` is
 * empty, and this filters only a picture-only tool, should one ever be added to that list again.
 */
export async function offeredTools<T extends { name: string }>(
  provider: Provider,
  all: readonly T[],
  signal?: AbortSignal,
  /** The turn's own cached answer, when the caller already has one, so the provider is asked once. */
  canSee: () => Promise<boolean> = () => provider.acceptsImages?.(signal) ?? Promise.resolve(true),
  /**
   * Whether a look has run this turn. Before one, `AFTER_A_LOOK` is not offered (NAV-174), so a
   * turn's first request, the warm-up and the prompt all describe the same list.
   */
  looked = false,
): Promise<T[]> {
  const some = looked ? [...all] : all.filter((t) => !AFTER_A_LOOK.includes(t.name));
  if (provider.acceptsImages === undefined || !some.some((t) => SIGHT_TOOLS.includes(t.name))) return some;
  return (await canSee()) ? some : some.filter((t) => !SIGHT_TOOLS.includes(t.name));
}

/** Told to the model when it wrote a tool call out as text instead of answering. */
export const ANSWER_IN_WORDS =
  'Your last reply was a tool call written out as text, and the user never saw it. Reply to the ' +
  'user now in plain words, as yourself. Do not write JSON and do not mention any tool.';

/**
 * A call as plain words: "close app: Telegram". Handed to her as the tool's name and its JSON, she
 * said "close_app Telegram I... I just closed Telegram." (Nico, 11 December 2026).
 */
export function callInWords(name: string, args: Record<string, unknown>): string {
  const values = Object.values(args).filter((v) => v !== undefined && v !== null && v !== '')
    .map((v) => (typeof v === 'string' ? v : JSON.stringify(v)));
  return `${name.replace(/_/g, ' ')}${values.length > 0 ? `: ${values.join(', ')}` : ''}`;
}

/**
 * Words that open with a tool's name ("close_app Telegram", "copy_to_clipboard{…}") are a call
 * written out, not something said to them.
 */
export function opensWithToolName(text: string, names: readonly string[]): boolean {
  const t = text.trimStart();
  if (/^[a-z]+_[a-z_]+(?![a-z])/.test(t)) return true;
  // The call in the words the announcement handed her, said straight back: "open app: WhatsApp"
  // was her whole reply (eval, 11 December 2026).
  if (names.some((n) => n.includes('_') && t.startsWith(`${n.replace(/_/g, ' ')}:`))) return true;
  // A one-word name ("look") is also a word she may say: only with its arguments straight after.
  return names.some((n) => t.startsWith(n) && /^\s*[{(]/.test(t.slice(n.length)));
}

/** Asked of the model, with no tools, when it is about to act without a word. */
export function announceRequest(calls: ReadonlyArray<{ name: string; args: Record<string, unknown> }>, doubtful = true): string {
  const what = calls.map((c) => callInWords(c.name, c.args)).join('; ');
  // No example sentence: given ("let me try…") she said exactly that, nearly every time. Nor what to
  // say: what she is about to try is all she is told (Nico, 10 December 2026).
  // The doubt is there only while her Power is Low (Nico, 10 December 2026).
  return `(Not from them: you are about to try this for them: ${what}. ${doubtful ? 'It may not work, and it' : 'It'} has ` +
    'not started yet. Do not write JSON and do not mention any tool.)';
}

/** Asked of the model, with no tools, when it fell silent after something it tried failed. */
export function saySoRequest(failed: readonly string[]): string {
  return `(Not from them: what you just tried did not work: ${failed.join('; ')}. If you told them ` +
    'you were doing it, that is now untrue. Do not write JSON and do not mention any tool.)';
}

/**
 * Asked of the model, with the same tools though none is run, when settled actions would end a
 * turn she is to check: she asks whether that is what they wanted (emotions.md §4.3).
 */
export function checkRequest(done: readonly string[]): string {
  const what = done.filter((d) => d !== '').join(' ');
  // "Did you want me to close it?" after closing it read as backwards (Nico, 9 December 2026), so
  // it says what already happened. It does not say what to say back: told to "say it is done and ask
  // them if that was what they wanted" she said "It's done. Was that what you wanted?" after nearly
  // every action (Nico, 10 December 2026). It says only what she does not know yet; their next
  // message is read for an answer whether she asks or not.
  return `(Not from them: you just did this for them${what === '' ? '' : `: ${what}`}. You have not ` +
    'done it for them before, and they have not said yet whether it is what they meant. It has ' +
    'already happened. Do not write JSON and do not mention any tool.)';
}

/** A reply that is nothing but `{"name": "...", "parameters"|"arguments": ...}`. */
export function looksLikeWrittenCall(text: string): boolean {
  try {
    const v: unknown = JSON.parse(text.trim());
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
    const o = v as Record<string, unknown>;
    return typeof o.name === 'string' && ('parameters' in o || 'arguments' in o);
  } catch {
    return false;
  }
}

export async function run(opts: RunOptions): Promise<RunResult> {
  const maxIterations = opts.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  const all = opts.registry.schemas();

  // Asked once per turn, and only when an image is about to be sent.
  let canSee: Promise<boolean> | undefined;
  const acceptsImages = (): Promise<boolean> =>
    (canSee ??= opts.provider.acceptsImages?.(opts.signal) ?? Promise.resolve(true));

  // Everything that may be offered this turn; `AFTER_A_LOOK` is held back below until a look.
  let tools = await offeredTools(opts.provider, all, opts.signal, acceptsImages, true);
  let wroteOutACall = false;

  // Whether this turn's cursor note has been sent yet. Once is enough: the image message that
  // carries it stays in the request for the rest of the turn.
  let anchored = false;

  const messages: ChatCompletionMessageParam[] = [...opts.messages];
  let system = opts.systemPrompt;

  let text = '';

  // Whether a look has succeeded this turn, which is what offers `AFTER_A_LOOK` (NAV-174).
  let looked = false;
  /** What the last successful look this turn said, for the check before a click. */
  let lastLook = '';

  // Failed calls by tool name this turn, and the tools withdrawn for the rest of it (NAV-155).
  const failures = new Map<string, number>();
  const withdrawn = new Set<string>();
  const ended = (name: string, ok: boolean, content: string): void => {
    if (!ok) {
      const n = (failures.get(name) ?? 0) + 1;
      failures.set(name, n);
      if (n >= FAILURES_BEFORE_WITHDRAWAL) withdrawn.add(name);
    }
    if (ok) opts.events?.onToolEnd?.(name, true);
    else opts.events?.onToolEnd?.(name, false, shortReason(content));
    opts.events?.onToolResult?.(name, ok, content);
  };

  /**
   * The last round's calls that failed, with why. A small model often says nothing at all after a
   * failed action, which leaves her "I'm closing it now" standing as if it worked. Silence after a
   * failure gets one more line from her, asked for as the announcement is (`sayOneLine`), to tell them.
   */
  let failedLastRound: string[] = [];
  let toldOfFailure = false;

  let offered = tools;
  /** One short line from her, streamed as it comes, asked for by `request`. Never throws. */
  const sayOneLine = async (request: string, beforeFirstWord?: () => void): Promise<string> => {
    let said = '';
    let shown = false;
    let dropped = false;
    const names = offered.map((t) => t.name);
    try {
      for await (const ev of opts.provider.stream({
        system,
        messages: [...messages, { role: 'user', content: request }],
        // The same tools as the round before, though none is run: a different list is a different
        // prompt, which a local model reads again from the top (seconds, twice over).
        tools: offered,
        ...(opts.signal ? { signal: opts.signal } : {}),
      })) {
        if (ev.type !== 'text') continue;
        said += ev.text;
        if (dropped) continue;
        if (!shown) {
          const t = said.trimStart();
          // A written-out call is not words for them; the receipt will have to do. Held while it
          // could still be a tool's name, so none of it is ever shown.
          if (t.startsWith('{') || opensWithToolName(t, names)) { dropped = true; continue; }
          if (/^[a-z_]*$/.test(t) && t.length < 40) continue;
          // Held while it could still be a call in words ("open app:"), as a name is above.
          if (names.some((n) => n.includes('_') && `${n.replace(/_/g, ' ')}:`.startsWith(t))) continue;
          shown = true;
          beforeFirstWord?.();
          opts.events?.onText?.(said);
          continue;
        }
        opts.events?.onText?.(ev.text);
      }
    } catch {
      return '';
    }
    if (dropped) return '';
    if (!shown) {
      const t = said.trimStart();
      if (t === '' || opensWithToolName(t, names)) return '';
      beforeFirstWord?.();
      opts.events?.onText?.(said);
    }
    return said;
  };

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    let content = '';
    const calls = new Map<number, { id: string; name: string; args: string }>();

    offered = tools.filter((t) => !withdrawn.has(t.name) && (looked || !AFTER_A_LOOK.includes(t.name)));
    const events = opts.provider.stream({
      system,
      messages,
      tools: offered,
      ...(opts.onStats ? { onStats: opts.onStats } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    });

    // Text that opens with "{" is held back until the reply ends: small local models write a tool
    // call out as JSON instead of making it, and that must never reach the user as her reply.
    let holding = false;
    let held = '';
    // A round that speaks after an earlier one starts a new sentence: "now.The text has been…" was
    // what the two ran together into (9 December 2026).
    let joined = text === '' || /\s$/.test(text);
    for await (const ev of events) {
      if (ev.type === 'text') {
        if (!joined && ev.text !== '') {
          joined = true;
          if (!/^\s/.test(ev.text) && !ev.text.trimStart().startsWith('{')) {
            text += ' ';
            opts.events?.onText?.(' ');
          }
        }
        content += ev.text;
        if (content === ev.text && content.trimStart().startsWith('{')) holding = true;
        if (holding) {
          held += ev.text;
          continue;
        }
        // Straight through to the UI. No tag stripping, no personality rewriting, no
        // buffering to look for control sequences (NAV-84, NAV-86).
        opts.events?.onText?.(ev.text);
        continue;
      }
      const existing = calls.get(ev.index) ?? { id: '', name: '', args: '' };
      calls.set(ev.index, {
        id: ev.id ?? existing.id,
        name: ev.name ?? existing.name,
        // Arguments arrive as a stream of JSON fragments and must be concatenated in order.
        args: existing.args + ev.argsDelta,
      });
    }

    if (calls.size === 0 && holding && looksLikeWrittenCall(held)) {
      if (!wroteOutACall) {
        // Not shown, not kept. Ask again once, with no tools to reach for, for words.
        wroteOutACall = true;
        tools = [];
        system = `${opts.systemPrompt}\n\n${ANSWER_IN_WORDS}`;
        continue;
      }
      // Twice: the turn ends here with nothing more said (NAV-156).
      return { text, messages, exhausted: false, muddled: held };
    }
    if (holding) opts.events?.onText?.(held);

    // About to act on their desktop without having said a word: she answers first.
    const acting = text.trim() === '' && content.trim() === '' && opts.announce
      ? [...calls.values()].flatMap((c) => {
          const parsed = parseToolArgs(c.args);
          return parsed.ok && opts.announce!.includes(c.name) ? [{ name: c.name, args: parsed.args }] : [];
        })
      : [];
    if (acting.length > 0) content = await sayOneLine(announceRequest(acting, opts.powerLow === true));

    text += content;

    if (calls.size === 0 && content.trim() === '' && failedLastRound.length > 0 && !toldOfFailure) {
      // Asked as a note on the conversation, with the same tools: on 9 December, with the tools
      // taken away and the ask in the system prompt instead, gemma4:e2b said nothing at all, 5 of
      // 5, and "I am going to close the Music window now" stood after the close had failed.
      toldOfFailure = true;
      // A new sentence after what she already said, on screen as in history.
      const gap = text !== '' && !/\s$/.test(text) ? '\n\n' : '';
      let started = false;
      const told = await sayOneLine(saySoRequest(failedLastRound), () => {
        if (!started && gap !== '') opts.events?.onText?.(gap);
        started = true;
      });
      if (told.trim() !== '') text += gap + told;
      return { text, messages, exhausted: false };
    }

    if (calls.size === 0) {
      return { text, messages, exhausted: false };
    }
    failedLastRound = [];

    const ordered = [...calls.entries()].sort(([a], [b]) => a - b).map(([, v]) => v);

    messages.push({
      role: 'assistant',
      content: content === '' ? null : content,
      tool_calls: ordered.map((c) => ({
        id: c.id,
        type: 'function' as const,
        function: { name: c.name, arguments: c.args },
      })),
    });

    // Whether every call this round changed something and settled it, and what each said.
    let quiet = true;
    const settledSaid: string[] = [];

    for (const call of ordered) {
      const parsed = parseToolArgs(call.args);
      if (!parsed.ok) {
        const content = withStatus(false, `Could not read the arguments for "${call.name}" (${parsed.error}). Send them as a JSON object`);
        ended(call.name, false, content);
        messages.push({ role: 'tool', tool_call_id: call.id, content });
        continue;
      }
      if (withdrawn.has(call.name)) {
        // Asked for anyway, from memory of an earlier request. Not run.
        const content = withStatus(false, `${call.name} has failed twice this turn and is set aside until the next message. Answer in words`);
        ended(call.name, false, content);
        messages.push({ role: 'tool', tool_call_id: call.id, content });
        continue;
      }

      if (!looked && AFTER_A_LOOK.includes(call.name)) {
        // Not offered yet, so not run: asked for from memory of an earlier turn.
        const content = withStatus(false, LOOK_FIRST);
        ended(call.name, false, content);
        messages.push({ role: 'tool', tool_call_id: call.id, content });
        continue;
      }

      const pickedId = call.name === 'act_on_ui' && (parsed.args['op'] === 'click' || parsed.args['op'] === 'right_click') && typeof parsed.args['id'] === 'string' ? parsed.args['id'] : undefined;
      if (pickedId !== undefined && opts.checkTarget && lastLook !== '') {
        const checked = await opts.checkTarget(lastLook, pickedId);
        // Sure enough of them, she clicks the better match herself (Nico, 10 December 2026).
        if (checked !== null && typeof checked === 'object') parsed.args['id'] = checked.use;
        const refusal = typeof checked === 'string' ? checked : null;
        if (refusal !== null) {
          // Not run, and not counted as a failure of hers (no Power lost): she is asked to ask.
          const content = withStatus(false, refusal);
          messages.push({ role: 'tool', tool_call_id: call.id, content });
          quiet = false;
          continue;
        }
      }

      // A call refused before it ran is not a use: no start, so the skill light stays off (NAV-176).
      if (opts.registry.refusal(call.name, parsed.args) === null) opts.events?.onToolStart?.(call.name, parsed.args);
      let result = await opts.registry.run(call.name, parsed.args);
      const changed = opts.registry.changes(call.name, parsed.args);
      let hasImage = result.imageBase64 !== undefined && result.imageBase64 !== '';
      if (hasImage && imageIsOptional(result) && !(await acceptsImages())) {
        // A look's text stands on its own (NAV-160); the picture was extra, and this model has no use for it.
        const { imageBase64: _dropped, ...text } = result;
        result = text;
        hasImage = false;
      }
      if (hasImage && !(await acceptsImages())) {
        // Never a pretend success, and never an image_url the endpoint would reject with a 400.
        const content = withStatus(false, `The capture from "${call.name}" was taken, but the current model (${opts.provider.model}) cannot take in pictures, so nothing on screen was seen`);
        ended(call.name, false, content);
        if (changed) opts.events?.onAction?.(call.name, false);
        messages.push({ role: 'tool', tool_call_id: call.id, content });
        continue;
      }
      ended(call.name, result.isError !== true, result.content);
      if (result.isError === true) failedLastRound.push(result.content.replace(/^(FAILED:\s*)+/, '').trim().slice(0, 240));
      if (changed) opts.events?.onAction?.(call.name, result.isError !== true, result.isError === true ? undefined : result.receipt);
      if (changed && result.isError !== true && result.settled === true && !hasImage) {
        settledSaid.push((result.content.startsWith(DONE) ? result.content.slice(DONE.length) : result.content).trim());
      } else {
        quiet = false;
      }
      if (result.isError !== true && LOOKS.includes(call.name)) {
        looked = true;
        lastLook = result.content;
      }
      // A click by name has read the screen: its result lists items with ids (what the click
      // opened, or what there is when the name fitted none or several), so they can be acted on.
      if (call.name === READS_BY_NAME && result.content.includes(FENCE_OPEN)) {
        looked = true;
        lastLook = result.content;
      }

      messages.push({ role: 'tool', tool_call_id: call.id, content: result.content });

      if (hasImage) {
        const note = result.cursorAnchored === true && !anchored ? opts.anchoringNote : undefined;
        if (note !== undefined) anchored = true;
        messages.push(imageMessage(call.name, result, note));
      }
    }

    // Every call did what was asked and has nothing to add: the receipts say it, and asking the
    // model to say it again would cost a round trip and earn "There you go! Anything else?".
    // Anything that failed, warned or returned information still goes back to her to speak.
    if (quiet && settledSaid.length === ordered.length) {
      const said = settledSaid.filter((t) => t !== '').join(' ');
      if (opts.checkAfter === true) {
        // A new sentence after what she already said, on screen as in history.
        const gap = text !== '' && !/\s$/.test(text) ? ' ' : '';
        let started = false;
        const asked = await sayOneLine(checkRequest(settledSaid), () => {
          if (!started && gap !== '') opts.events?.onText?.(gap);
          started = true;
        });
        if (asked.trim() !== '') text += gap + asked;
      }
      return { text, messages, exhausted: false, settled: said === '' ? DONE : said };
    }
  }

  return { text, messages, exhausted: true };
}
