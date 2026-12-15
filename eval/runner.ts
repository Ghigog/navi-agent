/**
 * Drives turns through `takeTurn`, the app's own path from message to reply, and writes down what
 * the model did on the way (NAV-152). It takes any provider, so tests run it with a fake one.
 *
 * Not made: the mood-reading call `conversation.ts` sends before each reply.
 */

import type { ChatCompletionMessageParam, Provider, StreamRequest, StreamStats } from '../src/agent/client.js';
import { takeTurn, type TurnContexts } from '../src/agent/session.js';
import type { ToolRegistry } from '../src/agent/tools.js';
import type { Ability } from '../src/shared/abilities.js';
import { coerceState, makeState, type EmotionState } from '../src/shared/emotion.js';
import { noticeBody, restlessBody } from '../src/prompt/thought.js';
import { touchBody, type Felt } from '../src/prompt/touch.js';
import type { ModelCall, OfferedTool, RoundTiming } from '../src/shared/eval-score.js';
import type { EmotionSnapshot } from '../src/prompt/types.js';
import type { Settings } from '../src/shared/settings.js';
import type { ConversationFile, EvalCase } from './schema.js';
import { goalLine, type Goals } from '../src/shared/goals.js';
import { inFrontLine } from '../src/shared/in-front.js';
import { caseGoals } from './registry.js';

/** A fixed moment, so the time line of the prompt is the same from run to run. */
export const NOW = new Date(2026, 10, 30, 10, 0, 0);

export interface Round extends RoundTiming {
  text: string;
  calls: ModelCall[];
}

export interface Turn {
  reply: string;
  rounds: Round[];
  calls: ModelCall[];
  /** From calling `takeTurn` to the model's first text or tool call. */
  ttftMs: number | null;
  /** The system prompt and tools of the first request, for the record. */
  system: string;
  tools: OfferedTool[];
  /** Every tool offered in any round: some (act_on_ui) are offered only after a look. */
  offeredNames: string[];
  exhausted: boolean;
  /** Why the turn ended early, when it did. The rest is what had arrived by then. */
  error?: string;
}

export interface Harness {
  provider: Provider;
  registry: ToolRegistry;
  settings: Settings;
  /** Longest a single turn may take. */
  timeoutMs?: number;
  /** Milliseconds, monotonic. */
  clock?: () => number;
  /** The registry for a case with a goal in hand (NAV-166): the step tools are offered then. */
  goalRegistry?: (goals: Goals, results?: Readonly<Record<string, string | readonly string[]>>) => ToolRegistry;
  /** What she is told she cannot do (NAV-167), as the app would tell her; none when absent. */
  abilities?: readonly Ability[];
  /** The registry for a case with canned results of its own (NAV-174). */
  withResults?: (results: Readonly<Record<string, string | readonly string[]>>) => ToolRegistry;
  /** The registry for a case with the Mac's Mail, Calendar and Messages connected. */
  withMac?: (results: Readonly<Record<string, string | readonly string[]>>) => ToolRegistry;
  /**
   * As a new request in the app (emotions.md §4.3, "Skills she checks"): on a case that expects a
   * skill, she is asked to check after settled actions.
   */
  checking?: boolean;
}

const ms = (nanoseconds: number | undefined): number | null =>
  nanoseconds === undefined ? null : nanoseconds / 1e6;

export interface TurnInput {
  messages: ChatCompletionMessageParam[];
  contexts?: TurnContexts;
  emotion?: EmotionSnapshot;
  now?: Date;
  /** The goal in hand as her one-line block (NAV-166). */
  goal?: string;
  /** Her memory snapshot for the session (NAV-171). */
  memory?: string;
  /** Time apart, for her per-turn block (`shared/apart.ts`). */
  apart?: string;
  /** What is in front of them, as her block carries it (`shared/in-front.ts`). */
  inFront?: string;
  /** The behaviour line for her per-turn block (`prompt/behaviour.ts`). */
  behaviour?: string;
  /** She asks after settled actions (`checkAfter`). */
  checkAfter?: boolean;
  registry?: ToolRegistry;
}

export async function runTurn(harness: Harness, input: TurnInput): Promise<Turn> {
  const clock = harness.clock ?? ((): number => performance.now());
  const rounds: Round[] = [];
  let system = '';
  let tools: OfferedTool[] = [];
  const offeredNames = new Set<string>();
  let ttftMs: number | null = null;
  let streamed = '';
  let started = 0;

  const inner = harness.provider;
  // Spread keeps `acceptsImages`, which decides which tools are offered.
  const provider: Provider = {
    ...inner,
    async *stream(req: StreamRequest) {
      if (rounds.length === 0) {
        system = req.system;
        tools = req.tools;
      }
      for (const t of req.tools ?? []) offeredNames.add(t.name);
      const sent = clock();
      let stats: StreamStats = {};
      const calls = new Map<number, ModelCall>();
      const round: Round = {
        text: '', calls: [], firstOutputMs: null, totalMs: 0,
        promptTokens: null, promptReadMs: null, loadMs: null, outputTokens: null,
      };
      rounds.push(round);
      try {
        for await (const ev of inner.stream({ ...req, onStats: (s) => { stats = s; req.onStats?.(s); } })) {
          const at = clock();
          round.firstOutputMs ??= at - sent;
          ttftMs ??= at - started;
          if (ev.type === 'text') {
            round.text += ev.text;
          } else {
            const call = calls.get(ev.index) ?? { name: '', args: '' };
            calls.set(ev.index, { name: ev.name ?? call.name, args: call.args + ev.argsDelta });
          }
          yield ev;
        }
      } finally {
        round.totalMs = clock() - sent;
        round.calls = [...calls.entries()].sort(([a], [b]) => a - b).map(([, c]) => c);
        round.promptTokens = stats.promptEvalCount ?? null;
        round.promptReadMs = ms(stats.promptEvalDuration);
        round.loadMs = ms(stats.loadDuration);
        round.outputTokens = stats.evalCount ?? null;
      }
    },
  };

  const done = (reply: string, exhausted: boolean): Turn => ({
    reply, rounds, calls: rounds.flatMap((r) => r.calls), ttftMs, system, tools, offeredNames: [...offeredNames], exhausted,
  });

  started = clock();
  try {
    const result = await takeTurn({
      provider,
      registry: input.registry ?? harness.registry,
      settings: harness.settings,
      messages: input.messages,
      ...(input.goal ? { goal: input.goal } : {}),
      // All three High with nothing missing, so a case is about the request and not her mood.
      emotion: input.emotion ?? makeState(),
      now: input.now ?? NOW,
      ...(input.contexts ? { contexts: input.contexts } : {}),
      ...(input.memory ? { memory: input.memory } : {}),
      ...(input.apart ? { apart: input.apart } : {}),
      ...(input.inFront ? { inFront: input.inFront } : {}),
      ...(input.behaviour ? { behaviour: input.behaviour } : {}),
      ...(input.checkAfter ? { checkAfter: true } : {}),
      ...(harness.abilities ? { abilities: harness.abilities } : {}),
      ...(harness.timeoutMs ? { signal: AbortSignal.timeout(harness.timeoutMs) } : {}),
      events: { onText: (delta) => { streamed += delta; } },
    });
    return done(result.text, result.exhausted);
  } catch (err) {
    return { ...done(streamed, false), error: err instanceof Error ? err.message : String(err) };
  }
}

/** Her state for a case: all three High and an acquaintance, unless the case says otherwise. */
export function caseState(c: Pick<EvalCase, 'mood' | 'love'>): EmotionState {
  return makeState({ ...(c.mood ?? {}), ...(c.love !== undefined ? { loveScore: c.love } : {}) });
}

/** What their hand did, as `prompt/touch.ts` takes it. */
export function caseFelt(touch: NonNullable<EvalCase['touch']>): Felt {
  return {
    counts: { hit: touch.hit ?? 0, bump: touch.bump ?? 0, pat: touch.pat ?? 0, stroke: touch.stroke ?? 0 },
    strokedMs: touch.strokedMs ?? 0,
    overMs: touch.overMs ?? 0,
  };
}

export function runCase(harness: Harness, c: EvalCase): Promise<Turn> {
  const messages: ChatCompletionMessageParam[] = [...(c.history ?? []), { role: 'user', content: c.message }];
  if (c.touch !== undefined) {
    // A turn of her own about being touched: the line the app would hand her, in the state the case sets.
    const emotion = caseState(c);
    return runTurn(harness, { messages, emotion, behaviour: touchBody(caseFelt(c.touch), emotion.relationshipLevel) });
  }
  if (c.restless !== undefined) {
    // A turn of her own about a part of her that has gone stale: the line the app would hand her.
    const { part, app, title, remembered } = c.restless;
    const behaviour = restlessBody(part, { ...(app !== undefined ? { app } : {}), ...(title !== undefined ? { title } : {}), ...(remembered !== undefined ? { remembered } : {}) });
    return runTurn(harness, { messages, emotion: caseState(c), behaviour, ...(c.memory ? { memory: c.memory } : {}) });
  }
  if (c.notice !== undefined) {
    // A turn of her own about what she just noticed: the line the app would hand her.
    const what = c.notice.banner !== undefined
      ? { kind: 'notification' as const, app: '' as const, texts: c.notice.banner, ...(c.notice.read !== undefined ? { read: c.notice.read } : {}) }
      : c.notice.glance !== undefined
      ? { kind: c.notice.glance, app: c.notice.app, title: c.notice.title ?? '' }
      : c.notice.days !== undefined
      ? { kind: 'pattern' as const, app: c.notice.app, days: c.notice.days }
      : { kind: 'newApp' as const, app: c.notice.app };
    return runTurn(harness, { messages, emotion: caseState(c), behaviour: noticeBody(what, c.notice.title !== undefined ? { title: c.notice.title } : {}), ...(c.memory ? { memory: c.memory } : {}) });
  }
  const checking = harness.checking === true && typeof c.expect === 'object' && c.behaviour === undefined && c.goal === undefined;
  const memory = {
    ...(c.memory ? { memory: c.memory } : {}),
    ...(c.apart ? { apart: c.apart } : {}),
    ...(c.inFront ? { inFront: inFrontLine(c.inFront) } : {}),
    ...(c.behaviour ? { behaviour: c.behaviour } : {}),
    ...(checking ? { checkAfter: true } : {}),
  };
  const state = c.mood !== undefined || c.love !== undefined ? { emotion: caseState(c) } : {};
  if (c.goal === undefined && c.mac === true && harness.withMac) {
    // Connected, email and calendar are no longer things she lacks: what core's abilities would say.
    const connected = harness.abilities?.filter((a) => a.id !== 'email' && a.id !== 'calendar');
    return runTurn({ ...harness, ...(connected ? { abilities: connected } : {}) }, { messages, ...memory, ...state, registry: harness.withMac(c.results ?? {}) });
  }
  if (c.goal === undefined) {
    return runTurn(harness, { messages, ...memory, ...state, ...(c.results && harness.withResults ? { registry: harness.withResults(c.results) } : {}) });
  }
  const goals = caseGoals(c.goal);
  return runTurn(harness, {
    messages,
    ...memory,
    goal: goalLine(goals),
    ...(harness.goalRegistry ? { registry: harness.goalRegistry(goals, c.results ?? {}) } : {}),
  });
}

export interface ConversationTurn extends Turn {
  message: string;
}

/**
 * One conversation, kept as `conversation.ts` keeps it: her words go into history, tool traffic
 * does not, and each message keeps the context block written for it. Her mood and the clock move
 * between turns, so anything per-turn that leaks into the cached prefix shows up as a slow read.
 * Stops at the first failed turn.
 */
export async function runConversation(
  harness: Harness,
  script: ConversationFile,
  onTurn: (turn: ConversationTurn, index: number) => void = () => {},
): Promise<ConversationTurn[]> {
  const messages: ChatCompletionMessageParam[] = [];
  const contexts: TurnContexts = new WeakMap();
  const turns: ConversationTurn[] = [];

  for (const [i, { message, mood }] of script.turns.entries()) {
    messages.push({ role: 'user', content: message });
    const turn: ConversationTurn = {
      message,
      ...(await runTurn(harness, {
        messages,
        contexts,
        // A script gives numbers only; `coerceState` reads a negative one as Low.
        emotion: coerceState(mood),
        now: new Date(NOW.getTime() + i * 60_000),
      })),
    };
    turns.push(turn);
    onTurn(turn, i);
    if (turn.error !== undefined) break;
    if (turn.reply !== '') messages.push({ role: 'assistant', content: turn.reply });
  }
  return turns;
}

/** NAV-152's cache tripwire: a warm turn should read its prompt in under a second. */
export const READ_BUDGET_MS = 1000;

export interface CacheSummary {
  /** First-request prompt-read time of each turn after the first, which is the cold one. */
  warmReadMs: Array<number | null>;
  /** Turn numbers (from 1) whose warm read was over budget. */
  overBudget: number[];
}

export function cacheSummary(turns: readonly Turn[]): CacheSummary {
  const warmReadMs = turns.slice(1).map((t) => t.rounds[0]?.promptReadMs ?? null);
  return {
    warmReadMs,
    overBudget: warmReadMs.flatMap((read, i) => (read !== null && read > READ_BUDGET_MS ? [i + 2] : [])),
  };
}
