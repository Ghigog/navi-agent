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

import type { Ability } from '../shared/abilities.js';
import type { SendImage } from '../shared/protocol.js';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { takeTurn, type TurnContexts } from '../agent/session.js';
import { DEFAULT_MAX_ITERATIONS } from '../agent/loop.js';
import { appraise, NO_READING, type Appraisal } from '../agent/sentiment.js';
import { summariseSession } from '../agent/summary.js';
import { describeTurn, wordsIn, type TurnShape } from '../shared/approval.js';
import { cutPoint, overContext } from '../shared/history.js';
import type { Provider } from '../agent/client.js';
import { providerById } from '../shared/providers.js';
import { classify as classifyFailure, stateEvent, type FailureKind, type StateEvent } from '../shared/failures.js';
import type { ToolRegistry } from '../agent/tools.js';
import type { SkillUse } from '../prompt/types.js';
import type { Settings } from '../shared/settings.js';
import {
  containsHedging,
  deriveConfidence,
  tintFor,
  type ConfidenceLevel,
  type EmotionState,
  type Evaluation,
  type Rgb,
  type Sentiment,
  type TurnOutcome,
} from '../shared/emotion.js';

export type ChatEvent =
  | { type: 'provider'; model: string; remote: boolean }
  | { type: 'start' }
  | { type: 'delta'; text: string }
  | { type: 'tool'; name: string; state: 'start' | 'ok' | 'fail' }
  /**
   * A receipt (NAV-155): a skill that changes something the user owns (notes, reminders, memory,
   * `act_on_ui`) finished, and whether it worked. Named as the model called it. Not sent for
   * looking, pointing or listing. A claim of hers with no receipt beside it is visibly unbacked.
   */
  | { type: 'action'; tool: string; ok: boolean }
  | { type: 'done'; text: string; cancelled: boolean }
  /**
   * Only ever with an empty message from core, to a surface too old to know `state` (NAV-156).
   * The desktop's own main process still sends its microphone and helper problems this way.
   */
  | { type: 'error'; message: string }
  /** She could not think, or ended a turn with nothing to say (NAV-156). Carries no text. */
  | StateEvent
  | { type: 'emotion'; emotion: string; relationship: string; tint: Rgb; confidence: ConfidenceLevel }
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
   * A step-by-step walk-through (NAV-106) has reached a step. Emitted by `main/guidance.ts`
   * rather than by a turn, because the tool call awaits the whole run — the chat window has to
   * hear about each step as it happens, not only when `guide_through` finally returns.
   */
  | { type: 'guide'; index: number; total: number; text: string }
  /** The walk-through ended: finished, aborted, or the sequence ran out. */
  | { type: 'guideEnd' };

/** The slice of `main/emotion-store.ts` this needs. Narrowed so tests can stand it up in place. */
export interface EmotionStore {
  load(): EmotionState;
  record(outcome: TurnOutcome): Evaluation;
}

/**
 * The slice of the memory store a conversation needs (NAV-93).
 *
 * Retrieval happens here rather than as a tool: a model that had to decide to look something up
 * would have to already know it was there, and on a 3B model it would cost a round trip before
 * an answer that should have been immediate.
 */
export interface MemoryStore {
  /** Everything to inject for this message, already inside its token budget. */
  recall(query: string): { lines: string[]; used: string[] };
  /** Marks the retrieved episodes, which is what decay and promotion read. */
  used(ids: readonly string[]): void;
  /** Stores a session summary as an episode. Called when a conversation ends. */
  episode(text: string): void;
  /** Records something the user approved or pushed back on (NAV-101). */
  prefer(text: string, liked: boolean): void;
}

export interface ConversationDeps {
  settings(): Settings;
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
}

export interface Conversation {
  /** Runs one exchange. Resolves when it has finished, failed, or been cancelled. */
  send(text: string, images?: readonly SendImage[]): Promise<void>;
  /**
   * Ends the session: summarises what was discussed and stores it as an episode (NAV-93).
   *
   * Called when the chat window closes and on quit. It is the only model call in the app nobody
   * is waiting for, which is what makes a summary affordable on a local model at all — and it
   * never throws, because a session that could not be summarised is one that is not remembered
   * rather than one that fails.
   */
  endSession(): Promise<void>;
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

export function createConversation(deps: ConversationDeps): Conversation {
  const classify = deps.classify ?? appraise;
  // The transcript: what the user sees, what is summarised, what `history()` returns. Never holds
  // a per-turn context block (NAV-147); those are kept beside it, keyed by message, and joined on
  // only in the copy that goes to the model.
  const messages: ChatCompletionMessageParam[] = [];
  const contexts: TurnContexts = new WeakMap();
  let inFlight: AbortController | null = null;

  const emitEmotion = (state: EmotionState): void => {
    deps.emit({
      type: 'emotion',
      emotion: state.emotion,
      relationship: state.relationshipLevel,
      tint: tintFor(state),
      // A pet whose stats are invisible cannot be looked after (NAV-101). The band, not the
      // number: "unsure" is something a person can respond to.
      confidence: deriveConfidence(state.confidence),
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
    const cut = cutPoint(messages, oversize);
    if (cut === 0) return false;
    messages.splice(0, cut);
    // Counted from the front, so it moves with the front.
    summarised = Math.max(0, summarised - cut);
    return true;
  };

  /** Reports a failure: the detail to whoever keeps it, and a state with no text to the surfaces. */
  const fail = (kind: FailureKind, error: unknown, refused: { accepted?: false } = {}): void => {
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

  return {
    busy: () => inFlight !== null,
    history: () => messages,

    async endSession() {
      if (deps.memory === undefined || messages.length === summarised) return;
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

      const text = await summariseSession({
        provider,
        model: settings.sentimentModel === '' ? provider.model : settings.sentimentModel,
        messages,
      });
      if (text !== '') deps.memory.episode(text);
    },

    describeState() {
      const settings = deps.settings();
      // The model, and whether the request leaves the machine. A user should never have to
      // guess which one they are talking to.
      const entry = providerById(settings.provider);
      const model = entry === undefined ? '' : String(settings[entry.modelSetting]);
      deps.emit({ type: 'provider', model, remote: entry?.kind === 'cloud' });
      emitEmotion(deps.emotion.load());
    },

    cancel() {
      inFlight?.abort();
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

    async send(text: string, images: readonly SendImage[] = []) {
      const asked = text.trim();
      // A second message while she is still answering is dropped rather than queued: the chat
      // window disables its input while a turn runs, so reaching here means something odd.
      if ((asked === '' && images.length === 0) || inFlight !== null) return;

      // Before the provider, before the classifier, before anything that can await: the whole
      // point of the sample is that it is of the moment they asked.
      deps.onSend?.();

      const settings = deps.settings();

      // Before the provider, so that a turn which cannot reach a model has still cost nothing.
      const recalled = deps.memory?.recall(asked) ?? { lines: [], used: [] };

      let provider: Provider;
      try {
        provider = deps.createProvider(settings);
      } catch (err) {
        // No key on the cloud path, and nothing has been said to her yet. Nothing to unwind.
        fail(classifyFailure(err, settings), err, { accepted: false });
        return;
      }

      const controller = new AbortController();
      inFlight = controller;
      // Only asked when there is a picture to send.
      const canSee = images.length === 0 || (await provider.acceptsImages?.(controller.signal)) !== false;
      const before = messages.length;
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
      deps.emit({ type: 'start' });

      // Accumulated so that a cancelled turn can keep what she had already said. History and
      // the transcript on screen have to agree; the user does not see two of them.
      let streamed = '';
      // Which tools ran, so approving the turn can say what was approved (NAV-101).
      const toolsUsed: string[] = [];
      // This turn's ledger, read by the next turn however this one ends: a skill that ran ran.
      const lastTurn = ledger;
      const uses: SkillUse[] = [];
      ledger = uses;
      // The size of the last prompt this turn sent, where the provider says (NAV-149).
      let promptTokens: number | undefined;
      // Set once there is a reply to keep, which is when history may be cut.
      let replied = false;

      try {
        const fastModel = settings.sentimentModel === '' ? provider.model : settings.sentimentModel;
        const appraisal: Appraisal = await classify({ provider, model: fastModel, message: asked, signal: controller.signal });

        const { sentiment } = appraisal;

        // Pre-reply pass: she feels it before she answers, and the tint changes now rather
        // than after the reply lands.
        const pre = deps.emotion.record({ preEval: true, sentiment });
        emitEmotion(pre.state);

        const result = await takeTurn({
          provider,
          registry: deps.registry,
          settings,
          messages,
          contexts,
          emotion: pre.state,
          ...(lastTurn ? { lastTurn } : {}),
          ...(deps.abilities ? { abilities: deps.abilities() } : {}),
          ...(recalled.lines.length > 0 ? { memory: recalled.lines } : {}),
          signal: controller.signal,
          onStats: (stats) => {
            promptTokens = stats.promptEvalCount;
          },
          events: {
            onText: (delta) => {
              streamed += delta;
              deps.emit({ type: 'delta', text: delta });
            },
            onToolStart: (name) => {
              toolsUsed.push(name);
              deps.emit({ type: 'tool', name, state: 'start' });
            },
            onToolEnd: (name, ok, reason) => {
              uses.push({ tool: name, ok, ...(!ok && reason ? { reason } : {}) });
              deps.emit({ type: 'tool', name, state: ok ? 'ok' : 'fail' });
            },
            onAction: (tool, ok) => deps.emit({ type: 'action', tool, ok }),
          },
        });

        if (result.text !== '') messages.push({ role: 'assistant', content: result.text });

        lastShape = {
          tools: toolsUsed,
          // Nothing inspects her text to route (NAV-83); this reads the *user's* message only to
          // record whether looking was their idea, which is a preference she can act on.
          askedToLook: /\b(look|see|screen|screenshot|this|here|cursor)\b/i.test(asked),
          hedged: containsHedging(result.text),
          words: wordsIn(result.text),
        };

        // Marked after the turn rather than at retrieval: an episode that was recalled for a
        // turn that then failed was not, in any useful sense, used.
        if (recalled.used.length > 0) deps.memory?.used(recalled.used);

        const post = deps.emotion.record({
          ...result.outcome,
          // NAV-95: Courage scores on whether she understood what was wanted, and until now
          // `session.ts` handed it a hardcoded true. The appraisal is where a real reading comes
          // from — and when there was no reading, `clear` is the value that changes nothing.
          intentClear: appraisal.clarity === 'clear',
          sentiment,
          sentimentDimensionsApplied: true,
        });
        emitEmotion(post.state);
        if (result.muddled !== undefined) {
          lastShape = null;
          fail('muddled', result.muddled);
        } else if (result.exhausted && result.text === '') {
          lastShape = null;
          fail('out_of_turns', `Stopped after ${DEFAULT_MAX_ITERATIONS} round trips with no reply. Skills tried: ${toolsUsed.join(', ') || 'none'}.`);
        } else {
          deps.emit({ type: 'done', text: result.text, cancelled: false });
        }
        replied = true;
      } catch (err) {
        if (controller.signal.aborted) {
          // Cancelled. The message and however far she got stay in history, because that is
          // what is on screen. The turn is not scored: its outcome would be a reading of an
          // interruption, not of how she did.
          if (streamed !== '') messages.push({ role: 'assistant', content: streamed });
          deps.emit({ type: 'done', text: streamed, cancelled: true });
          replied = true;
        } else {
          // A turn that never reached the model is not a turn. Roll the exchange back so a
          // retry does not send the message twice.
          messages.splice(before);
          // With nothing said and nothing done, the message can simply be sent again.
          fail(classifyFailure(err, settings), err, streamed === '' && toolsUsed.length === 0 ? { accepted: false } : {});
        }
      } finally {
        // After the reply, never before the next request: the slow read a cut costs is then paid
        // while nobody is waiting.
        const cut = replied && trim(overContext(promptTokens, settings.ollamaContext));
        inFlight = null;
        if (cut) deps.onTrim?.();
      }
    },
  };
}
