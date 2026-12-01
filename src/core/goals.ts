/**
 * Goals, held in core (NAV-166): the store on disk, the tools the model is offered for it, and the
 * hooks a conversation calls around a turn.
 *
 * - `start_goal` is always registered; `step_done` and `step_blocked` only while a goal is in hand.
 *   The tool list therefore changes only when a goal starts or ends, and `onToolsChanged` asks for
 *   a warm-up then, which runs after the turn, off the reply path (NAV-151).
 * - A skill that names a step decides it: `DONE.` ticks the step she is on, `FAILED:` blocks it.
 *   The fewer calls honesty depends on, the better.
 * - Every change is saved, and the chat window is sent the checklist, drawn from the store alone.
 *
 * Plain Node: no Electron.
 */

import { createGoalTools, GOAL_TOOLS, type GoalDesk } from '../agent/goal-tools.js';
import type { ToolRegistry, ToolResult } from '../agent/tools.js';
import type { ChatEvent, GoalHooks } from '../main/conversation.js';
import type { Ability, AbilityId } from '../shared/abilities.js';
import {
  activeGoal, checklistView, currentStep, dropGoal, goalLine, goalOutcome, reduceGoals,
  type BlockReason, type Checklist, type Goal, type GoalAction, type GoalEffect, type GoalResult, type Goals,
} from '../shared/goals.js';
import type { GoalsStore } from './stores/goals-store.js';

export interface GoalKeeperDeps {
  store: GoalsStore;
  registry: ToolRegistry;
  /** What she can and cannot do now (NAV-167), read when a goal starts or a step is blocked. */
  abilities(): readonly Ability[];
  /** Where the checklist goes: to every surface, as a `goal` event. */
  emit(event: ChatEvent): void;
  /** `step_done`/`step_blocked` came or went: the prefix is different, warm it. */
  onToolsChanged(): void;
  now?: () => number;
}

export interface GoalKeeper extends GoalHooks {
  /** Registers `start_goal`, and the step tools if a goal survived the restart. Call after the other tools. */
  register(): void;
  /** Something she can do changed: steps waiting on it become ready. */
  abilitiesChanged(list: readonly Ability[]): void;
  /** The user dropped a goal from the checklist. */
  drop(id: string): Checklist | null;
  goals(): Goals;
}

/** Why a step is blocked, as her tool result says it. */
const BLOCKED: Record<BlockReason, string> = {
  needs_setup: 'not set up yet; the user can do that in Settings',
  needs_you: 'needs the user',
  not_built: 'not built yet',
  beyond_this_home: 'too much for this computer',
  failed: 'did not work',
};

/** The nearest real thing, where the app knows one (NAV-168: reminders repeat; NAV-169: routines do not exist yet). */
const STAND_IN: Partial<Record<AbilityId, string>> = {
  routines: 'a repeating reminder could stand in',
};

function stepsText(goal: Goal): string {
  return goal.steps.map((s, i) => {
    const state = s.status === 'done' ? ': done'
      : s.status === 'ready' ? ': ready again'
      : s.status === 'blocked' ? `: ${BLOCKED[s.why ?? 'failed']}${s.ability && STAND_IN[s.ability] ? `; ${STAND_IN[s.ability]}` : ''}`
      : '';
    return `${i + 1}. ${s.text}${state}`;
  }).join('\n');
}

function whereNow(goals: Goals, id: string): string {
  const goal = goals.goals.find((g) => g.id === id);
  if (!goal) return '';
  if (goal.state === 'done') return 'That was the last step: the goal is done.';
  if (goal.state !== 'active') return 'Nothing more on it can be done here, so it is closed.';
  const now = currentStep(goal);
  return now === null ? 'Nothing more can be done until what it waits for happens.' : `Next: step ${now}.`;
}

const fail = (reason: string): ToolResult => ({ content: reason, isError: true });

export function createGoalKeeper(deps: GoalKeeperDeps): GoalKeeper {
  const now = deps.now ?? Date.now;
  /** Model-facing tools that returned `DONE.` this turn. */
  let doneThisTurn = new Set<string>();
  /** What changed this turn, for its outcome. */
  let effects: GoalEffect[] = [];
  /** Steps the app ticked this turn from a skill's result. */
  let autoTicked: number[] = [];
  let stepToolsIn = false;

  const publish = (): void => deps.emit({ type: 'goal', checklist: checklistView(deps.store.load()) });

  /** Offers the step tools exactly while a goal is in hand. */
  const syncTools = (): void => {
    const want = deps.store.load().active !== null;
    if (want === stepToolsIn) return;
    stepToolsIn = want;
    for (const tool of steps) {
      if (want) deps.registry.register(tool);
      else deps.registry.unregister(tool.schema.name);
    }
    deps.onToolsChanged();
  };

  const apply = (result: GoalResult): GoalResult => {
    if (!result.ok) return result;
    deps.store.save(result.goals);
    effects.push(...result.effects);
    publish();
    syncTools();
    return result;
  };

  const dispatch = (action: GoalAction): GoalResult => apply(reduceGoals(deps.store.load(), action));

  const desk: GoalDesk = {
    start(goal, list) {
      const result = dispatch({ type: 'start', goal, steps: list, abilities: deps.abilities(), at: now() });
      if (!result.ok) return fail(result.reason);
      const id = result.goals.goals.at(-1)!.id;
      const made = result.goals.goals.find((g) => g.id === id)!;
      return { content: `Written down.\n${stepsText(made)}\n${whereNow(result.goals, id)}` };
    },
    done(step) {
      const goal = activeGoal(deps.store.load());
      if (goal === null) return fail('there is no goal in hand');
      if (step === undefined && autoTicked.length > 0) {
        // The app already ticked what her skill did; a bare tick would mark the next step falsely.
        return { content: `Step ${autoTicked.at(-1)} is already ticked. ${whereNow(deps.store.load(), goal.id)}` };
      }
      const which = step ?? currentStep(goal);
      if (which === null) return fail('no step is left to tick');
      const result = dispatch({ type: 'step_done', step: which, done: doneThisTurn, at: now() });
      if (!result.ok) return fail(result.reason);
      return { content: `Step ${which} ticked. ${whereNow(result.goals, goal.id)}` };
    },
    blocked(why, step) {
      const goal = activeGoal(deps.store.load());
      if (goal === null) return fail('there is no goal in hand');
      const which = step ?? currentStep(goal);
      if (which === null) return fail('no step is left to mark');
      const result = dispatch({ type: 'step_blocked', step: which, why, abilities: deps.abilities(), at: now() });
      if (!result.ok) return fail(result.reason);
      const marked = result.goals.goals.find((g) => g.id === goal.id)!.steps[which - 1]!;
      return {
        content: `Step ${which} marked: ${BLOCKED[marked.why ?? why]}. ${whereNow(result.goals, goal.id)} ` +
          'Say which step and why, and offer the nearest thing you really can do.',
      };
    },
  };
  const { start, steps } = createGoalTools(desk);

  /** A skill she used names the step she is on: its result decides the step. */
  const autoAdvance = (name: string, ok: boolean): void => {
    const goal = activeGoal(deps.store.load());
    if (goal === null) return;
    const which = currentStep(goal);
    const step = which === null ? undefined : goal.steps[which - 1];
    if (which !== null && step?.skills?.includes(name)) {
      const result = ok
        ? dispatch({ type: 'step_done', step: which, done: doneThisTurn, at: now() })
        : dispatch({ type: 'step_blocked', step: which, why: 'failed', abilities: deps.abilities(), at: now() });
      if (result.ok && ok) autoTicked.push(which);
      return;
    }
    if (!ok) return;
    // A retry that worked clears the step her first try blocked.
    const retried = goal.steps.findIndex((s) => s.status === 'blocked' && s.why === 'failed' && s.skills?.includes(name));
    if (retried !== -1) {
      const result = dispatch({ type: 'step_done', step: retried + 1, done: doneThisTurn, at: now() });
      if (result.ok) autoTicked.push(retried + 1);
    }
  };

  return {
    register() {
      deps.registry.register(start);
      stepToolsIn = deps.store.load().active !== null;
      if (stepToolsIn) for (const tool of steps) deps.registry.register(tool);
    },
    line: () => goalLine(deps.store.load()),
    checklist: () => checklistView(deps.store.load()),
    goals: () => deps.store.load(),
    turnStarted() {
      doneThisTurn = new Set();
      effects = [];
      autoTicked = [];
    },
    toolEnded(name, ok) {
      if (GOAL_TOOLS.includes(name)) return;
      if (ok) doneThisTurn.add(name);
      autoAdvance(name, ok);
    },
    turnOutcome: () => goalOutcome(effects),
    abilitiesChanged(list) {
      const result = reduceGoals(deps.store.load(), { type: 'ready', abilities: list, at: now() });
      if (result.ok && result.effects.length > 0) apply(result);
    },
    drop(id) {
      apply(dropGoal(deps.store.load(), id, now()));
      return checklistView(deps.store.load());
    },
  };
}
