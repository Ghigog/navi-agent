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
 * Plain Node: no Electron.
 */

import { randomUUID } from 'node:crypto';
import { createConversation, type ChatEvent, type Conversation, type ConversationDeps } from '../main/conversation.js';
import { createGate, type Gate } from '../main/gate.js';
import type { Tool, ToolResult } from '../agent/tools.js';
import { createWarmer } from '../agent/warm.js';
import type { ToolSchema } from '../prompt/types.js';
import type { Action, Decision } from '../shared/policy.js';
import type { DraftAnswerFrame, SendContext, SendImage, SurfaceFrame, WakeArgs, WireEvent } from '../shared/protocol.js';
import { createDesktopSurface } from './desktop-surface.js';
import type { Presence } from './presence/index.js';
import type { Resume, Surface } from './server.js';

/** Sends waiting behind the running turn. A fourth is refused. */
export const MAX_QUEUED = 3;
export const BUSY_MESSAGE = "I'm still busy";

/** How long a surface has to answer a `call`. act_on_ui waits for the user's yes, so it is long. */
export const CALL_DEADLINE_MS = 120_000;

export type RuntimeDeps = Omit<ConversationDeps, 'emit' | 'onSend'> & {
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
  /** 'Delete all data' (clear_logs): clear what core derives from the calendar. */
  onClearLogs?: () => void;
  /** Where a failed warm-up is reported. */
  log?: (line: string) => void;
};

export interface Runtime {
  /** Pass to `createCoreServer` as `onSurface`. */
  onSurface(surface: Surface): Resume;
  /** An event with no turn behind it, such as a reminder coming due. */
  emit(event: ChatEvent | Extract<WireEvent, { type: 'mcp' }>): void;
  /** A tool the model can call, run by a connected surface that offers `needs`. Register it. */
  routedTool(schema: ToolSchema, needs: string): Tool;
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
  /** Primes a local model with the static prompt and tools. Call once the tools are registered. */
  warmUp(): void;
  /** True while a surface of kind `desktop` is connected. */
  desktopActive(): boolean;
  endSession(): Promise<void>;
}

interface Queued { text: string; from: string; context?: SendContext; images?: SendImage[] }
interface Pending { surface: Surface; finish(result: ToolResult): void }

export function createRuntime(deps: RuntimeDeps): Runtime {
  const now = deps.now ?? Date.now;
  const epoch = randomUUID();
  const surfaces = new Set<Surface>();
  const queue: Queued[] = [];
  const capabilities = new Map<Surface, string[]>();
  const pending = new Map<string, Pending>();
  const callDeadlineMs = deps.callDeadlineMs ?? CALL_DEADLINE_MS;
  /** Open confirmations by id; each settles once, with who answered. */
  const confirming = new Map<number, (said: boolean, by: string) => void>();
  let nextConfirmId = 0;
  let turnContext: SendContext = {};
  let seq = 0;
  let turn = 0;
  let running = false;

  const broadcast = (event: WireEvent): void => {
    const frame = { t: 'event' as const, seq: ++seq, at: now(), turn, event };
    for (const s of surfaces) s.send(frame);
  };

  const emit = (event: ChatEvent | Extract<WireEvent, { type: 'mcp' }>): void => {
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

  const conversation: Conversation = createConversation({ ...deps, emit });

  const warmer = createWarmer({
    settings: deps.settings,
    createProvider: deps.createProvider,
    registry: deps.registry,
    onState: (state) => broadcast({ type: 'presence', state }),
    log: deps.log ?? ((line) => console.error(line)),
    now,
  });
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
      turn++;
      turnContext = next.context ?? {};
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
        await conversation.send(next.text, next.images);
        warmer.turnFinished();
      } catch (err) {
        emit({ type: 'error', message: err instanceof Error ? err.message : String(err) });
      }
    }
    running = false;
    warmer.turnsDone();
  }

  function send(text: string, from: string, context?: SendContext, images?: SendImage[]): void {
    if (queue.length >= MAX_QUEUED) {
      emit({ type: 'error', message: BUSY_MESSAGE });
      return;
    }
    queue.push({ text, from, ...(context ? { context } : {}), ...(images ? { images } : {}) });
    void drain();
  }

  function handle(surface: Surface, frame: SurfaceFrame): void {
    switch (frame.t) {
      case 'send':
        if (surface.hello.surface.kind !== 'android') deps.presence?.interacted(surface.hello.surface.kind);
        return send(frame.text, surface.hello.surface.id, frame.context, frame.images);
      case 'draft_answer': deps.drafts?.answer(frame); return;
      case 'caps': capabilities.set(surface, frame.capabilities); return;
      case 'result': {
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
        if (frame.halt === true) gate.halt();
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

  async function answerQuery(surface: Surface, id: number, name: string, args: unknown): Promise<void> {
    try {
      if (name === 'wake') {
        wake(args);
        surface.send({ t: 'reply', id, ok: true });
        return;
      }
      if (!deps.query) throw new Error('This core answers no queries.');
      const before = warmer.key();
      const data = await deps.query(name, args);
      if (warmer.key() !== before) warmer.request();
      surface.send({ t: 'reply', id, ok: true, data });
    } catch (err) {
      surface.send({ t: 'reply', id, ok: false, reason: err instanceof Error ? err.message : String(err) });
    }
  }

  function wake(args: unknown): void {
    const reason = (args as Partial<WakeArgs> | null | undefined)?.reason;
    if (reason === 'resume') warmer.request();
    else if (reason === 'chat') warmer.requestIfIdle();
    else throw new Error('wake needs a reason of resume or chat.');
  }

  function routedTool(schema: ToolSchema, needs: string): Tool {
    const name = schema.name;
    return {
      schema,
      run(args) {
        const target = [...surfaces].find((s) => capabilities.get(s)?.includes(needs));
        if (!target) {
          return Promise.resolve({
            content: `${name} is unavailable: the desktop isn't connected. ` +
              'Tell the user plainly that you cannot do that at the moment; do not pretend you did.',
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
            callDeadlineMs,
          );
          pending.set(callId, { surface: target, finish });
          target.send({ t: 'call', callId, tool: name, args, needs, context: { ...turnContext, turn }, deadlineMs: callDeadlineMs });
        });
      },
    };
  }

  return {
    onSurface(surface) {
      surfaces.add(surface);
      capabilities.set(surface, [...surface.hello.capabilities]);
      surface.onFrame((frame) => handle(surface, frame));
      const detach = surface.hello.surface.kind === 'desktop' ? deps.presence?.attach(createDesktopSurface(surface)) : undefined;
      surface.onClose(() => {
        detach?.();
        surfaces.delete(surface);
        capabilities.delete(surface);
        if (surfaces.size === 0) for (const settle of [...confirming.values()]) settle(false, 'core');
        for (const call of [...pending.values()]) {
          if (call.surface === surface) call.finish({ content: 'The desktop disconnected before it answered.', isError: true });
        }
      });
      // One that connects part-way through a warm-up missed the start.
      const midWarmUp = warmer.inFlight() !== null;
      // After hello_ok, which the server sends as soon as this returns.
      queueMicrotask(() => {
        conversation.describeState();
        if (midWarmUp && warmer.inFlight()) broadcast({ type: 'presence', state: 'warming' });
      });
      return { epoch, head: seq, resume: 'snapshot' };
    },
    emit,
    routedTool,
    confirm,
    gate,
    warmUp: () => warmer.request(),
    desktopActive: () => [...surfaces].some((s) => s.hello.surface.kind === 'desktop'),
    endSession: () => conversation.endSession(),
  };
}
