/**
 * navi-core's runtime (ADR 0002 § 3): one conversation, one turn at a time, every event to every
 * connected surface in an event frame with one in-memory, strictly increasing seq.
 *
 * It does not route on the user's text: a `send` is a turn, whatever it says. The durable log,
 * replay and presence are later tickets (NAV-123, NAV-127, NAV-128); their frames are accepted
 * here and ignored.
 *
 * Tool calls to surfaces (ADR 0002 § 5): `routedTool` makes a tool the model sees whose `run`
 * sends a `call` frame to a surface that offers the needed capability and waits for its `result`.
 * With no such surface the model is told the tool is unavailable, as a plain tool failure.
 *
 * Warm-up (NAV-151): `warmUp` primes a local model, and so do a `wake` query and a query that
 * changes the model or what she is told. A turn that finds one in flight waits for it.
 *
 * Asleep (NAV-156): a failure that stops her thinking puts her to sleep. No message is taken then;
 * the warm-up is the health check, repeated on a backoff and at once on a send, a wake request or a
 * settings change, until it succeeds and `ready` is sent. A hosted provider is never called
 * without a message, so its check is only that it can be set up; the next message is the proof.
 *
 * Resting (fatigue's hard stop, `shared/fatigue.ts`): when the desktop reports critical memory
 * pressure or critical heat and her model runs on this Mac, she sleeps the same way, but her model
 * is unloaded, nothing checks her health, and no wake brings her back: the Mac recovering does.
 * So does too little room (`shared/room.ts`). With less room she first cuts back (no thoughts of
 * her own), then is tired (no reads of her own either, and her model unloaded after each reply).
 *
 * Her model unloaded for any reason (her keep-alive ran out, she unloaded it, Ollama dropped it)
 * shows as asleep (`presence: unloaded`), and its loading again as waking: a message to her
 * warms it first, so the wait looks like waking up and not like a slow answer.
 *
 * Plain Node: no Electron.
 */

import { iconLook, ICON_ASK, ICON_INSTRUCTIONS } from '../prompt/icon.js';
import { randomUUID } from 'node:crypto';
import { createConversation, type ChatEvent, type Conversation, type ConversationDeps } from '../main/conversation.js';
import { createGate, type Gate } from '../main/gate.js';
import type { Tool, ToolResult } from '../agent/tools.js';
import { createWarmer, keepAliveMs, type WarmFailure, type WarmState } from '../agent/warm.js';
import type { ToolSchema } from '../prompt/types.js';
import { classify, isDown, isResting, stateEvent, type FailureKind } from '../shared/failures.js';
import { HARD_STOP_HOLD_MS, modelIsLocal, parseStrain } from '../shared/fatigue.js';
import type { FatigueMeter } from './fatigue.js';
import type { Action, Decision } from '../shared/policy.js';
import { eventFor, type ConnectedDevice, type DraftAnswerFrame, type SendContext, type SendImage, type SurfaceFrame, type WakeArgs, type WireEvent } from '../shared/protocol.js';
import { hasApiKey, providerById } from '../shared/providers.js';
import { relayRequest, RELAY_DEADLINE_MS, SETTINGS_CAPABILITY, SETTINGS_RELAY_QUERY, SETTINGS_TOOL } from '../shared/settings-relay.js';
import { createDesktopSurface } from './desktop-surface.js';
import type { Presence } from './presence/index.js';
import type { Resume, Surface } from './server.js';
import type { DiagnosticsStore } from './stores/diagnostics-store.js';
import type { Noise } from '../shared/babble.js';

/** Sends waiting behind the running turn. A fourth is refused. */
export const MAX_QUEUED = 3;

/** While asleep, the wait before the next health check: this, doubling up to the maximum. */
export const RETRY_FIRST_MS = 5000;
export const RETRY_MAX_MS = 60_000;
/** Failures that can pass by themselves, so waiting is reason enough to try a hosted provider again. */
const PASSING: readonly FailureKind[] = ['model_unreachable', 'model_loading', 'unknown'];

/** How long a surface has to answer a `call`. act_on_ui waits for the user's yes, so it is long. */
export const CALL_DEADLINE_MS = 120_000;

export type RuntimeDeps = Omit<ConversationDeps, 'emit' | 'onSend' | 'onFailure'> & {
  /** Where failures are kept for Settings (NAV-156). */
  diagnostics?: Pick<DiagnosticsStore, 'record'>;
  now?: () => number;
  callDeadlineMs?: number;
  /** Answers a surface's `query` (memory, notes, emotion, last prompt). Throwing becomes a failed reply. */
  /** Called at the start of every turn, after the gate's budget resets. */
  onTurn?: () => void;
  query?: (name: string, args: unknown) => unknown | Promise<unknown>;
  /** Runs before each turn, e.g. to reset the gate's write budget and relaunch failed MCP servers. */
  beginTurn?: () => void | Promise<void>;
  /** Told of the owner's answer to a draft (Send / Edit / Discard). What Send does is core's concern. */
  drafts?: { answer(frame: DraftAnswerFrame): void };
  /** The presence loop: told who interacted, what the desktop is doing and how a remark was answered. */
  presence?: Pick<Presence, 'attach' | 'interacted' | 'activity' | 'respond' | 'reset'>;
  /**
   * Her wish to speak first (`presence/bids.ts`): told what the desktop reports of their attention,
   * and when they turned to her without words (opened her chat, poked her).
   */
  bids?: { attention(report: unknown): void; noticed(): void };
  /** What the desktop reports of the mouse touching her (`presence/touch.ts`). */
  touch?: { felt(report: unknown): void; impact?(report: unknown): void; talked?(heard: string, said: string): Promise<void>; turnEnded?(): void };
  /** 'Delete all data' (clear_logs): clear what core derives from the calendar. */
  onClearLogs?: () => void;
  /** Where a failed warm-up is reported. */
  log?: (line: string) => void;
  /** The fatigue meter: told each minute of the Mac's strain, and says when she must rest. */
  fatigue?: Pick<FatigueMeter, 'minute' | 'stopped' | 'level'>;
  /** What the connected surfaces offer changed: one connected, left, or sent new `caps`. */
  onCapabilities?: () => void;
};

export interface Runtime {
  /** Pass to `createCoreServer` as `onSurface`. */
  onSurface(surface: Surface): Resume;
  /** An event with no turn behind it, such as a reminder coming due. */
  emit(event: ChatEvent | Extract<WireEvent, { type: 'mcp' | 'near' }>): void;
  /** A tool the model can call, run by a connected surface that offers `needs`. Register it. */
  routedTool(schema: ToolSchema, needs: string, deadlineMs?: number): Tool;
  /** Whether a connected surface offers `needs` now. */
  offers(needs: string): boolean;
  /**
   * Asks the surfaces to approve an action (the gate's `confirm`): a `confirm` event, answered by
   * the first surface's `answer` frame. With no surface connected the answer is no.
   */
  confirm(action: Action, decision: Decision): Promise<boolean>;
  /**
   * The one gate every acting tool passes through. Its confirmations are `confirm` events to every
   * surface; the first `answer` wins, and the rest are told with `confirmClosed`.
   */
  gate: Gate;
  /**
   * Primes a local model with the static prompt and tools, or finds a hosted one has no key.
   * Call once the tools are registered.
   */
  warmUp(): void;
  /** True while a surface of kind `desktop` is connected. */
  desktopActive(): boolean;
  /**
   * A turn she starts herself (emotions.md §13), shown on the desktop only. Resolves with what she
   * said: '' when she said nothing, a turn or a message was already in hand, she is asleep, or no
   * desktop is connected.
   */
  think(thought: string, checkIn?: { skill?: string }): Promise<string>;
  /**
   * Time to herself (`presence/play.ts`): `work` runs with her model to itself, as a turn does, and
   * nothing it does is shown or sent. Refused, with null, under the same conditions as `think`.
   * Anything they do toward her (a message, opening her chat, a poke, a touch, a cancel) aborts
   * `work`'s signal at once, so their turn never waits behind a page.
   */
  play<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T | null>;
  /** One short read by her model that is no turn (`Conversation.word`). Null while she is asleep. */
  word(system: string, user: string): Promise<string | null>;
  /** One short read of a picture by her model (`Conversation.picture`). Null while she is asleep or in a turn. */
  picture(system: string, user: string, png: string): Promise<string | null>;
  /** How she holds herself toward their hand, told to the desktop, which is where her body is. */
  stance(stance: 'away' | 'still' | 'closer' | 'push' | 'hit'): void;
  /** A sound she chose to make, told to the desktop, which plays it. */
  sound(noise: Noise): void;
  endSession(): Promise<void>;
  /** The conversation still going, not yet kept: the chat log's first entry. */
  currentSession(): string[];
  /** Every surface connected right now, oldest first. */
  connected(): ConnectedDevice[];
}

interface Queued { text: string; from: string; context?: SendContext; images?: SendImage[] }
interface Pending { surface: Surface; finish(result: ToolResult): void }
interface Relay { surface: Surface; finish(ok: boolean, data: unknown, reason?: string): void }

export function createRuntime(deps: RuntimeDeps): Runtime {
  const now = deps.now ?? Date.now;
  const epoch = randomUUID();
  const surfaces = new Set<Surface>();
  const connectedAt = new Map<Surface, number>();
  const queue: Queued[] = [];
  const capabilities = new Map<Surface, string[]>();
  const pending = new Map<string, Pending>();
  /** Settings asked for from the phone, waiting on the desktop's answer. */
  const relays = new Map<string, Relay>();
  const callDeadlineMs = deps.callDeadlineMs ?? CALL_DEADLINE_MS;
  /** Open confirmations by id; each settles once, with who answered. */
  const confirming = new Map<number, (said: boolean, by: string) => void>();
  let nextConfirmId = 0;
  let turnContext: SendContext = {};
  /** What they said this turn: a desktop that hands her action to Claude passes it on (agent/claude-hands.ts). */
  let turnSaid = '';
  let seq = 0;
  let turn = 0;
  let running = false;
  /** Who sent the message of the turn in hand. */
  let turnFrom = '';
  /** Why she is asleep or waking; null while she can think. */
  let down: FailureKind | null = null;
  /** `modelKey()` as it stood when she last failed, so a change since can be seen. */
  let fellWith = '';
  let retryDelay = RETRY_FIRST_MS;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** A warm-up failed under a waiting turn, so surfaces told `warming` have yet to hear more. */
  let unsettled = false;
  /** When the hard stop last put her to sleep. */
  let restedAt = 0;
  const log = deps.log ?? ((line: string) => console.error(line));

  /** Set while she plays: aborting it stops play (`play`). */
  let playing: AbortController | null = null;
  /** They reached for her: play, if she is playing, stops now. */
  const reached = (): void => playing?.abort();

  /** Set for a turn she started herself: it is shown where they are, and not sent to a phone. */
  let desktopOnly = false;

  const broadcast = (event: WireEvent): void => {
    const frame = { t: 'event' as const, seq: ++seq, at: now(), turn, event };
    for (const s of surfaces) {
      if (desktopOnly && s.hello.surface.kind !== 'desktop') continue;
      s.send({ ...frame, event: eventFor(event, s.hello.v) });
    }
  };

  /** What she last finished saying in a turn, so her body can hear it (`presence/touch.ts`). */
  let lastSaid = '';
  const emit = (event: ChatEvent | Extract<WireEvent, { type: 'mcp' | 'near' }>): void => {
    if (event.type === 'done' && !event.cancelled) lastSaid = event.text;
    // `listening` is the desktop's own mic state, never core's (protocol.ts).
    if (event.type !== 'listening') broadcast(event);
  };

  /** Asks every surface; the first answer wins. Nobody to ask, or nobody answering, is a no. */
  const confirm = (action: Action, decision: Decision): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      if (surfaces.size === 0) return resolve(false);
      const id = nextConfirmId++;
      const settle = (said: boolean, by: string): void => {
        if (!confirming.delete(id)) return;
        clearTimeout(timer);
        broadcast({ type: 'confirmClosed', id, by });
        resolve(said);
      };
      const timer = setTimeout(() => settle(false, 'core'), callDeadlineMs);
      confirming.set(id, settle);
      broadcast({
        type: 'confirm',
        id,
        action: action.name,
        app: action.app ?? action.server ?? '',
        detail: action.detail ?? '',
        reason: decision.reason,
        ...(action.server !== undefined ? { server: action.server, tool: action.name } : {}),
        ...(action.args !== undefined ? { args: action.args } : {}),
      });
    });

  const gate = createGate({
    allowedApps: () => deps.settings().allowedApps.split(',').map((a) => a.trim()).filter((a) => a !== ''),
    confirm,
    now,
  });

  const conversation: Conversation = createConversation({
    ...deps,
    tight: () => room() !== 'full',
    emit: (event) =>
      emit(event.type === 'state' && event.accepted === false ? { ...event, from: turnFrom } : event),
    onFailure: (kind, error) => {
      if (isDown(kind)) fall(kind, error);
      else record(kind, error);
    },
  });

  const warmer = createWarmer({
    settings: deps.settings,
    createProvider: deps.createProvider,
    registry: deps.registry,
    ...(deps.abilities ? { abilities: deps.abilities } : {}),
    // The prefix the turns will send, memory snapshot included (NAV-171).
    memory: () => conversation.snapshot(),
    onState: warmState,
    log: deps.log ?? ((line) => console.error(line)),
    now,
  });

  // ── Her model loaded or not ──────────────────────────────────────────────────────────────
  /** Her local model is known to be out of memory: she looks asleep until it loads again. */
  let unloaded = false;
  let keepAliveTimer: ReturnType<typeof setTimeout> | undefined;
  const local = (): boolean => providerById(deps.settings().provider)?.kind === 'local';
  const room = (): string => deps.fatigue?.level() ?? 'full';

  function markUnloaded(): void {
    clearTimeout(keepAliveTimer);
    warmer.forget();
    if (unloaded || !local()) return;
    unloaded = true;
    log('model: unloaded, she looks asleep until it loads again');
    if (down === null) broadcast({ type: 'presence', state: 'unloaded' });
  }

  /** Her model was just used, so it is loaded: watch for her keep-alive running out. */
  function markUsed(): void {
    if (unloaded) {
      unloaded = false;
      if (down === null) broadcast({ type: 'presence', state: 'ready' });
    }
    clearTimeout(keepAliveTimer);
    if (!local()) return;
    const keep = keepAliveMs(deps.settings().ollamaKeepAlive);
    if (!Number.isFinite(keep)) return;
    keepAliveTimer = setTimeout(() => {
      if (!running && warmer.inFlight() === null && !warmer.loaded()) markUnloaded();
    }, keep + 2000);
    keepAliveTimer.unref?.();
  }

  function record(kind: FailureKind, error: unknown, settings = deps.settings()): void {
    deps.diagnostics?.record({ at: now(), kind, error }, settings);
  }

  /** Tells every surface how she is, and which message, if any, was not taken. */
  function tell(kind: FailureKind, refused?: { from: string }): void {
    const event = stateEvent(kind, refused ? { accepted: false, from: refused.from } : {});
    if (event) broadcast(event);
  }

  /** The model, with the key that unlocks it: what has to change for a failure to be worth retrying. */
  function modelKey(): string {
    const settings = deps.settings();
    const keySetting = providerById(settings.provider)?.keySetting;
    return JSON.stringify([warmer.key(), keySetting ? settings[keySetting] : '']);
  }

  /**
   * She cannot think. Sets up the next health check, and says whether this is news: a repeat of
   * the same kind is not recorded again, or a night with Ollama closed would fill the list.
   */
  function fall(kind: FailureKind, error: unknown, settings = deps.settings()): boolean {
    // Resting already: a failure meanwhile (a turn that was in hand) must not start health checks.
    if (down !== null && isResting(down)) return false;
    const news = down !== kind;
    if (down === null) retryDelay = RETRY_FIRST_MS;
    if (news) record(kind, error, settings);
    down = kind;
    fellWith = modelKey();
    retryLater();
    return news;
  }

  function rise(): void {
    clearTimeout(retryTimer);
    down = null;
    broadcast({ type: 'presence', state: 'ready' });
    // Awake again, but with her model still unloaded she looks asleep until it loads.
    if (unloaded) broadcast({ type: 'presence', state: 'unloaded' });
  }

  /** Gives the memory her model holds back to the Mac. Never while a turn is using it. */
  async function unload(): Promise<void> {
    if (running) return;
    try {
      const provider = deps.createProvider(deps.settings());
      if (!provider.unload) return;
      await provider.unload();
      markUnloaded();
    } catch (err) {
      log(`fatigue: could not unload her model: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** The hard stop: she sleeps and her model is unloaded, until the Mac recovers. */
  function rest(kind: 'short_of_memory' | 'too_hot' | 'no_room'): void {
    if (down !== null && isResting(down)) {
      // Still strained, or strained another way: the sleep goes on from now.
      restedAt = now();
      down = kind;
      void unload();
      return;
    }
    clearTimeout(retryTimer);
    down = kind;
    restedAt = now();
    record(kind, new Error(kind === 'too_hot'
      ? 'macOS reported critical heat; her model was unloaded.'
      : kind === 'no_room'
        ? 'Other apps left her too little of the Mac; her model was unloaded.'
        : 'macOS reported critical memory pressure; her model was unloaded.'));
    deps.fatigue?.stopped();
    log(`fatigue: hard stop (${kind}), she sleeps and her model is unloaded`);
    // A turn in hand finishes what she is saying first; its end tells and unloads (`afterTurn`).
    if (running) return;
    tell(kind);
    void unload();
  }

  /** A turn ended while she was lying down to rest: she sleeps now. Tired, her model goes. */
  function afterTurn(): void {
    if (down === null && room() === 'tired' && local()) {
      void unload();
      return;
    }
    if (down === null || !isResting(down)) return;
    tell(down);
    void unload();
  }

  /** One minute of the Mac's strain, from the desktop. */
  function strained(report: unknown): void {
    const parsed = parseStrain(report);
    if (parsed === null || !deps.fatigue) return;
    const was = deps.fatigue.level();
    const stop = deps.fatigue.minute(parsed);
    // Unloading Ollama on another computer would give this Mac nothing back.
    const here = modelIsLocal(deps.settings());
    if (stop !== null && here) return rest(stop);
    // Ollama says her model is not in memory: whoever unloaded it, she looks asleep.
    if (here && parsed.modelMb === 0 && !running && warmer.inFlight() === null) markUnloaded();
    const level = deps.fatigue.level();
    if (level !== was) broadcast({ type: 'room', level });
    // Just got tired: her model goes now, not only after her next reply.
    if (here && down === null && was !== 'tired' && deps.fatigue.level() === 'tired' && !running) void unload();
    if (down !== null && isResting(down) && (!here || now() - restedAt >= HARD_STOP_HOLD_MS)) {
      log('fatigue: the Mac recovered, she can wake');
      rise();
    }
  }

  function retryLater(): void {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
      check();
    }, retryDelay);
    // A pending check is no reason to keep a stopping process alive.
    retryTimer.unref?.();
  }

  /** One health check, now. `asked` is the owner's "Wake her". Does nothing while she is awake. */
  function check(asked = false): void {
    // Resting is not a failure to look into: only the Mac recovering ends it.
    if (down === null || isResting(down)) return;
    clearTimeout(retryTimer);
    const settings = deps.settings();
    if (providerById(settings.provider)?.kind === 'local') {
      // `warmState` hears how it went. None starts while turns are in hand: try again later.
      warmer.request();
      if (!warmer.inFlight()) retryLater();
      return;
    }
    try {
      if (!hasApiKey(settings, settings.provider)) throw new Error('No API key is set.');
      deps.createProvider(settings);
    } catch (err) {
      const kind = classify(err, settings);
      if (fall(kind, err)) tell(kind);
      return;
    }
    // A refused key or a missing model stays so until the settings change or the owner says otherwise.
    if (asked || PASSING.includes(down) || modelKey() !== fellWith) rise();
    else retryLater();
  }

  function warmState(state: WarmState, failed?: WarmFailure): void {
    // A warm-up that was already running when she lay down to rest changes nothing.
    if (down !== null && isResting(down)) return;
    if (state === 'warming') {
      // A check made while asleep stays quiet: she looks asleep until it works.
      if (down === null) broadcast({ type: 'presence', state });
    } else if (!failed) {
      unloaded = false;
      markUsed();
      if (down === null) broadcast({ type: 'presence', state });
      else rise();
    } else if (abandonWait) {
      // The waiting turn is about to find out for itself, and reports what it finds.
      unsettled = true;
    } else {
      const kind = classify(failed.error, failed.settings);
      if (fall(kind, failed.error, failed.settings)) tell(kind);
    }
  }

  /** The model or what she is told may have changed: warm it, or see that there is a key at all. */
  function prime(): void {
    if (down !== null) return check();
    const settings = deps.settings();
    // Not part-way through a reply: that turn is still using the model it began with.
    if (!running && providerById(settings.provider)?.kind === 'cloud' && !hasApiKey(settings, settings.provider)) {
      if (fall('no_key', new Error('No API key is set.'))) tell('no_key');
      return;
    }
    warmer.request();
  }
  /** Set while a turn waits on a warm-up: drops that turn. */
  let abandonWait: (() => void) | null = null;

  /** False if the user cancelled while the turn was waiting. The warm-up carries on. */
  const afterWarmUp = (warming: Promise<void>): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      abandonWait = () => resolve(false);
      void warming.then(() => resolve(true));
    }).finally(() => { abandonWait = null; });

  async function drain(): Promise<void> {
    if (running) return;
    running = true;
    warmer.turnsStarted();
    for (let next = queue.shift(); next; next = queue.shift()) {
      // She fell asleep on an earlier message: the ones behind it go back unsent.
      if (down !== null) {
        tell(down, { from: next.from });
        continue;
      }
      turn++;
      turnFrom = next.from;
      turnContext = next.context ?? {};
      turnSaid = next.text;
      broadcast({ type: 'user', text: next.text, from: next.from });
      gate.beginTurn();
      deps.onTurn?.();
      try {
        // Only a warm-up that has started: the turn would otherwise read the same prefix twice.
        const warming = warmer.inFlight();
        if (warming && !(await afterWarmUp(warming))) {
          emit({ type: 'done', text: '', cancelled: true });
          continue;
        }
        await deps.beginTurn?.();
        warmer.turnSending();
        lastSaid = '';
        await conversation.send(next.text, next.images);
        warmer.turnFinished();
        markUsed();
        // A word with them can change how she holds herself after a touch. Not awaited: her
        // next turn does not wait on her body.
        if (lastSaid !== '') void deps.touch?.talked?.(next.text, lastSaid);
        if (unsettled && down === null) broadcast({ type: 'presence', state: 'ready' });
      } catch (err) {
        const kind = classify(err, deps.settings());
        if (fall(kind, err) || down === kind) tell(kind);
      } finally {
        unsettled = false;
      }
    }
    running = false;
    warmer.turnsDone();
    afterTurn();
    // Her turns move how she feels: what a blow would get out of her is read again, now the
    // model is free.
    deps.touch?.turnEnded?.();
  }

  async function think(thought: string, checkIn?: { skill?: string }): Promise<string> {
    if (running || queue.length > 0 || down !== null || warmer.inFlight() !== null) return '';
    // Cutting back, she has no words of her own: they would take room the Mac does not have.
    if (room() !== 'full') return '';
    if (![...surfaces].some((s) => s.hello.surface.kind === 'desktop')) return '';
    running = true;
    warmer.turnsStarted();
    turn++;
    turnFrom = 'navi';
    turnContext = {};
    turnSaid = '';
    desktopOnly = true;
    gate.beginTurn();
    deps.onTurn?.();
    try {
      await deps.beginTurn?.();
      warmer.turnSending();
      const said = await conversation.think(thought, checkIn);
      warmer.turnFinished();
      markUsed();
      return said;
    } catch {
      // Nobody was waiting: a thought that fails is one she did not have.
      return '';
    } finally {
      desktopOnly = false;
      running = false;
      warmer.turnsDone();
      afterTurn();
      // Anything they sent while she was speaking is answered next.
      if (queue.length > 0) void drain();
      else deps.touch?.turnEnded?.();
    }
  }

  async function play<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
    if (running || queue.length > 0 || down !== null || warmer.inFlight() !== null) return null;
    if (![...surfaces].some((s) => s.hello.surface.kind === 'desktop')) return null;
    running = true;
    const controller = new AbortController();
    playing = controller;
    warmer.turnsStarted();
    try {
      await deps.beginTurn?.();
      warmer.turnSending();
      const out = await work(controller.signal);
      warmer.turnFinished();
      markUsed();
      return out;
    } finally {
      playing = null;
      running = false;
      warmer.turnsDone();
      afterTurn();
      // What they sent while she was reading is answered now.
      if (queue.length > 0) void drain();
    }
  }

  function send(text: string, from: string, context?: SendContext, images?: SendImage[]): void {
    reached();
    if (down !== null) {
      // Not answered and not kept here: the surface holds on to it, and she tries to wake.
      tell(down, { from });
      check();
      return;
    }
    if (queue.length >= MAX_QUEUED) {
      tell('busy', { from });
      return;
    }
    queue.push({ text, from, ...(context ? { context } : {}), ...(images ? { images } : {}) });
    // Her model is out of memory: load it first, so she is seen waking rather than slow to answer.
    if (!running && local() && unloaded) warmer.requestIfIdle();
    void drain();
  }

  function handle(surface: Surface, frame: SurfaceFrame): void {
    switch (frame.t) {
      case 'send':
        if (surface.hello.surface.kind !== 'android') deps.presence?.interacted(surface.hello.surface.kind);
        return send(frame.text, surface.hello.surface.id, frame.context, frame.images);
      case 'draft_answer': deps.drafts?.answer(frame); return;
      case 'caps': capabilities.set(surface, frame.capabilities); capabilitiesChanged(); return;
      case 'result': {
        const relay = relays.get(frame.callId);
        if (relay) {
          if (relay.surface === surface) relay.finish(frame.ok, frame.data, frame.reason);
          return;
        }
        const call = pending.get(frame.callId);
        if (call?.surface !== surface) return;
        const data = frame.data !== null && typeof frame.data === 'object' ? (frame.data as Partial<ToolResult>) : {};
        call.finish(frame.ok
          ? { ...data, content: typeof data.content === 'string' ? data.content : '' }
          : { content: frame.reason ?? 'The tool failed.', isError: true });
        return;
      }
      case 'query': return void answerQuery(surface, frame.id, frame.name, frame.args);
      case 'answer': return void confirming.get(frame.id)?.(frame.yes, surface.hello.surface.id);
      case 'cancel':
        reached();
        if (frame.halt === true) gate.stop();
        abandonWait?.();
        return conversation.cancel();
      case 'feedback': conversation.approve(frame.up); return;
      case 'remark_action':
        if (frame.id !== undefined) deps.presence?.respond(frame.id, frame.action);
        return;
      case 'activity':
        if (surface.hello.surface.kind === 'desktop') void deps.presence?.activity(frame.event);
        return;
      case 'clear_logs':
        deps.presence?.reset();
        deps.onClearLogs?.();
        return;
      // ack, presence: later tickets.
      default: return;
    }
  }

  /** Never alongside a turn of hers: it would wait in the same model's queue and slow her answer. */
  const picture = (system: string, user: string, png: string): Promise<string | null> =>
    down !== null || conversation.busy() || !ownReads() ? Promise.resolve(null) : conversation.picture(system, user, png).then(used);

  /** Tired or asleep, nothing of her own reaches her model. */
  const ownReads = (): boolean => room() === 'full' || room() === 'cutBack';
  /** A read of her own came back: her model is loaded. */
  const used = <T>(out: T): T => {
    if (out !== null) markUsed();
    return out;
  };

  async function answerQuery(surface: Surface, id: number, name: string, args: unknown): Promise<void> {
    try {
      if (name === 'wake') {
        // Opening her chat or poking her is turning to her: it stops play, and answers whatever
        // she said first.
        const reason = (args as Partial<WakeArgs> | null | undefined)?.reason;
        if (reason === 'chat' || reason === 'poke') reached();
        wake(args);
        if (reason === 'chat' || reason === 'poke') deps.bids?.noticed();
        surface.send({ t: 'reply', id, ok: true });
        return;
      }
      // What the desktop sees of their attention. A query, like `wake`, so an older core refuses it.
      if (name === 'attention') {
        if (surface.hello.surface.kind === 'desktop') deps.bids?.attention(args);
        surface.send({ t: 'reply', id, ok: true });
        return;
      }
      // What an icon looks like (`prompt/icon.ts`): the desktop has the picture, core has her model.
      if (name === 'describe_icon') {
        const png = (args as { png?: unknown } | null | undefined)?.png;
        const look = surface.hello.surface.kind === 'desktop' && typeof png === 'string' && png.length < 400_000
          ? iconLook(await picture(ICON_INSTRUCTIONS, ICON_ASK, png))
          : null;
        surface.send({ t: 'reply', id, ok: true, data: { look } });
        return;
      }
      // The Mac's strain, once a minute (`main/strain.ts`). Only the desktop knows it.
      if (name === 'strain') {
        if (surface.hello.surface.kind === 'desktop') strained(args);
        surface.send({ t: 'reply', id, ok: true });
        return;
      }
      // The pointer has just landed on her, before the touch has a name: her reflex sound.
      if (name === 'impact') {
        if (surface.hello.surface.kind === 'desktop') deps.touch?.impact?.(args);
        surface.send({ t: 'reply', id, ok: true });
        return;
      }
      // The mouse touched her. Her body is on the desktop, so only the desktop can say so.
      if (name === 'touch') {
        if (surface.hello.surface.kind === 'desktop') {
          reached();
          deps.touch?.felt(args);
        }
        surface.send({ t: 'reply', id, ok: true });
        return;
      }
      // The phone's Settings: the desktop that owns them answers, with its own window's handler.
      if (name === SETTINGS_RELAY_QUERY) {
        const data = await relayToDesktop(args);
        surface.send({ t: 'reply', id, ok: true, data });
        return;
      }
      if (!deps.query) throw new Error('This core answers no queries.');
      const before = modelKey();
      const data = await deps.query(name, args);
      if (modelKey() !== before) prime();
      surface.send({ t: 'reply', id, ok: true, data });
    } catch (err) {
      surface.send({ t: 'reply', id, ok: false, reason: err instanceof Error ? err.message : String(err) });
    }
  }

  function relayToDesktop(args: unknown): Promise<unknown> {
    const request = relayRequest(args);
    if (!request) return Promise.reject(new Error('That setting cannot be changed from here.'));
    const target = [...surfaces].find((s) => s.hello.surface.kind === 'desktop' && capabilities.get(s)?.includes(SETTINGS_CAPABILITY));
    if (!target) return Promise.reject(new Error('Her settings live on your Mac, and it isn’t connected right now.'));
    return new Promise((resolve, reject) => {
      const callId = randomUUID();
      const finish = (ok: boolean, data: unknown, reason?: string): void => {
        clearTimeout(timer);
        relays.delete(callId);
        if (ok) resolve(data);
        else reject(new Error(reason ?? 'The Mac could not do that.'));
      };
      const timer = setTimeout(() => finish(false, undefined, 'The Mac did not answer in time.'), RELAY_DEADLINE_MS);
      relays.set(callId, { surface: target, finish });
      target.send({ t: 'call', callId, tool: SETTINGS_TOOL, args: request, needs: SETTINGS_CAPABILITY, context: {}, deadlineMs: RELAY_DEADLINE_MS });
    });
  }

  function wake(args: unknown): void {
    const reason = (args as Partial<WakeArgs> | null | undefined)?.reason;
    if (reason !== 'resume' && reason !== 'chat' && reason !== 'poke' && reason !== 'user') {
      throw new Error('wake needs a reason of resume, chat, poke or user.');
    }
    if (down !== null) check(reason === 'user');
    else if (reason === 'resume' || reason === 'user') warmer.request();
    else warmer.requestIfIdle();
  }

  function capabilitiesChanged(): void {
    try { deps.onCapabilities?.(); } catch (err) { deps.log?.(`capabilities: ${err instanceof Error ? err.message : String(err)}`); }
  }

  function routedTool(schema: ToolSchema, needs: string, deadlineMs = callDeadlineMs): Tool {
    const name = schema.name;
    return {
      schema,
      run(args) {
        const target = [...surfaces].find((s) => capabilities.get(s)?.includes(needs));
        if (!target) {
          return Promise.resolve({
            content: `${name} is unavailable: the desktop isn't connected, so nothing was done.`,
            isError: true,
          });
        }
        return new Promise<ToolResult>((resolve) => {
          const callId = randomUUID();
          const finish = (result: ToolResult): void => {
            clearTimeout(timer);
            pending.delete(callId);
            resolve(result);
          };
          const timer = setTimeout(
            () => finish({ content: `${name} is unavailable: the desktop did not answer in time.`, isError: true }),
            deadlineMs,
          );
          pending.set(callId, { surface: target, finish });
          target.send({ t: 'call', callId, tool: name, args, needs, context: { ...turnContext, turn, said: turnSaid }, deadlineMs });
        });
      },
    };
  }

  return {
    onSurface(surface) {
      surfaces.add(surface);
      connectedAt.set(surface, now());
      capabilities.set(surface, [...surface.hello.capabilities]);
      capabilitiesChanged();
      surface.onFrame((frame) => handle(surface, frame));
      const detach = surface.hello.surface.kind === 'desktop' ? deps.presence?.attach(createDesktopSurface(surface)) : undefined;
      surface.onClose(() => {
        detach?.();
        surfaces.delete(surface);
        connectedAt.delete(surface);
        capabilities.delete(surface);
        capabilitiesChanged();
        if (surfaces.size === 0) for (const settle of [...confirming.values()]) settle(false, 'core');
        for (const call of [...pending.values()]) {
          if (call.surface === surface) call.finish({ content: 'The desktop disconnected before it answered.', isError: true });
        }
        for (const relay of [...relays.values()]) {
          if (relay.surface === surface) relay.finish(false, undefined, 'The Mac disconnected before it answered.');
        }
      });
      // One that connects part-way through a warm-up missed the start.
      const midWarmUp = warmer.inFlight() !== null;
      // After hello_ok, which the server sends as soon as this returns.
      queueMicrotask(() => {
        conversation.describeState();
        if (down !== null) tell(down);
        else if (midWarmUp && warmer.inFlight()) broadcast({ type: 'presence', state: 'warming' });
        else if (unloaded) broadcast({ type: 'presence', state: 'unloaded' });
        if (room() !== 'full') broadcast({ type: 'room', level: deps.fatigue!.level() });
      });
      return { epoch, head: seq, resume: 'snapshot' };
    },
    emit,
    routedTool,
    offers: (needs) => [...capabilities.values()].some((list) => list.includes(needs)),
    confirm,
    gate,
    warmUp: prime,
    connected: () => [...surfaces].map((s) => ({
      kind: s.hello.surface.kind, id: s.hello.surface.id, address: s.address, since: connectedAt.get(s) ?? 0,
    })),
    desktopActive: () => [...surfaces].some((s) => s.hello.surface.kind === 'desktop'),
    think,
    play,
    word: (system, user) => (down !== null || !ownReads() ? Promise.resolve(null) : conversation.word(system, user).then(used)),
    picture,
    stance(stance) {
      const frame = { t: 'event' as const, seq: ++seq, at: now(), turn, event: { type: 'stance' as const, stance } };
      for (const s of surfaces) if (s.hello.surface.kind === 'desktop') s.send(frame);
    },
    sound(noise) {
      const frame = { t: 'event' as const, seq: ++seq, at: now(), turn, event: { type: 'sound' as const, ...noise } };
      for (const s of surfaces) if (s.hello.surface.kind === 'desktop') s.send(frame);
    },
    endSession: () => conversation.endSession(),
    currentSession: () => conversation.current(),
  };
}
