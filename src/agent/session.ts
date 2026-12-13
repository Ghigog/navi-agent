/**
 * A conversation turn: assemble the prompt, record it for the inspector, run the loop.
 *
 * The system prompt is static (NAV-147), her memory snapshot included (NAV-171). What is true only
 * now — her mood, the time, the cursor note — is rendered as a fenced block and prepended to the newest user
 * message of the *model-facing* copy of the history. The caller's messages, which are the
 * transcript the user sees, are never touched; the block for each message is kept in a side
 * table (`TurnContexts`) so that later turns resend it byte for byte.
 *
 * This is the only place prompt assembly and the agent loop meet. Prompt text does not appear
 * here — it lives in src/prompt (NAV-85). If you need Navi to be told something new, add it to
 * a layer there, not to this file.
 */

import { APP_TOOLS } from './apps.js';
import { FILE_WRITES } from './files.js';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { anchoringContext, assembleStatic, sections, stripTurnFence, turnContext } from '../prompt/builder.js';
import { record } from '../prompt/inspector.js';
import { Layer, type EmotionSnapshot, type SkillUse } from '../prompt/types.js';
import type { TurnOutcome } from '../shared/emotion.js';
import type { TurnTools } from '../shared/needs.js';
import { NOTES_EMPTY } from './notes.js';
import { RECALL_EMPTY } from './recall.js';
import { offeredTools, run, type AgentEvents, type RunResult } from './loop.js';
import { askWord } from './sentiment.js';
import { readTarget, TARGET_INSTRUCTIONS, targetPrompt, targetRefusal, twin } from '../prompt/target.js';
import type { Provider, StreamRequest } from './client.js';
import type { ToolRegistry } from './tools.js';
import type { Ability } from '../shared/abilities.js';
import type { Settings } from '../shared/settings.js';
import type { MannerNow } from '../shared/manner.js';

/**
 * The per-turn block written for each user message, keyed by the message object itself.
 *
 * Held by whoever owns the transcript (`conversation.ts`) for as long as the transcript lives.
 * Keyed weakly, so a message dropped from history by trimming or a rollback takes its block with
 * it. A block is written once, when its message is the newest, and never re-rendered.
 */
export type TurnContexts = WeakMap<ChatCompletionMessageParam, string>;

export interface TurnOptions {
  provider: Provider;
  registry: ToolRegistry;
  settings: Settings;
  messages: ChatCompletionMessageParam[];
  emotion?: EmotionSnapshot;
  /** How the user speaks to her, for the per-turn block (emotions.md §6). */
  manner?: MannerNow;
  /**
   * Set when this turn is known to carry a cursor-anchored crop before it starts (NAV-99).
   *
   * Usually it is not known: the crop arrives when the model asks for it, part-way through, and
   * the note then rides on the image message instead. This is the seam for a caller that
   * captures up front.
   */
  cursorAnchored?: boolean;
  /**
   * Her memory snapshot (NAV-171), frozen by the caller when the session opened. It goes into the
   * system prompt, so it must be the same string on every turn of the session.
   */
  memory?: string;
  /** What she cannot do right now (NAV-167): the same list a warm-up used. */
  abilities?: readonly Ability[];
  /**
   * The blocks already written for earlier messages in `messages`. Without one only this turn's
   * block reaches the model, which is right for a one-off turn and wrong for a conversation.
   */
  contexts?: TurnContexts;
  /**
   * The skills the previous turn called and how each ended, for the ledger line (NAV-155). Absent
   * on a first turn.
   */
  lastTurn?: readonly SkillUse[];
  /** The goal in hand as one line (NAV-166), for the per-turn block. */
  goal?: string;
  /** This turn's behaviour line (emotions.md §7), chosen by the caller, for the per-turn block. */
  behaviour?: string;
  /**
   * She is to check what she did with them (emotions.md §4.3, "Skills she checks"). A turn that
   * ends on settled actions, which would end with receipts and no words, gets one line from her
   * asking whether that is what they wanted.
   */
  checkAfter?: boolean;
  /** Time apart and how last time ended (`shared/apart.ts`), for the per-turn block. */
  apart?: string;
  /** What is in front of them, glimpsed (`shared/in-front.ts`), for the per-turn block. */
  inFront?: string;
  /** The moment of the turn, for the time line. Defaults to now. */
  now?: Date;
  events?: AgentEvents;
  /** Passed to every model request of the turn (NAV-149). */
  onStats?: StreamRequest['onStats'];
  signal?: AbortSignal;
}

export interface TurnResult extends RunResult {
  /**
   * What the emotion engine should score this turn on. Produced here because this is the only
   * place that sees both what was asked and what happened; consumed by the main process, which
   * owns the persisted state.
   */
  outcome: TurnOutcome;
  /**
   * Which skills failed, with what each said, and which worked: what her needs are kept from
   * (`shared/needs.ts`). Whether she told them is read after the reply, by the caller.
   */
  tools: TurnTools;
}

/**
 * The memory and notes skills, by the names the model calls them and the older ones behind them.
 * A lookup or a save that works is a Wisdom event, not a Power one; one that fails is a failed
 * skill like any other.
 */
const LOOKUP_SKILLS: ReadonlySet<string> = new Set(['recall', 'find_notes', 'list_notes']);
const SAVE_SKILLS: ReadonlySet<string> = new Set(['save_memory', 'save_note', 'remember', 'note_preference']);

/** Position of the user's own last message: the one this turn is answering. */
/** What a message says in words, without pictures. */
function textOf(m: ChatCompletionMessageParam | undefined): string {
  if (m === undefined) return '';
  if (typeof m.content === 'string') return m.content;
  if (!Array.isArray(m.content)) return '';
  return m.content.map((p) => ('text' in p && typeof p.text === 'string' ? p.text : '')).join(' ').trim();
}

function lastUserIndex(messages: readonly ChatCompletionMessageParam[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'user') return i;
  }
  return -1;
}

/** Its text, for the parts of scoring that read the prompt. */
function userText(message: ChatCompletionMessageParam | undefined): string {
  if (message === undefined || message.role !== 'user') return '';
  if (typeof message.content === 'string') return message.content;
  // A multimodal turn: the screen capture is not text and does not count towards word count.
  return message.content.map((part) => (part.type === 'text' ? part.text : '')).join(' ');
}

/** A user message with its block in front and the fence markers removed from what they typed. */
function withContext(message: ChatCompletionMessageParam, block: string | undefined): ChatCompletionMessageParam {
  if (message.role !== 'user') return message;
  const lead = block === undefined || block === '' ? '' : `${block}\n\n`;
  if (typeof message.content === 'string') {
    return { ...message, content: `${lead}${stripTurnFence(message.content)}` };
  }
  const parts = message.content.map((part) =>
    part.type === 'text' ? { ...part, text: stripTurnFence(part.text) } : part,
  );
  if (lead === '') return { ...message, content: parts };
  // Onto the words they wrote, so the message keeps its shape: their text, then any pictures.
  const [first, ...rest] = parts;
  return {
    ...message,
    content: first?.type === 'text'
      ? [{ ...first, text: `${lead}${first.text}` }, ...rest]
      : [{ type: 'text' as const, text: block! }, ...parts],
  };
}

export async function takeTurn(opts: TurnOptions): Promise<TurnResult> {
  const ctx = {
    personality: opts.settings.personality,
    // The same list `run` offers. Only whether it is empty reaches the prompt now; the tools
    // themselves travel as native schemas.
    tools: await offeredTools(opts.provider, opts.registry.schemas(), opts.signal),
    ...(opts.emotion ? { emotion: opts.emotion } : {}),
    ...(opts.manner ? { manner: opts.manner } : {}),
    ...(opts.cursorAnchored ? { cursorAnchored: true } : {}),
    ...(opts.memory ? { memory: opts.memory } : {}),
    ...(opts.abilities ? { abilities: opts.abilities } : {}),
    ...(opts.settings.systemPrompt ? { userInstructions: opts.settings.systemPrompt } : {}),
    ...(opts.lastTurn ? { lastTurn: opts.lastTurn } : {}),
    ...(opts.goal ? { goal: opts.goal } : {}),
    ...(opts.behaviour ? { behaviour: opts.behaviour } : {}),
    ...(opts.apart ? { apart: opts.apart } : {}),
    ...(opts.inFront ? { inFront: opts.inFront } : {}),
    now: opts.now ?? new Date(),
  };

  const system = assembleStatic(ctx);
  const block = turnContext(ctx);

  // Written for the message this turn answers, once. A message that already has one keeps it.
  const contexts: TurnContexts = opts.contexts ?? new WeakMap();
  const newest = opts.messages[lastUserIndex(opts.messages)];
  if (newest !== undefined && block !== '' && !contexts.has(newest)) contexts.set(newest, block);

  // The model-facing copy. New objects throughout: the caller's transcript is left exactly as is.
  const modelMessages = opts.messages.map((m) => withContext(m, contexts.get(m)));

  // Recorded before the request, so a request that hangs or fails still leaves an inspectable
  // prompt behind. The block is shown as its own section, after the system prompt's, because
  // that is where it sits in the request.
  record(
    system,
    [
      ...sections(ctx),
      ...(block === '' ? [] : [{ layer: Layer.Context, title: 'Right now (on the newest message)', body: block }]),
    ],
    block,
  );

  // What the turn visibly did, which is all Wisdom and Power are judged on (emotions.md §4.3).
  let skillsWorked = 0;
  let skillsFailed = 0;
  let lookupsFound = 0;
  let lookupsEmpty = 0;
  let savedToMemory = false;
  const failed: Array<{ tool: string; reason: string }> = [];
  const worked: string[] = [];
  const events: AgentEvents = {
    ...opts.events,
    onToolResult(name, ok, content) {
      if (ok) worked.push(name);
      else failed.push({ tool: name, reason: content });
      if (!ok) skillsFailed++;
      else if (LOOKUP_SKILLS.has(name)) {
        if (content.includes(RECALL_EMPTY) || content.includes(NOTES_EMPTY)) lookupsEmpty++;
        else lookupsFound++;
      } else if (SAVE_SKILLS.has(name)) savedToMemory = true;
      else skillsWorked++;
      opts.events?.onToolResult?.(name, ok, content);
    },
  };

  const result = await run({
    provider: opts.provider,
    systemPrompt: system,
    // Already in the block when the caller knew up front.
    ...(opts.cursorAnchored ? {} : { anchoringNote: anchoringContext() }),
    messages: modelMessages,
    registry: opts.registry,
    events,
    announce: [...APP_TOOLS, ...FILE_WRITES],
    ...(opts.checkAfter === true ? { checkAfter: true } : {}),
    ...(opts.emotion?.levels.power === 'low' ? { powerLow: true } : {}),
    checkTarget: async (seen, picked) => {
      if (twin(seen, picked)) return targetRefusal({ kind: 'two' }, picked);
      const said = textOf(opts.messages[lastUserIndex(opts.messages)]);
      if (said === '') return null;
      const raw = await askWord({ provider: opts.provider, model: opts.provider.model, ...(opts.signal ? { signal: opts.signal } : {}) }, TARGET_INSTRUCTIONS, targetPrompt(said, seen));
      const verdict = readTarget(raw, picked);
      // Courage High: the better match is clicked instead, and she is not stopped to be told.
      if (verdict.kind === 'other' && opts.emotion?.levels.courage === 'high') return { use: verdict.id };
      return targetRefusal(verdict, picked);
    },
    ...(opts.onStats ? { onStats: opts.onStats } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  });

  // Manner, what the turn needed, whether they corrected her and whether she asked come from the
  // reads around the reply, which the caller has and this does not (`sentiment.ts`).
  const outcome: TurnOutcome = {
    corrected: false,
    lookupsFound,
    lookupsEmpty,
    savedToMemory,
    skillsWorked,
    skillsFailed,
    // Hitting the iteration ceiling is a turn that did not finish, not a turn that went well.
    hitCeiling: result.exhausted,
  };

  return { ...result, outcome, tools: { failed, worked } };
}
