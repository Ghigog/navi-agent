/**
 * The conversation: what finally calls `takeTurn`.
 *
 * Everything under `src/agent` has been a library with no caller. This is the caller. It owns
 * the message history, runs the two emotion passes around a turn, and reports what is
 * happening as a stream of `ChatEvent`s that the main process forwards to the chat window.
 *
 * It imports nothing from Electron. Every side it touches — settings, the provider, the
 * emotion store, where events go — arrives as a dependency, which is what lets the whole
 * exchange be tested offline against a fake client. `main/index.ts` supplies the real ones.
 *
 * The two passes are emotions.md's, not an implementation detail:
 *
 *   Pre-reply (§4.4). Classify how the message was written and apply it to the dimensions, so
 *   the reply is generated in the mood the message put her in — not the one after it. The Love
 *   Meter does not move here; the relationship changes once per exchange.
 *
 *   Post-turn (§4.1-4.3). Score the turn on what it actually did, and move the Love Meter.
 *   Sentiment reaches it as the Love adjustment only, since the dimensions already felt it.
 */

import { triforceLevels, type TriforceLevels } from '../shared/triforce.js';
import type { Ability } from '../shared/abilities.js';
import { abilityLines } from '../prompt/abilities.js';
import type { Checklist } from '../shared/goals.js';
import type { SendImage } from '../shared/protocol.js';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { takeTurn, type TurnContexts } from '../agent/session.js';
import { DEFAULT_MAX_ITERATIONS } from '../agent/loop.js';
import { afterReply, appraise, askPicture, askWord, NO_READING, readOutcome, wasAnnounced, type Appraisal } from '../agent/sentiment.js';

/** How long a read nobody is waiting on may take: a local model may be busy with her last reply. */
export const WORD_TIMEOUT_MS = 6000;
/** How long the tone read gets when it is asked again after the reply (the first try has `TIMEOUT_MS`). */
export const LATE_READ_TIMEOUT_MS = 8000;
import { cleanReason, needWords, unspoken, type Need, type TurnTools } from '../shared/needs.js';
import { behaviourLine, CHAT_LINE, needLine, wantsSearch } from '../prompt/behaviour.js';
import { stripTurnFence } from '../prompt/builder.js';
import { nudgeSession, nudgeTurn, summariseSession } from '../agent/summary.js';
import { MAX_SESSION_LINES, type MemoryWrite } from '../shared/memory.js';
import { describeTurn, wordsIn, type TurnShape } from '../shared/approval.js';
import { cutPoint, overContext } from '../shared/history.js';
import type { Provider } from '../agent/client.js';
import { providerById } from '../shared/providers.js';
import { classify as classifyFailure, stateEvent, type FailureKind, type StateEvent } from '../shared/failures.js';
import type { ToolRegistry } from '../agent/tools.js';
import type { SkillUse } from '../prompt/types.js';
import type { Settings } from '../shared/settings.js';
import { dropEcho, stripEmoji, unquoteWhole } from '../shared/text.js';
import { mannerNow, type MannerRecord } from '../shared/manner.js';
import { apartBody, spanWords } from '../shared/apart.js';
import { saidAloneLine, SILENCE } from '../prompt/thought.js';
import { callWords, trickLine, trickText, type Call } from '../shared/tricks.js';
import { DID_LEAD } from '../prompt/sentiment.js';
import { REPORTS_AT, saidNotDone, type Feeling } from '../shared/gut.js';
import {
  containsHedging,
  intensityOf,
  tintFor,
  type EmotionState,
  type Evaluation,
  type Rgb,
  type TurnOutcome,
} from '../shared/emotion.js';

/** How much of what a look read goes into the transcript. Enough to find it by, not the whole screen. */
const LOOK_CHARS = 300;

/** A tool call as one transcript line: its name and how it ended, and what a look read (NAV-160). */
export function toolLine(name: string, ok: boolean, content: string): string {
  if (!ok) return `(${name}: ${content.replace(/^FAILED:\s*/, 'failed: ').replace(/\s+/g, ' ').trim()})`;
  const read = name === 'look' ? content.replace(/^DONE\.\s*/, '').replace(/\s+/g, ' ').trim().slice(0, LOOK_CHARS) : '';
  return read === '' ? `(${name}: done)` : `(${name}: done) ${read}`;
}

export type ChatEvent =
  | { type: 'provider'; model: string; remote: boolean }
  /** `own`: a turn she started herself (`think`), answering nobody, so no window is up for it yet. */
  | { type: 'start'; own?: true }
  | { type: 'delta'; text: string }
  | { type: 'tool'; name: string; state: 'start' | 'ok' | 'fail' }
  /**
   * A receipt (NAV-155): a skill that changes something the user owns (notes, reminders, memory,
   * `act_on_ui`) finished, and whether it worked. Named as the model called it. Not sent for
   * looking, pointing or listing. A claim of hers with no receipt beside it is visibly unbacked.
   */
  | { type: 'action'; tool: string; ok: boolean; detail?: string }
  | { type: 'done'; text: string; cancelled: boolean }
  /**
   * Only ever with an empty message from core, to a surface too old to know `state` (NAV-156).
   * The desktop's own main process still sends its microphone and helper problems this way.
   */
  | { type: 'error'; message: string }
  /** She could not think, or ended a turn with nothing to say (NAV-156). Carries no text. */
  | StateEvent
  /**
   * `intensity` is 0 to 3 (emotions.md §3.2). `reaction` is set on the one event sent before she
   * replies to a kind or mean message (§6): the surfaces answer it with an emoji and a brief glow
   * or dim. A surface too old to know either field ignores it.
   */
  | { type: 'emotion'; emotion: string; relationship: string; tint: Rgb; intensity?: number; reaction?: 'kind' | 'mean'; triforce?: TriforceLevels }
  /**
   * The talk key went down or up (NAV-104). Emitted by the main process rather than by a turn:
   * listening happens before there is a turn to belong to. It lives in this union because this
   * is the chat window's protocol, and the chat window is where it is shown.
   */
  | { type: 'listening'; on: boolean }
  /**
   * A reminder came due (NAV-100). Emitted by the main process, from a timer, with no turn
   * anywhere near it — which is the point: a reminder that only fired while you were already
   * talking to her would not be worth setting.
   */
  | { type: 'reminder'; text: string }
  /**
   * Navi wants to do something that changes the user's machine, and needs a yes (NAV-91).
   *
   * Emitted by the gate rather than by a turn, and answered by id, because the card can outlive
   * the turn that raised it and two of them can be up at once.
   */
  | {
      type: 'confirm';
      id: number;
      action: string;
      app: string;
      detail: string;
      reason: string;
      /** An MCP action (EPIC-6): the server, the tool, and the exact arguments that will go out. */
      server?: string;
      tool?: string;
      args?: Record<string, unknown>;
    }
  /**
   * She is not sure which of several things they meant, and asks (Nico, 16 Dec 2026): one button
   * per option and one for none of them. Answered by id, like a confirmation.
   */
  | { type: 'choose'; id: number; question: string; options: string[]; none?: string }
  /**
   * A step-by-step walk-through (NAV-106) has reached a step. Emitted by `main/guidance.ts`
   * rather than by a turn, because the tool call awaits the whole run — the chat window has to
   * hear about each step as it happens, not only when `guide_through` finally returns.
   */
  | { type: 'guide'; index: number; total: number; text: string }
  /** The walk-through ended: finished, aborted, or the sequence ran out. */
  | { type: 'guideEnd' }
  /**
   * The goal in hand as a checklist (NAV-166), or null when there is none. Interface chrome, drawn
   * from the goals store alone, never from her words. Sent whenever it changes and on `describeState`.
   */
  | { type: 'goal'; checklist: Checklist | null };

/** The slice of `main/emotion-store.ts` this needs. Narrowed so tests can stand it up in place. */
export interface EmotionStore {
  load(): EmotionState;
  record(outcome: TurnOutcome, tools?: TurnTools): Evaluation;
  /** What she has failed at and not had met (`shared/needs.ts`). Absent, she keeps none. */
  needs?(): readonly Need[];
  /** The remembered manner (emotions.md §6). Absent, she remembers none. */
  manner?(): MannerRecord;
  /**
   * When they last spoke to her, in clock milliseconds: the last scored exchange. Null when
   * nobody ever has. Absent, she is told nothing about time apart.
   */
  spokeAt?(): number | null;
  /**
   * How long she has been alone, and whether that is longer than she is used to from them
   * (`shared/longing.ts`). Null when nobody ever has spoken to her. Absent, no gap is ever long.
   */
  absence?(): { gapMs: number; long: boolean } | null;
  /** Hurts not yet put right (`shared/hurt.ts`). Absent, none. */
  hurt?(): number;
}

/**
 * The slice of the memory store a conversation needs (NAV-93, NAV-171).
 *
 * Nothing is retrieved per message any more. What she knows of them is a snapshot read once when
 * a session opens and held, byte for byte, until it ends, which is what lets the provider keep the
 * prompt cached; the past is searched by her own `recall` tool when she decides to look.
 */
export interface MemoryStore {
  /** Her facts and preferences as they stand, rendered for the system prompt. Read once a session. */
  snapshot(): string;
  /** Stores a session summary as an episode. Called when a conversation ends. */
  episode(text: string): void;
  /** The newest session summary, for "last time" on the first message after a gap. Absent or '', none. */
  lastEpisode?(): string;
  /** Records something the user approved or pushed back on (NAV-101). */
  prefer(text: string, liked: boolean): void;
  /** Keeps a finished session's transcript, where `recall` can find it (NAV-171). */
  session?(lines: readonly string[]): void;
  /** Applies what the end-of-session nudge chose to keep, through the same path as her tool. */
  write?(write: MemoryWrite): void;
  /**
   * Everything she holds of them, ids in front, core or not (memory.md). The saves read this, not
   * the snapshot, to tell something new from something told again. Absent, the snapshot is read.
   */
  known?(): string;
  /** They told her again something she holds, by its id, in these words: a use of that memory. */
  again?(id: string, said: string): void;
  /**
   * What the last `lookUp` found was handed to her on a turn that has now been scored: a use of
   * each memory in it. A turn that never reached the model, or was cancelled, never calls this.
   */
  used?(): void;
}

/**
 * What a conversation asks of the goals (NAV-166, `src/core/goals.ts`): the line for the turn's
 * block, the skills that ran (which tick or block the step she is on), and what the turn's goal
 * changes mean for her outcome.
 */
export interface GoalHooks {
  /** The goal in hand as one line, for the per-turn block; '' when there is none. */
  line(): string;
  turnStarted(): void;
  /** A model-facing tool finished, and whether it said `DONE.`. */
  toolEnded(name: string, ok: boolean): void;
  /** A blocked step is a failed action, a goal finished done a success; null when goals changed neither. */
  turnOutcome(): Pick<TurnOutcome, 'goalBlocked' | 'goalFinished'> | null;
  checklist(): Checklist | null;
}

export interface ConversationDeps {
  settings(): Settings;
  /** The Mac leaves her little room (`shared/room.ts`): history is kept shorter. */
  tight?: () => boolean;
  createProvider(settings: Settings): Provider;
  registry: ToolRegistry;
  emotion: EmotionStore;
  /** Optional: without it she simply has no memory, which is how she has always been until now. */
  memory?: MemoryStore;
  emit(event: ChatEvent): void;
  /**
   * Called the instant a message is accepted, before anything async happens.
   *
   * This is where the turn's view of the world outside the conversation is frozen — today, the
   * cursor sample the screen tools crop around (NAV-99). It lives here rather than in the IPC
   * handler so that it cannot be forgotten by a second caller: every route into a turn goes
   * through `send`, and every turn therefore gets its sample.
   */
  onSend?(): void;
  /**
   * Called after old messages have been dropped from history (NAV-149), once the turn is over.
   * The front of the prompt has changed, so this is the moment to warm the model again, while
   * the user is still reading.
   */
  onTrim?(): void;
  /** Told why a turn failed, with the raw error, before the `state` event is emitted (NAV-156). */
  onFailure?(kind: FailureKind, error: unknown): void;
  /** What she cannot do right now, read at each turn and each warm-up (NAV-167). */
  abilities?(): readonly Ability[];
  /** Injectable so a test can fix the appraisal without also faking a second model call. */
  classify?: typeof appraise;
  /** The reads after her reply. Defaults to the real ones; tests pass their own. */
  judge?: typeof afterReply;
  /** The clock, for time apart and the time line. Defaults to the real one; a replay moves it. */
  now?(): number;
  /** The read on their return after a long gap. Defaults to the real one; tests pass their own. */
  announced?: typeof wasAnnounced;
  /** Goals (NAV-166). Absent, she keeps none. */
  goals?: GoalHooks;
  /**
   * Searches her memory and notes for a message (emotions.md §7, memory.md), best first, empty
   * when nothing matches. Called before the reply when the message is a question.
   * Absent, no search is made and she is told nothing about what she knows.
   */
  lookUp?(message: string): readonly string[];
  /**
   * What she saw them doing while they were quiet (`shared/moments.ts`), as one line, '' for
   * nothing. Asked on the first message after a gap, and said once.
   */
  moments?(): string;
  /**
   * The app in front of them and its window's title, as one line (`shared/in-front.ts`), '' for
   * nothing. Asked on each of their messages.
   */
  inFront?(): string;
  /**
   * What she was reading when they reached for her (`presence/play.ts`), as one line, '' for
   * nothing. Said once, on their first turn back: asking for it clears it.
   */
  played?(): string;
  /**
   * Her tricks (`shared/tricks.ts`): what worked for a request, kept in her memory. `find` is
   * asked before she replies to a request, `learn` after one her tools carried out, and `forget`
   * when they correct what a trick just did.
   */
  tricks?: {
    find(asked: string): { text: string; confirmed: boolean } | undefined;
    learn(text: string): void;
    confirm(text: string): void;
    forget(text: string): void;
  };
  /** Told each step of a turn as it happens, for the log on disk. Absent, nothing is kept. */
  trace?(entry: TraceEntry): void;
  /**
   * Her gut (emotions.md §15): what it makes of what they said and what she answered, or null with
   * no reading. Asked only of a turn where no skill ran. Absent, no turn counts as said and not done.
   */
  gut?: { feel(message: string, reply: string, signal?: AbortSignal): Promise<Feeling | null> };
}

/** One step of a turn, for the log on disk (core/activity-log.ts). */
export type TraceEntry =
  | { kind: 'user'; text: string; images: number }
  | { kind: 'tool'; name: string; args: Record<string, unknown> }
  | { kind: 'result'; name: string; ok: boolean; content: string }
  | { kind: 'reply'; text: string; cancelled: boolean }
  | { kind: 'gut'; feeling: Feeling; saidNotDone: boolean }
  | { kind: 'failed'; failure: FailureKind; error: unknown };

export interface Conversation {
  /** Runs one exchange. Resolves when it has finished, failed, or been cancelled. */
  send(text: string, images?: readonly SendImage[]): Promise<void>;
  /**
   * A turn she starts herself (emotions.md §13). `thought` is what she is handed in her per-turn
   * block (`prompt/thought.ts`). It runs on her ordinary prompt and lands in the same history, so
   * when they answer she knows what she said. Nothing is scored: it is not an exchange until they
   * reply. Resolves with what she said, or '' when she said nothing, was busy, or it failed;
   * a failure is silent, because nobody was waiting.
   */
  /** `checkIn`: she is asking how she is doing (emotions.md §13); `skill` is the trick she asks about. */
  think(thought: string, checkIn?: { skill?: string }): Promise<string>;
  /**
   * Ends the session: keeps its transcript, summarises what was discussed and stores it as an
   * episode (NAV-93), and asks once whether anything is worth keeping as a fact or preference
   * (NAV-171). The next session reads her memory afresh.
   *
   * Called when the chat window closes and on quit. These are the only model calls in the app nobody
   * is waiting for, which is what makes a summary affordable on a local model at all — and it
   * never throws, because a session that could not be summarised is one that is not remembered
   * rather than one that fails.
   */
  endSession(): Promise<void>;
  /** The session so far, as `endSession` will keep it: for the chat log while it is still going. */
  current(): string[];
  /**
   * Her memory as this session's system prompt carries it (NAV-171): read from the store the first
   * time it is asked for in a session and the same string until `endSession`. The warm-up asks
   * for it too, so it warms the prefix the turns will send.
   */
  snapshot(): string;
  /**
   * One short read by her own model that is no turn of hers: nothing is said, kept or scored.
   * Null when there is no provider or no reading. Never throws.
   */
  word(system: string, user: string): Promise<string | null>;
  /** `word`, of a picture (PNG, base64). Null when the model cannot see or there was no reading. */
  picture(system: string, user: string, png: string): Promise<string | null>;
  /** Stops the turn in flight. Harmless when there is none. */
  cancel(): void;
  busy(): boolean;
  /**
   * The user said, in as many words, that the last reply was good or bad (NAV-101).
   *
   * Explicit rather than inferred, and that is the ticket: the sentiment classifier can notice
   * praise, and noticing is not the same as being told. Being pleasant and saying the answer was
   * right are different things, and a companion that conflated them would learn that politeness
   * means she got it right.
   *
   * Does nothing when there is no turn to approve of.
   */
  approve(liked: boolean): boolean;
  /** Re-announces the current provider and emotion. Called when the chat window opens. */
  describeState(): void;
  history(): readonly ChatCompletionMessageParam[];
}

/** How soon after a reply that said a failed thing was done she puts it right. */
export const CORRECT_AFTER_MS = 1500;

export function createConversation(deps: ConversationDeps): Conversation {
  const classify = deps.classify ?? appraise;
  const judge = deps.judge ?? afterReply;
  const clock = deps.now ?? Date.now;
  // The transcript: what the user sees, what is summarised, what `history()` returns. Never holds
  // a per-turn context block (NAV-147); those are kept beside it, keyed by message, and joined on
  // only in the copy that goes to the model.
  const messages: ChatCompletionMessageParam[] = [];
  const contexts: TurnContexts = new WeakMap();
  let inFlight: AbortController | null = null;
  // The save the app makes after a reply. Stopped when the next message arrives, so it never
  // competes with a reply; what it missed is caught when the session ends.
  let keeping: AbortController | null = null;

  const emitEmotion = (state: EmotionState, reaction?: 'kind' | 'mean'): void => {
    deps.emit({
      type: 'emotion',
      emotion: state.emotion,
      relationship: state.relationshipLevel,
      tint: tintFor(state),
      intensity: intensityOf(state),
      // Her three feelings and her love, for the triforce on the chat pill.
      triforce: triforceLevels(state),
      ...(reaction ? { reaction } : {}),
    });
  };

  /**
   * Keeps what they just told her, while nobody is waiting, so "I will remember that" is true.
   * It scores nothing (emotions.md §4.3): Wisdom rises when she later needs it and finds it.
   */
  const keep = (said: string, provider: Provider, model: string): void => {
    const write = deps.memory?.write;
    if (!deps.memory || !write) return;
    const controller = new AbortController();
    keeping = controller;
    void nudgeTurn({ provider, model, said, memory: knownNow(), signal: controller.signal })
      .then((writes) => {
        if (controller.signal.aborted || writes.length === 0) return;
        const message = said.toLowerCase();
        for (const { write: w, held } of sift(writes)) {
          // Kept with the words they used, which is what a later question is likelier to share.
          if (held === undefined) write({ ...w, cues: said });
          // Told again (memory.md): a use of the memory she has, but only when the words are in
          // what they just said. The model also repeats her memory back unprompted, and that is not.
          else if (held !== '' && telling(w.text).some((word) => message.includes(word))) deps.memory?.again?.(held, said);
        }
      })
      .catch(() => undefined)
      .finally(() => { if (keeping === controller) keeping = null; });
  };

  /** Everything she holds, for the saves: the whole store where there is one, else the snapshot. */
  const knownNow = (): string => deps.memory?.known?.() ?? deps.memory?.snapshot() ?? '';
  const telling = (text: string): string[] =>
    (text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((word) => !['user', 'users', 'the', 'they', 'their'].includes(word));

  /**
   * Sorts what a save came back with into new and already held. The model repeats a fact she has
   * in other words ("User is Dylan", "Dylan's name is Dylan"): one whose every telling word is on
   * a single line of her memory is not new, and `held` is that line's id ('' when it has none).
   */
  const sift = (writes: readonly MemoryWrite[]): { write: MemoryWrite; held?: string }[] => {
    const known = knownNow().toLowerCase().split('\n');
    return writes.map((w) => {
      const words = telling(w.text);
      const line = w.replaces === undefined ? known.find((l) => words.every((word) => l.includes(word))) : undefined;
      if (line === undefined) {
        known.push(w.text.toLowerCase());
        return { write: w };
      }
      return { write: w, held: /^([fp][0-9a-z]{3}): /.exec(line)?.[1] ?? '' };
    });
  };

  /** Earlier pictures become the text `[image]`, so a small local model's context is not refilled with them. */
  const forgetImages = (): void => {
    for (const m of messages) {
      if (m.role !== 'user' || typeof m.content === 'string') continue;
      m.content = m.content.map((part) => (part.type === 'image_url' ? { type: 'text' as const, text: '[image]' } : part));
    }
  };

  /** So a session with nothing new in it is not summarised again on the next close. */
  let summarised = 0;

  /**
   * Drops old messages in one block when `shared/history.ts` says it is time (NAV-149), and says
   * whether it did. Their context blocks go with them: `contexts` is keyed by the message.
   */
  const trim = (oversize: boolean): boolean => {
    const cut = cutPoint(messages, oversize, deps.tight?.() === true);
    if (cut === 0) return false;
    messages.splice(0, cut);
    // Counted from the front, so it moves with the front.
    summarised = Math.max(0, summarised - cut);
    return true;
  };

  /** Reports a failure: the detail to whoever keeps it, and a state with no text to the surfaces. */
  const fail = (kind: FailureKind, error: unknown, refused: { accepted?: false } = {}): void => {
    deps.trace?.({ kind: 'failed', failure: kind, error });
    deps.onFailure?.(kind, error);
    const event = stateEvent(kind, refused);
    if (event) deps.emit(event);
  };

  /**
   * What the last turn looked like, kept so that approving it can record *what* was approved
   * rather than only that it was. Cleared when it has been used, so a second press does not
   * count the same reply twice.
   */
  let lastShape: TurnShape | null = null;

  /**
   * The ledger (NAV-155): the skills the last turn really called and how each ended, from the
   * loop's own events. Undefined until a turn has run, so the first turn has no ledger line.
   */
  let ledger: SkillUse[] | undefined;

  /** The trick the last turn left behind, so a correction of it can take it back. */
  let lastTrick = '';
  /**
   * What the last turn did and was to check (emotions.md §4.3, "Skills she checks"): the trick,
   * and whether it was new to her, which is whether a yes is a new power. Their next message is
   * read for an answer; whatever it says, nothing is waiting after it.
   */
  let checking: { text: string; isNew: boolean } | null = null;
  /** She asked how she is doing on the last turn she started (`think`), and about which trick, if one. */
  let checkedIn: { skill?: string } | null = null;
  /** Set by `think` for a check-in, read when that turn ends. */
  let checkingIn: { skill?: string } | null = null;

  /** What she said on the last turn she started herself (`think`). */
  let spokeFirst = '';
  /**
   * What she said on turns of her own while they were quiet, and on how many more of their
   * messages it rides: the first after may be about something else, or misheard.
   */
  let alone: { said: string[]; left: number } = { said: [], left: 0 };

  /** This session's memory snapshot, once read (NAV-171). Cleared when the session ends. */
  let frozen: string | undefined;
  const snapshot = (): string => (frozen ??= deps.memory?.snapshot() ?? '');

  /**
   * The whole session as it happened, for `recall` (NAV-171): what they said, what she said, which
   * skills ran and how, and what a look read. Not trimmed with history; kept until the session ends.
   */
  const log: string[] = [];

  /** One turn. `thought` is set by `think` alone: the turn is then hers, and answers nobody's message. */
  const turn = async (text: string, images: readonly SendImage[] = [], thought?: string): Promise<void> => {
    const asked = text.trim();
    // A second message while she is still answering is dropped rather than queued: the chat
    // window disables its input while a turn runs, so reaching here means something odd.
    if ((asked === '' && images.length === 0) || inFlight !== null) return;
    const own = thought !== undefined;

    // Before the provider, before the classifier, before anything that can await: the whole
    // point of the sample is that it is of the moment they asked.
    if (!own) deps.onSend?.();
    deps.trace?.({ kind: 'user', text: own ? `[nobody spoke] ${thought}` : asked, images: images.length });
    if (!own) keeping?.abort();

    const settings = deps.settings();

    let provider: Provider;
    try {
      provider = deps.createProvider(settings);
    } catch (err) {
      // No key on the cloud path, and nothing has been said to her yet. Nothing to unwind.
      if (!own) fail(classifyFailure(err, settings), err, { accepted: false });
      return;
    }

    const controller = new AbortController();
    inFlight = controller;
    // Only asked when there is a picture to send.
    const canSee = images.length === 0 || (await provider.acceptsImages?.(controller.signal)) !== false;
    const before = messages.length;
    // The last few lines before this message, for the read to judge whether it fits.
    const earlier = recentLines(messages);
    // The same lines with what she did between them, for the reads after her reply.
    const exchange = recentExchange(messages);
    // What she said on turns of her own since they last spoke, nobody answering.
    if (!own) {
      const said = saidAlone(messages);
      if (said.length > 0) alone = { said, left: SAID_ALONE_MESSAGES };
    }
    const quietWords = !own && alone.left > 0 ? saidAloneLine(alone.said) : '';
    if (!own && alone.left > 0) alone = { ...alone, left: alone.left - 1 };
    forgetImages();
    messages.push({
      role: 'user',
      content: images.length === 0
        ? asked
        : [
            { type: 'text', text: asked },
            ...images.map((img) =>
              canSee
                ? { type: 'image_url' as const, image_url: { url: `data:${img.mime};base64,${img.data}` } }
                : { type: 'text' as const, text: "[image — this model can't see images]" },
            ),
          ],
    });
    deps.emit(own ? { type: 'start', own: true } : { type: 'start' });

    // Accumulated so that a cancelled turn can keep what she had already said. History and
    // the transcript on screen have to agree; the user does not see two of them.
    let streamed = '';
    // Which tools ran, so approving the turn can say what was approved (NAV-101).
    const toolsUsed: string[] = [];
    // And with what, so a request they carried out can be kept as a trick.
    const calls: Call[] = [];
    // This turn's ledger, read by the next turn however this one ends: a skill that ran ran.
    const lastTurn = ledger;
    const uses: SkillUse[] = [];
    ledger = uses;
    // The size of the last prompt this turn sent, where the provider says (NAV-149).
    let promptTokens: number | undefined;
    // Set once there is a reply to keep, which is when history may be cut.
    let replied = false;
    // This exchange for the session transcript, kept only if it happened (NAV-171).
    const said: string[] = own ? [] : [`User: ${asked}${images.length > 0 ? ' [image]' : ''}`];
    // Her side of the exchange in the transcript: marked when she was the one to start.
    const voice = own ? 'Navi (speaking first)' : 'Navi';

    try {
      const fastModel = settings.sentimentModel === '' ? provider.model : settings.sentimentModel;
      // Nobody said anything on a turn of her own, so there is nothing to read.
      const appraisal: Appraisal = own ? NO_READING : await classify({ provider, model: fastModel, message: asked, before: earlier, signal: controller.signal });

      // How she feels as the reply is written: the saved state brought up to the clock.
      // Nothing is scored yet. Every event of the exchange lands once, after the reply, so a
      // turn that is cancelled or never reaches the model moves nothing (emotions.md §4.3).
      const feeling = deps.emotion.load();
      // How they spoke to her (§6): she reacts now, before the reply, and is told in her block.
      // The record is saved with the scoring below, so a turn that fails is not counted.
      const tone = appraisal.sentiment;
      emitEmotion(feeling, tone === 'neutral' ? undefined : tone);
      const manner = mannerNow(deps.emotion.manner?.() ?? '', tone);

      // Her mood against what this message is: at most one line for the block (emotions.md §7).
      // A question is searched for at any Wisdom: only her core memories are in her prompt, so
      // the rest reaches her by being found (memory.md).
      const stance = { levels: feeling.levels, type: appraisal.type, fit: appraisal.fit };
      const found = deps.lookUp && wantsSearch(stance) ? deps.lookUp(asked) : undefined;
      // What failed before and she has not owned up to yet: said to her until she says it.
      const unsaid = unspoken(deps.emotion.needs?.() ?? []).map(needWords);
      // What worked before for a request like this one, if she has done it.
      const trick = !own && appraisal.type === 'request' ? deps.tricks?.find(asked) : undefined;
      // Whether she checks what she did: anything new, anything never confirmed, and, with Courage
      // Low, anything at all. Sure of a confirmed skill, she just does it. Nothing tells her before
      // she acts: told to check, she asked instead of acting (`prompt/behaviour.ts`). She is asked
      // once it is done, and their next message is read for an answer whether she asked or not.
      const checkAfter = !own && appraisal.type === 'request' && deps.tricks !== undefined
        && (trick === undefined || !trick.confirmed || feeling.levels.courage === 'low');
      const chosen = own ? thought : behaviourLine({
        ...stance,
        ...(trick !== undefined ? { trick: trickLine(trick.text, trick.confirmed === true && feeling.levels.courage === 'high') } : {}),
        ...(unsaid.length > 0 ? { unspoken: unsaid } : {}),
        ...(deps.abilities ? { missing: abilityLines(deps.abilities()) } : {}),
        ...(found ? { found } : {}),
      });

      // How long she has been alone, and how last time ended: read before this exchange is
      // scored, and said only on the first message after a gap (`shared/apart.ts`).
      // After a gap longer than she is used to, she is asked once whether they had told her they
      // would be away, with what she remembers in front of her. Her answer is said to her, and
      // decides how much of what the time apart did to the Love Meter stays.
      const absence = own ? null : deps.emotion.absence?.() ?? null;
      const lastEpisode = deps.memory?.lastEpisode?.() ?? '';
      const announced = absence !== null && absence.long
        ? await (deps.announced ?? wasAnnounced)({
            provider,
            model: fastModel,
            span: spanWords(absence.gapMs),
            remembered: [lastEpisode, deps.memory ? snapshot() : ''],
            signal: controller.signal,
          })
        : undefined;
      const gap = !own && deps.emotion.spokeAt
        ? apartBody(deps.emotion.spokeAt(), clock(), lastEpisode, announced, {
            cold: deps.emotion.load().loveScore < 0,
            hurt: (deps.emotion.hurt?.() ?? 0) > 0,
          })
        : '';
      // On a return, what she watched go by while they were quiet: hers to bring up.
      const moments = gap === '' ? '' : deps.moments?.() ?? '';
      // She was playing when they came: hers to bring up or not.
      const reading = own ? '' : deps.played?.() ?? '';
      const apart = [gap, moments, quietWords, reading].filter((part) => part !== '').join(' ');
      // What is in front of them, glimpsed: whether it is worth a proper look is hers to decide.
      const inFront = own ? '' : deps.inFront?.() ?? '';
      // Only talking, nothing else to tell her, and not a return after a long gap, where she is
      // asked to say she missed them instead: how to end (`CHAT_LINE`).
      const behaviour = chosen === '' && !own && appraisal.type === 'chat' && announced === undefined ? CHAT_LINE : chosen;

      deps.goals?.turnStarted();
      const goal = deps.goals?.line() ?? '';
      const result = await takeTurn({
        provider,
        registry: deps.registry,
        settings,
        messages,
        contexts,
        emotion: feeling,
        manner,
        ...(lastTurn ? { lastTurn } : {}),
        ...(deps.abilities ? { abilities: deps.abilities() } : {}),
        ...(deps.memory ? { memory: snapshot() } : {}),
        ...(goal !== '' ? { goal } : {}),
        ...(behaviour !== '' ? { behaviour } : {}),
        ...(checkAfter ? { checkAfter: true } : {}),
        ...(apart !== '' ? { apart } : {}),
        ...(inFront !== '' ? { inFront } : {}),
        ...(deps.now ? { now: new Date(clock()) } : {}),
        signal: controller.signal,
        onStats: (stats) => {
          promptTokens = stats.promptEvalCount;
        },
        events: {
          onText: (delta) => {
            streamed += delta;
            deps.emit({ type: 'delta', text: delta });
          },
          onToolStart: (name, args) => {
            deps.trace?.({ kind: 'tool', name, args });
            toolsUsed.push(name);
            calls.push({ name, args });
            deps.emit({ type: 'tool', name, state: 'start' });
          },
          onToolEnd: (name, ok, reason) => {
            uses.push({ tool: name, ok, ...(!ok && reason ? { reason } : {}) });
            deps.goals?.toolEnded(name, ok);
            deps.emit({ type: 'tool', name, state: ok ? 'ok' : 'fail' });
          },
          onToolResult: (name, ok, content) => {
            deps.trace?.({ kind: 'result', name, ok, content });
            said.push(toolLine(name, ok, content));
          },
          onAction: (tool, ok, detail) => deps.emit({ type: 'action', tool, ok, ...(detail ? { detail } : {}) }),
        },
      });
      // Her dialogue does not carry emoji (shared/text.ts): what she says on screen, what is
      // kept in history for her to read back, and what the chat log keeps are all this text.
      result.text = unquoteWhole(stripEmoji(result.text));
      if (!own) result.text = dropEcho(result.text, asked);

      // What she did stays in history beside what she said. With only her words kept, every
      // earlier request read "close it" / "I will close it now" with no action in between, and
      // the model copied that: on 9 December she said she would close Terminal and called nothing.
      messages.push(...actedIn(result.messages.slice(messages.length)));
      if (result.text !== '') messages.push({ role: 'assistant', content: result.text });
      if (result.text !== '') said.push(`${voice}: ${result.text}`);
      // Ended on settled actions: nothing was said, so what was done stands as her side of
      // the exchange in history, where it reads as a short reply. The user sees the receipts.
      if (result.text === '' && result.settled !== undefined) messages.push({ role: 'assistant', content: result.settled });

      lastShape = {
        tools: toolsUsed,
        // Nothing inspects her text to route (NAV-83); this reads the *user's* message only to
        // record whether looking was their idea, which is a preference she can act on.
        askedToLook: /\b(look|see|screen|screenshot|this|here|cursor)\b/i.test(asked),
        hedged: containsHedging(result.text),
        words: wordsIn(result.text),
      };

      // What the search handed her counts as needed and found (emotions.md §4.3), and is a use
      // of each memory in it.
      const handed = found !== undefined && found.length > 0;
      if (handed) deps.memory?.used?.();
      if (own) {
        // Not an exchange until they answer: nothing is read and nothing is scored. With nothing
        // said, the silence she was handed does not stay in history either.
        if (result.text === '') messages.splice(before);
        lastShape = null;
        spokeFirst = result.text;
        // A check-in she said: their next message is read as the answer, and it covers whatever
        // she was waiting on from before.
        if (checkingIn !== null && result.text !== '') {
          checkedIn = checkingIn;
          checking = null;
        }
        deps.trace?.({ kind: 'reply', text: result.text, cancelled: false });
        deps.emit({ type: 'done', text: result.text, cancelled: result.text === '' });
        replied = result.text !== '';
        return;
      }

      // The reads after the reply: whether they corrected her, whether she asked what they
      // meant, and whether she said what went wrong. Asked only for what there is to ask about.
      const failedNow = (result.tools.failed ?? []).map((f) => needWords({ tool: f.tool, reason: cleanReason(f.reason) }));
      // Her gut on the same exchange, when no skill ran: did they ask for something a skill does,
      // and does her reply say it was done? Beside the reads, not after them: it is another model.
      // Not while the Mac is short of room: it is one more model to hold in memory.
      // Also when a skill failed: a reply that says it was done anyway is put right (below).
      const gutRead = !own && (toolsUsed.length === 0 || failedNow.length > 0) && deps.gut && deps.tight?.() !== true
        ? deps.gut.feel(asked, result.text, controller.signal).catch(() => null)
        : Promise.resolve(null);
      const after = await judge({
        provider,
        model: fastModel,
        message: asked,
        before: exchange,
        reply: result.text,
        needs: [...failedNow, ...unsaid],
        checking: checking !== null,
        checkIn: checkedIn !== null,
        signal: controller.signal,
      });
      const gutFeeling = await gutRead;
      const hollow = gutFeeling !== null && toolsUsed.length === 0 && saidNotDone(gutFeeling);
      // A skill failed and her reply says it was done (16 Dec 2026: "I have opened your chat"
      // right after the chain said nothing was clicked). Power already fell for the miss (Nico:
      // not twice); she is handed what failed in a turn of her own straight after, so they are
      // not left with what is not so.
      const contradicted = !own && failedNow.length > 0 && gutFeeling !== null && gutFeeling.reportsAction >= REPORTS_AT && !after.told;
      if (contradicted) {
        deps.trace?.({ kind: 'gut', feeling: gutFeeling, saidNotDone: false });
        setTimeout(() => { void conversation.think(needLine([failedNow[0]!])).catch(() => ''); }, CORRECT_AFTER_MS);
      }
      if (gutFeeling !== null) deps.trace?.({ kind: 'gut', feeling: gutFeeling, saidNotDone: hollow });
      // Their answer to her check-in, if she had just asked how she is doing (emotions.md §13).
      // A yes to it confirms the skill she asked about, a new power; otherwise it counts as liked
      // or not liked. No answer, nothing.
      const askedIn = checkedIn;
      checkedIn = null;
      let checkIn: 'yes' | 'no' | undefined;
      let confirmedByCheckIn: string | undefined;
      if (askedIn !== null && after.checkIn === 'yes' && askedIn.skill !== undefined) confirmedByCheckIn = askedIn.skill;
      else if (askedIn !== null && (after.checkIn === 'yes' || after.checkIn === 'no')) checkIn = after.checkIn;
      // Their answer about what she did last turn and was checking. Only the bookkeeping is here:
      // what counts as yes or no is her model's read of their words. No answer, nothing moves,
      // and the skill stays unconfirmed for next time.
      const checked = checking;
      checking = null;
      let skill: 'learned' | 'confirmed' | 'rejected' | undefined;
      if (checked !== null && after.answer === 'yes') {
        deps.tricks?.confirm(checked.text);
        skill = checked.isNew ? 'learned' : 'confirmed';
      } else if (checked !== null && after.answer === 'no') {
        deps.tricks?.forget(checked.text);
        skill = 'rejected';
      } else if (confirmedByCheckIn !== undefined) {
        deps.tricks?.confirm(confirmedByCheckIn);
        skill = 'learned';
      }
      // Opening the place where it is fixed is telling them, whatever she said beside it.
      const told = after.told || toolsUsed.some((t) => TELLING_TOOLS.has(t));
      // A read that did not come back in time is asked once more now that the reply is out, with
      // longer to answer. The reply was written without it; how they spoke still counts (§6).
      const scored: Appraisal = !own && appraisal.unread && asked.trim() !== ''
        ? await classify({ provider, model: fastModel, message: asked, before: earlier, signal: controller.signal, timeoutMs: LATE_READ_TIMEOUT_MS })
        : appraisal;
      // What her tools carried out, with nothing failing, as a trick; and whether it was one they
      // had confirmed, done again exactly as before, which earns no Power (§4.3).
      // By the read that was scored: when the first timed out, the late one says what it was.
      const carried = scored.type === 'request' && (result.outcome.skillsWorked ?? 0) > 0
        && (result.outcome.skillsFailed ?? 0) === 0 && !result.exhausted;
      const done = carried && deps.tricks ? trickText(asked, calls) : '';
      const knew = done !== '' && trick !== undefined && trick.confirmed && trick.text === done;
      const post = deps.emotion.record({
        ...result.outcome,
        ...(knew ? { routine: true } : {}),
        corrected: after.corrected,
        ...(skill !== undefined ? { skill } : {}),
        ...(checkIn !== undefined ? { checkIn } : {}),
        askedQuestion: after.askedQuestion,
        ...(announced === true ? { announcedAbsence: true } : {}),
        ...(hollow ? { saidNotDone: true } : {}),
        // A trick handed to her is something she needed and found, like any other memory.
        ...(handed || trick !== undefined ? { lookupsFound: (result.outcome.lookupsFound ?? 0) + 1 } : {}),
        // A blocked step is a failed action; a goal finished done a success (NAV-166).
        ...(deps.goals?.turnOutcome() ?? {}),
        // The read: manner (the Love Meter and nothing else), what the turn needed, and whether
        // she had to ask. With no reading it is neutral chat and Courage is not judged.
        ...readOutcome(scored, { ...result.outcome, askedQuestion: after.askedQuestion }, feeling.lastTurn.askedQuestion),
      }, { ...result.tools, told });
      emitEmotion(post.state);
      // Tricks. A correction right after one takes it back; a request her tools carried out,
      // with nothing failing, is kept for next time. One she was to check waits for their answer.
      // A question in the reply does not stop it being kept: asking after is the check.
      if (after.corrected && lastTrick !== '' && skill === undefined) deps.tricks?.forget(lastTrick);
      lastTrick = done;
      if (done !== '' && deps.tricks) {
        deps.tricks.learn(done);
        // A confirmed trick done again exactly as before stays confirmed; anything else is new.
        // With no read before her reply nothing was known of it then, so it is checked like
        // anything new: their next message is read for an answer.
        if (checkAfter || (appraisal.unread === true && !knew)) checking = { text: done, isNew: !knew };
      }
      if (result.outcome.savedToMemory !== true && asked !== '') {
        keep(asked, provider, settings.sentimentModel === '' ? provider.model : settings.sentimentModel);
      }
      if (result.muddled !== undefined) {
        lastShape = null;
        fail('muddled', result.muddled);
      } else if (result.exhausted && result.text === '') {
        lastShape = null;
        fail('out_of_turns', `Stopped after ${DEFAULT_MAX_ITERATIONS} round trips with no reply. Skills tried: ${toolsUsed.join(', ') || 'none'}.`);
      } else {
        deps.trace?.({ kind: 'reply', text: result.text, cancelled: false });
        deps.emit({ type: 'done', text: result.text, cancelled: false });
      }
      replied = true;
    } catch (err) {
      if (controller.signal.aborted) {
        // Cancelled. The message and however far she got stay in history, because that is
        // what is on screen. The turn is not scored: its outcome would be a reading of an
        // interruption, not of how she did.
        streamed = stripEmoji(streamed);
        if (streamed !== '') messages.push({ role: 'assistant', content: streamed });
        if (streamed !== '') said.push(`${voice}: ${streamed}`);
        if (own) spokeFirst = streamed;
        deps.trace?.({ kind: 'reply', text: streamed, cancelled: true });
        deps.emit({ type: 'done', text: streamed, cancelled: true });
        replied = true;
      } else {
        // A turn that never reached the model is not a turn. Roll the exchange back so a
        // retry does not send the message twice.
        messages.splice(before);
        // Nobody was waiting on a turn of her own: it ends quietly and is not a failure to show.
        if (own) deps.emit({ type: 'done', text: '', cancelled: true });
        // With nothing said and nothing done, the message can simply be sent again.
        else fail(classifyFailure(err, settings), err, streamed === '' && toolsUsed.length === 0 ? { accepted: false } : {});
      }
    } finally {
      // After the reply, never before the next request: the slow read a cut costs is then paid
      // while nobody is waiting.
      const cut = replied && trim(overContext(promptTokens, settings.ollamaContext));
      if (replied && deps.memory) {
        log.push(...said);
        if (log.length > MAX_SESSION_LINES) log.splice(0, log.length - MAX_SESSION_LINES);
      }
      inFlight = null;
      if (cut) deps.onTrim?.();
    }
  };

  const conversation: Conversation = {
    busy: () => inFlight !== null,
    history: () => messages,
    snapshot,
    current: () => [...log],

    async endSession() {
      try {
        if (deps.memory === undefined) return;
        // First, and needing no model: a session whose summary times out is still findable.
        if (log.length > 0) deps.memory.session?.(log.splice(0));
        if (messages.length === summarised) return;
        summarised = messages.length;

        const settings = deps.settings();
        let provider: Provider;
        try {
          provider = deps.createProvider(settings);
        } catch {
          // No provider means no summary. Nothing to unwind and nothing to tell the user: they
          // did not ask for this and are not waiting for it.
          return;
        }

        const model = settings.sentimentModel === '' ? provider.model : settings.sentimentModel;
        const text = await summariseSession({ provider, model, messages });
        if (text !== '') deps.memory.episode(text);

        // She remembers by default (NAV-171): one more question nobody is waiting for.
        const write = deps.memory.write;
        if (write) {
          // What she already holds is skipped, not strengthened: nothing was told again by this.
          for (const { write: w, held } of sift(await nudgeSession({ provider, model, messages, memory: knownNow() }))) {
            if (held === undefined) write(w);
          }
        }
      } finally {
        frozen = undefined;
      }
    },

    describeState() {
      const settings = deps.settings();
      // The model, and whether the request leaves the machine. A user should never have to
      // guess which one they are talking to.
      const entry = providerById(settings.provider);
      const model = entry === undefined ? '' : String(settings[entry.modelSetting]);
      deps.emit({ type: 'provider', model, remote: entry?.kind === 'cloud' });
      emitEmotion(deps.emotion.load());
      if (deps.goals) deps.emit({ type: 'goal', checklist: deps.goals.checklist() });
    },

    cancel() {
      inFlight?.abort();
    },

    async word(system, user) {
      const settings = deps.settings();
      let provider: Provider;
      try {
        provider = deps.createProvider(settings);
      } catch {
        return null;
      }
      const model = settings.sentimentModel === '' ? provider.model : settings.sentimentModel;
      return askWord({ provider, model, timeoutMs: WORD_TIMEOUT_MS }, system, user);
    },

    async picture(system, user, png) {
      const settings = deps.settings();
      let provider: Provider;
      try {
        provider = deps.createProvider(settings);
      } catch {
        return null;
      }
      return askPicture({ provider, model: provider.model, timeoutMs: WORD_TIMEOUT_MS }, system, user, png);
    },

    approve(liked) {
      if (lastShape === null) return false;
      const shape = lastShape;
      lastShape = null;

      const after = deps.emotion.record({ approved: liked });
      emitEmotion(after.state);
      deps.memory?.prefer(describeTurn(shape), liked);
      return true;
    },

    async think(thought: string, checkIn?: { skill?: string }) {
      if (thought.trim() === '' || inFlight !== null) return '';
      spokeFirst = '';
      checkingIn = checkIn ?? null;
      try {
        await turn(SILENCE, [], thought);
      } finally {
        checkingIn = null;
      }
      return spokeFirst;
    },

    send: (text, images) => turn(text, images),
  };
  return conversation;
}

/** Skills that are themselves her saying what she needs: they put the fix in front of the person. */
const TELLING_TOOLS: ReadonlySet<string> = new Set(['ask_permission', 'show_settings']);

/** The most of a tool's result kept in history; the whole of it was read on its own turn. */
export const KEPT_RESULT_CHARS = 300;

/**
 * A turn's tool traffic as history keeps it: each call and what came back, short. Her words in
 * those rounds are left out, since the whole of what she said follows as one reply, and so are
 * screen captures, which are large and of a moment that has passed.
 */
export function actedIn(turn: readonly ChatCompletionMessageParam[], max = KEPT_RESULT_CHARS): ChatCompletionMessageParam[] {
  const kept: ChatCompletionMessageParam[] = [];
  for (const m of turn) {
    if (m.role === 'assistant' && m.tool_calls !== undefined && m.tool_calls.length > 0) {
      kept.push({ role: 'assistant', content: null, tool_calls: m.tool_calls });
    } else if (m.role === 'tool') {
      const content = typeof m.content === 'string' ? m.content : '';
      const short = content.length <= max ? content : `${content.slice(0, max - 1).trimEnd()}…`;
      kept.push({ role: 'tool', tool_call_id: m.tool_call_id, content: short });
    }
  }
  return kept;
}

/** On how many of their messages what she said while they were quiet rides. */
export const SAID_ALONE_MESSAGES = 2;

/**
 * Her words on turns of her own since their last message, oldest first: the turns nobody answered.
 * Empty when their message was the last thing before, or her last turn was theirs to answer.
 */
export function saidAlone(history: readonly ChatCompletionMessageParam[]): string[] {
  const said: string[] = [];
  let mine: string[] = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i]!;
    if (m.role === 'assistant' && typeof m.content === 'string' && m.content !== '') mine.unshift(m.content);
    else if (m.role === 'user') {
      if (m.content !== SILENCE) break;
      said.unshift(...mine);
      mine = [];
    }
  }
  return said;
}

/** At most this many lines of what she did ride along in `recentExchange`. */
export const READ_ACTS = 4;

const argsOf = (raw: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** How a result reads beside the call: "done", or "failed: why". */
function resultWords(content: string | undefined): string {
  if (content === undefined) return 'no result';
  const flat = content.replace(/\s+/g, ' ').trim();
  return /^FAILED/i.test(flat) ? flat.replace(/^FAILED:?\s*/i, 'failed: ').slice(0, 80) : 'done';
}

/**
 * `recentLines` with what she did between: "Navi did: minimize_window(app: Terminal) - done".
 * For the reads after her reply, which judge whether their message says she got it wrong, and
 * which cannot tell "Done!" from done when they see only her words (emotions.md §4.3).
 */
export function recentExchange(history: readonly ChatCompletionMessageParam[], count = READ_LINES): string[] {
  const lines: string[] = [];
  const results = new Map<string, string>();
  let plain = 0;
  let acts = 0;
  for (let i = history.length - 1; i >= 0 && plain < count; i--) {
    const m = history[i]!;
    if (m.role === 'tool') {
      results.set(m.tool_call_id, typeof m.content === 'string' ? m.content : '');
      continue;
    }
    if (m.role === 'assistant' && m.tool_calls !== undefined && m.tool_calls.length > 0) {
      const did = m.tool_calls.flatMap((c) => ('function' in c ? [`${DID_LEAD} ${callWords({ name: c.function.name, args: argsOf(c.function.arguments) })} - ${resultWords(results.get(c.id))}`] : []));
      const room = READ_ACTS - acts;
      if (room > 0) {
        const kept = did.slice(-room);
        lines.unshift(...kept);
        acts += kept.length;
      }
      continue;
    }
    const one = recentLines([m], 1);
    if (one.length === 0) continue;
    lines.unshift(one[0]!);
    plain++;
  }
  return lines;
}

/** How many lines before a message the read sees, to judge whether it fits. */
export const READ_LINES = 4;

/**
 * The last few plain lines of the conversation, labelled and oldest first: what was said, not tool
 * traffic or pictures. Empty at the start of a conversation, when nothing can be out of place.
 */
export function recentLines(history: readonly ChatCompletionMessageParam[], count = READ_LINES): string[] {
  const lines: string[] = [];
  for (let i = history.length - 1; i >= 0 && lines.length < count; i--) {
    const m = history[i]!;
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const text = typeof m.content === 'string'
      ? m.content
      : Array.isArray(m.content) ? m.content.map((p) => ('text' in p && typeof p.text === 'string' ? p.text : '')).join(' ') : '';
    const plain = stripTurnFence(text).trim();
    if (plain === '' || plain.startsWith('Screen capture from')) continue;
    lines.unshift(`${m.role === 'user' ? 'User' : 'Navi'}: ${plain}`);
  }
  return lines;
}
