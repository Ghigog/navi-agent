/**
 * Goals (NAV-166): a request that takes several steps, written down, so a small model that cannot
 * carry a plan in its head is shown it again every turn, and so the user can see where she stopped.
 *
 * Pure. The store goes in with an action, the next store and what happened come out. Core keeps
 * the store in `goals.json` (`src/core/goals.ts`); the prompt gets one line of it (`goalLine`); the
 * chat window gets a checklist (`checklistView`), drawn from the store and never from her words.
 *
 * The reducer has the ticket's whole action set — start, step_done, step_blocked, offer, finish —
 * plus the app's own: `ready` (what a step waited for happened) and `unpark`. What the model is
 * offered is smaller (NAV-173 measured that a multi-action tool is almost never called): see
 * `src/agent/goal-tools.ts`.
 *
 * The honesty rule lives here, not in her prompt: a step that names a skill cannot be ticked unless
 * that skill returned `DONE.` this turn. Which skill a step names, and whether she can do it at all,
 * comes from the step's own words read against `abilities.ts` (NAV-167): this classifies a plan
 * she wrote, for honesty; it never picks a tool for her (NAV-83).
 */

import type { Ability, AbilityId, AbilityStatus } from './abilities.js';

export const MIN_STEPS = 2;
export const MAX_STEPS = 6;
/** Finished goals kept for the record, newest last. Active and parked goals are always kept. */
export const KEEP_FINISHED = 10;

export const BLOCK_REASONS = ['needs_setup', 'needs_you', 'not_built', 'beyond_this_home', 'failed'] as const;
export type BlockReason = (typeof BLOCK_REASONS)[number];

/** Blocked, but on something that can still happen: the goal waits rather than ends. */
const WAITING: readonly BlockReason[] = ['needs_setup', 'needs_you'];

export type StepStatus = 'todo' | 'ready' | 'done' | 'blocked';
export type GoalState = 'active' | 'parked' | 'done' | 'partly' | 'dropped';
export type FinishOutcome = 'done' | 'partly' | 'dropped';

export interface Step {
  text: string;
  status: StepStatus;
  why?: BlockReason;
  /** What she said is needed, when she said. */
  need?: string;
  note?: string;
  /** The ability the step's words name, if any (NAV-167). */
  ability?: AbilityId;
  /** The model-facing tools whose `DONE.` can tick this step. Empty or absent: none needed. */
  skills?: string[];
}

export interface Goal {
  id: string;
  goal: string;
  steps: Step[];
  state: GoalState;
  /** The nearest thing she offered instead, when she offered one. */
  offer?: string;
  started: number;
  updated: number;
}

export interface Goals {
  next: number;
  active: string | null;
  goals: Goal[];
}

export const EMPTY_GOALS: Goals = { next: 1, active: null, goals: [] };

export type GoalAction =
  | { type: 'start'; goal: string; steps: readonly string[]; abilities?: readonly Ability[]; at: number }
  /** `done`: the model-facing tools that returned `DONE.` this turn. */
  | { type: 'step_done'; step: number; note?: string; done: ReadonlySet<string>; at: number }
  | { type: 'step_blocked'; step: number; why: BlockReason; need?: string; abilities?: readonly Ability[]; at: number }
  | { type: 'offer'; instead: string; at: number }
  | { type: 'finish'; outcome: FinishOutcome; at: number }
  /** Something changed (a connector connected, a permission was granted): steps waiting on it are ready. */
  | { type: 'ready'; abilities: readonly Ability[]; at: number }
  | { type: 'unpark'; id: string; at: number };

/** What an action did, for the turn's outcome (emotion), the tool list and the chat window. */
export type GoalEffect =
  | { kind: 'started'; id: string }
  | { kind: 'parked'; id: string }
  | { kind: 'resumed'; id: string }
  | { kind: 'done'; id: string; step: number }
  | { kind: 'blocked'; id: string; step: number; why: BlockReason }
  | { kind: 'ready'; id: string; step: number }
  | { kind: 'offered'; id: string }
  | { kind: 'finished'; id: string; outcome: FinishOutcome };

export type GoalResult =
  | { ok: true; goals: Goals; effects: GoalEffect[] }
  | { ok: false; reason: string };

// --- What a step names ---------------------------------------------------------------------

/**
 * The words that name each ability, checked in this order. Reminders before routines, so "remind
 * them every Friday" is a repeating reminder (which exists) and "do it every Friday" is a routine
 * (which does not yet, NAV-169).
 */
const NAMES: ReadonlyArray<[AbilityId, RegExp]> = [
  ['repeating', /\bremind\w*\b.*\b(every|each|daily|weekly|monthly)\b|\b(every|each|daily|weekly|monthly)\b.*\bremind\w*\b/i],
  ['reminders', /\bremind\w*\b/i],
  ['routines', /\b(every|each)\s+(day|morning|afternoon|evening|night|week|weekday|month|mon|tue|wed|thu|fri|sat|sun)\w*\b|\b(daily|weekly|monthly|routine|automatically|on a schedule)\b/i],
  ['email', /\be-?mails?\b|\binbox\b|\bgmail\b/i],
  ['calendar', /\bcalendar\b|\bmeetings?\b|\bappointments?\b/i],
  ['notes', /\bnotes?\b|\bjot\b|\bwrite (it|this|that|them) down\b/i],
  ['point', /\bpoint\b/i],
  ['act', /\bclick\b|\bscroll\b|\btype (in|into|it)\b/i],
  ['see', /\bscreen\b|\blook at\b/i],
  ['documents', /\b(long )?(documents?|pdfs?)\b/i],
];

/** The model-facing tools that do each ability. One with none has no tool to tick it. */
const SKILLS: Partial<Record<AbilityId, readonly string[]>> = {
  see: ['look'],
  point: ['point_to'],
  act: ['act_on_ui'],
  notes: ['save_note', 'find_notes'],
  reminders: ['set_reminder'],
  repeating: ['set_reminder'],
  email: ['use_connector'],
  calendar: ['use_connector'],
};

/** Worst first: something not built cannot be fixed by setting it up. */
const SEVERITY: Record<AbilityStatus, number> = { not_built: 3, beyond_this_home: 2, needs_setup: 1, can: 0 };

export interface StepFacts {
  ability?: AbilityId;
  skills: string[];
  /** Set when the abilities say she cannot do it now. */
  blocked?: BlockReason;
}

/**
 * What a step's words name, and whether she can do it now. Every ability named counts; the one
 * that decides is the worst off, so "summarise my email every Friday" is blocked as a routine,
 * not as email. Without an abilities list nothing is blocked.
 */
export function stepFacts(text: string, abilities: readonly Ability[] = []): StepFacts {
  const named: AbilityId[] = [];
  for (const [id, words] of NAMES) {
    if (!words.test(text)) continue;
    // A repeating reminder is also a reminder, and neither is a routine.
    if (id === 'reminders' && named.includes('repeating')) continue;
    if (id === 'routines' && (named.includes('repeating') || named.includes('reminders'))) continue;
    named.push(id);
  }
  if (named.length === 0) return { skills: [] };
  const status = (id: AbilityId): AbilityStatus => abilities.find((a) => a.id === id)?.status ?? 'can';
  const decides = [...named].sort((a, b) => SEVERITY[status(b)] - SEVERITY[status(a)])[0]!;
  const skills = [...new Set(named.flatMap((id) => SKILLS[id] ?? []))];
  const worst = status(decides);
  return { ability: decides, skills, ...(worst === 'can' ? {} : { blocked: worst }) };
}

// --- The reducer -----------------------------------------------------------------------------

const clean = (s: string): string => s.replace(/\s+/g, ' ').trim();

const touch = (g: Goal, at: number, patch: Partial<Goal> = {}): Goal => ({ ...g, ...patch, updated: at });

/** The active goal, if any. */
export function activeGoal(goals: Goals): Goal | null {
  return goals.active === null ? null : goals.goals.find((g) => g.id === goals.active) ?? null;
}

/** The step she is on: the first one ready or still to do, 1-based. Null when none is. */
export function currentStep(goal: Goal): number | null {
  const i = goal.steps.findIndex((s) => s.status === 'ready' || s.status === 'todo');
  return i === -1 ? null : i + 1;
}

const replace = (goals: Goals, next: Goal): Goal[] => goals.goals.map((g) => (g.id === next.id ? next : g));

/** Keeps every active and parked goal and the last few finished ones. */
function prune(list: Goal[]): Goal[] {
  const finished = list.filter((g) => g.state !== 'active' && g.state !== 'parked');
  const drop = new Set(finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED)).map((g) => g.id));
  return list.filter((g) => !drop.has(g.id));
}

/**
 * A goal ends itself when its last step is done, or when nothing is left that she can do or that
 * could still happen: every step not done is blocked for good. A step waiting on setup or on the
 * user keeps it open. The goal after it, if one was parked, comes back.
 */
function settle(goals: Goals, goal: Goal, at: number, effects: GoalEffect[]): Goals {
  const open = goal.steps.filter((s) => s.status !== 'done');
  let outcome: FinishOutcome | null = null;
  if (open.length === 0) outcome = 'done';
  else if (open.every((s) => s.status === 'blocked' && !WAITING.includes(s.why!))) outcome = 'partly';
  if (outcome === null) return { ...goals, goals: replace(goals, goal) };
  return finishGoal({ ...goals, goals: replace(goals, goal) }, goal, outcome, at, effects);
}

function finishGoal(goals: Goals, goal: Goal, outcome: FinishOutcome, at: number, effects: GoalEffect[]): Goals {
  effects.push({ kind: 'finished', id: goal.id, outcome });
  let list = replace(goals, touch(goal, at, { state: outcome }));
  let active = goals.active === goal.id ? null : goals.active;
  if (active === null) {
    // The one parked most recently picks up where it stopped.
    const parked = list.filter((g) => g.state === 'parked').sort((a, b) => b.updated - a.updated)[0];
    if (parked) {
      list = list.map((g) => (g.id === parked.id ? touch(g, at, { state: 'active' }) : g));
      active = parked.id;
      effects.push({ kind: 'resumed', id: parked.id });
    }
  }
  return { ...goals, active, goals: prune(list) };
}

function stepAt(goal: Goal, step: number): Step | string {
  if (!Number.isInteger(step) || step < 1 || step > goal.steps.length) {
    return `there is no step ${step}; the goal has ${goal.steps.length} (1 to ${goal.steps.length})`;
  }
  return goal.steps[step - 1]!;
}

const withStep = (goal: Goal, step: number, next: Step, at: number): Goal =>
  touch(goal, at, { steps: goal.steps.map((s, i) => (i === step - 1 ? next : s)) });

export function reduceGoals(goals: Goals, action: GoalAction): GoalResult {
  const effects: GoalEffect[] = [];
  const at = action.at;

  if (action.type === 'start') {
    const goal = clean(action.goal);
    const steps = action.steps.map(clean).filter((s) => s !== '');
    if (goal === '') return { ok: false, reason: 'the goal is empty' };
    if (steps.length < MIN_STEPS || steps.length > MAX_STEPS) {
      return { ok: false, reason: `a goal has ${MIN_STEPS} to ${MAX_STEPS} steps, and this has ${steps.length}` };
    }
    const id = `g${goals.next}`;
    let list = goals.goals;
    if (goals.active !== null) {
      // One at a time: the one in hand is parked where it stands.
      list = list.map((g) => (g.id === goals.active ? touch(g, at, { state: 'parked' }) : g));
      effects.push({ kind: 'parked', id: goals.active });
    }
    const made: Step[] = steps.map((text, i) => {
      const facts = stepFacts(text, action.abilities);
      if (facts.blocked) effects.push({ kind: 'blocked', id, step: i + 1, why: facts.blocked });
      return {
        text,
        status: facts.blocked ? 'blocked' : 'todo',
        ...(facts.blocked ? { why: facts.blocked } : {}),
        ...(facts.ability ? { ability: facts.ability } : {}),
        ...(facts.skills.length > 0 ? { skills: facts.skills } : {}),
      };
    });
    effects.unshift({ kind: 'started', id });
    const started: Goal = { id, goal, steps: made, state: 'active', started: at, updated: at };
    const next: Goals = { next: goals.next + 1, active: id, goals: [...list, started] };
    return { ok: true, goals: settle(next, started, at, effects), effects };
  }

  if (action.type === 'ready') {
    let next = goals;
    for (const goal of goals.goals) {
      if (goal.state !== 'active' && goal.state !== 'parked') continue;
      let changed = goal;
      goal.steps.forEach((s, i) => {
        if (s.status !== 'blocked' || s.why !== 'needs_setup' || s.ability === undefined) return;
        if (action.abilities.find((a) => a.id === s.ability)?.status !== 'can') return;
        const { why: _why, need: _need, ...rest } = s;
        changed = withStep(changed, i + 1, { ...rest, status: 'ready' }, at);
        effects.push({ kind: 'ready', id: goal.id, step: i + 1 });
      });
      if (changed === goal) continue;
      // Back in the block: a parked goal with something ready comes back if nothing else is in hand.
      if (next.active === null && changed.state === 'parked') {
        changed = touch(changed, at, { state: 'active' });
        next = { ...next, active: changed.id };
        effects.push({ kind: 'resumed', id: changed.id });
      }
      next = { ...next, goals: replace(next, changed) };
    }
    return { ok: true, goals: next, effects };
  }

  if (action.type === 'unpark') {
    const goal = goals.goals.find((g) => g.id === action.id);
    if (!goal || goal.state !== 'parked') return { ok: false, reason: `there is no parked goal ${action.id}` };
    let list = goals.goals;
    if (goals.active !== null) {
      list = list.map((g) => (g.id === goals.active ? touch(g, at, { state: 'parked' }) : g));
      effects.push({ kind: 'parked', id: goals.active });
    }
    list = list.map((g) => (g.id === goal.id ? touch(g, at, { state: 'active' }) : g));
    effects.push({ kind: 'resumed', id: goal.id });
    return { ok: true, goals: { ...goals, active: goal.id, goals: list }, effects };
  }

  const goal = activeGoal(goals);
  if (goal === null) return { ok: false, reason: 'there is no goal in hand' };

  switch (action.type) {
    case 'step_done': {
      const step = stepAt(goal, action.step);
      if (typeof step === 'string') return { ok: false, reason: step };
      if (step.status === 'done') return { ok: true, goals, effects };
      const skills = step.skills ?? [];
      if (skills.length > 0 && !skills.some((s) => action.done.has(s))) {
        return {
          ok: false,
          reason: `step ${action.step} is done only when ${skills.join(' or ')} has worked this turn, and it has not`,
        };
      }
      const note = action.note === undefined ? '' : clean(action.note);
      const { why: _why, need: _need, ...rest } = step;
      const next = withStep(goal, action.step, { ...rest, status: 'done', ...(note !== '' ? { note } : {}) }, at);
      effects.push({ kind: 'done', id: goal.id, step: action.step });
      return { ok: true, goals: settle(goals, next, at, effects), effects };
    }
    case 'step_blocked': {
      const step = stepAt(goal, action.step);
      if (typeof step === 'string') return { ok: false, reason: step };
      if (step.status === 'done') return { ok: false, reason: `step ${action.step} is already done` };
      // Where the abilities know better than she does, they decide the reason (NAV-167).
      const known = stepFacts(step.text, action.abilities).blocked;
      const why = known ?? action.why;
      const need = action.need === undefined ? '' : clean(action.need);
      const next = withStep(goal, action.step, { ...step, status: 'blocked', why, ...(need !== '' ? { need } : {}) }, at);
      effects.push({ kind: 'blocked', id: goal.id, step: action.step, why });
      return { ok: true, goals: settle(goals, next, at, effects), effects };
    }
    case 'offer': {
      const instead = clean(action.instead);
      if (instead === '') return { ok: false, reason: 'the offer is empty' };
      effects.push({ kind: 'offered', id: goal.id });
      return { ok: true, goals: { ...goals, goals: replace(goals, touch(goal, at, { offer: instead })) }, effects };
    }
    case 'finish': {
      if (action.outcome === 'done') {
        const undone = goal.steps.findIndex((s) => s.status !== 'done' && (s.status === 'blocked' || (s.skills ?? []).length > 0));
        if (undone !== -1) return { ok: false, reason: `step ${undone + 1} is not done, so the goal is not done` };
        const ticked = touch(goal, at, { steps: goal.steps.map((s) => ({ ...s, status: 'done' as const })) });
        return { ok: true, goals: finishGoal(goals, ticked, 'done', at, effects), effects };
      }
      return { ok: true, goals: finishGoal(goals, goal, action.outcome, at, effects), effects };
    }
  }
}

/** Ends a goal the user dropped from the checklist, whether it is in hand or parked. */
export function dropGoal(goals: Goals, id: string, at: number): GoalResult {
  const goal = goals.goals.find((g) => g.id === id);
  if (!goal || (goal.state !== 'active' && goal.state !== 'parked')) return { ok: false, reason: `there is no open goal ${id}` };
  const effects: GoalEffect[] = [];
  return { ok: true, goals: finishGoal(goals, goal, 'dropped', at, effects), effects };
}

// --- What a turn felt like -------------------------------------------------------------------

/**
 * The turn's outcome as goals change it (emotions.md: Power). A blocked step is a failed action,
 * and so, repeated, frustration; a goal finished done is a success. An offer is neither: it is
 * what she can really do, not a failure to do something.
 */
export function goalOutcome(effects: readonly GoalEffect[]): { goalBlocked?: true; goalFinished?: true } | null {
  const blocked = effects.some((e) => e.kind === 'blocked');
  const finished = effects.some((e) => e.kind === 'finished' && e.outcome === 'done');
  if (!blocked && !finished) return null;
  return { ...(blocked ? { goalBlocked: true as const } : {}), ...(finished ? { goalFinished: true as const } : {}) };
}

// --- Her line in the turn block --------------------------------------------------------------

/** Characters a goal or step is cut to in her line. */
const LINE_TEXT = 60;

const cut = (s: string): string => (s.length <= LINE_TEXT ? s : `${s.slice(0, LINE_TEXT - 1).trimEnd()}…`);

/** Why a step is blocked, as she would think it. */
const REASON: Record<BlockReason, string> = {
  needs_setup: 'needs setting up',
  needs_you: 'needs them',
  not_built: 'is not built yet',
  beyond_this_home: 'is too much for this computer',
  failed: 'failed',
};

/**
 * The goal in hand as ONE line for the per-turn block (NAV-173: a multi-line block in front of a
 * short follow-up broke tool calls, 0 of 4; one line did not, 4 of 4). The goal, the step she is
 * on, what is blocked and what became ready. '' when no goal is in hand.
 */
export function goalLine(goals: Goals): string {
  const goal = activeGoal(goals);
  if (goal === null) return '';
  const n = goal.steps.length;
  const done = goal.steps.filter((s) => s.status === 'done').length;
  const parts = [`Goal: ${cut(goal.goal)}, ${done} of ${n} steps done.`];
  const now = currentStep(goal);
  if (now !== null) parts.push(`Next: step ${now}, ${cut(goal.steps[now - 1]!.text)}.`);
  const ready = goal.steps.flatMap((s, i) => (s.status === 'ready' ? [i + 1] : []));
  if (ready.length > 0) parts.push(`${ready.map((i) => `Step ${i}`).join(', ')} ready again.`);
  const blocked = goal.steps.flatMap((s, i) => (s.status === 'blocked' ? [`step ${i + 1} ${REASON[s.why ?? 'failed']}`] : []));
  if (blocked.length > 0) parts.push(`${blocked.join(', ').replace(/^s/, 'S')}.`);
  return parts.join(' ');
}

// --- The checklist in the chat window --------------------------------------------------------

export type ChecklistMark = 'done' | 'next' | 'todo' | 'ready' | 'blocked';

export interface ChecklistStep {
  text: string;
  mark: ChecklistMark;
  /** The app's own words for why a step is blocked. */
  reason?: string;
}

export interface Checklist {
  id: string;
  goal: string;
  steps: ChecklistStep[];
  /** Other goals waiting their turn. */
  parked: number;
}

/** The app's plain voice for a blocked step: never her words, never error text (NAV-156). */
export const CHECKLIST_REASON: Record<BlockReason, string> = {
  needs_setup: 'Needs setting up in Settings',
  needs_you: 'Waiting for you',
  not_built: 'Navi can’t do this yet',
  beyond_this_home: 'Too much for this computer',
  failed: 'Didn’t work this time',
};

/** The checklist for the chat window, from the store alone. Null when no goal is in hand. */
export function checklistView(goals: Goals): Checklist | null {
  const goal = activeGoal(goals);
  if (goal === null) return null;
  const now = currentStep(goal);
  return {
    id: goal.id,
    goal: goal.goal,
    steps: goal.steps.map((s, i): ChecklistStep => {
      if (s.status === 'blocked') return { text: s.text, mark: 'blocked', reason: CHECKLIST_REASON[s.why ?? 'failed'] };
      if (s.status === 'done') return { text: s.text, mark: 'done' };
      if (i + 1 === now) return { text: s.text, mark: 'next' };
      return { text: s.text, mark: s.status === 'ready' ? 'ready' : 'todo' };
    }),
    parked: goals.goals.filter((g) => g.state === 'parked').length,
  };
}

// --- Reading it back from disk ---------------------------------------------------------------

const isObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const STEP_STATUSES: readonly StepStatus[] = ['todo', 'ready', 'done', 'blocked'];
const GOAL_STATES: readonly GoalState[] = ['active', 'parked', 'done', 'partly', 'dropped'];

function coerceStep(x: unknown): Step | null {
  if (!isObj(x) || typeof x.text !== 'string' || x.text.trim() === '') return null;
  const status = STEP_STATUSES.includes(x.status as StepStatus) ? (x.status as StepStatus) : 'todo';
  const why = BLOCK_REASONS.includes(x.why as BlockReason) ? (x.why as BlockReason) : undefined;
  const skills = Array.isArray(x.skills) ? x.skills.filter((s): s is string => typeof s === 'string') : [];
  return {
    text: x.text,
    status: status === 'blocked' && why === undefined ? 'todo' : status,
    ...(status === 'blocked' && why ? { why } : {}),
    ...(typeof x.need === 'string' ? { need: x.need } : {}),
    ...(typeof x.note === 'string' ? { note: x.note } : {}),
    ...(typeof x.ability === 'string' ? { ability: x.ability as AbilityId } : {}),
    ...(skills.length > 0 ? { skills } : {}),
  };
}

/** Whatever was on disk, as a store: anything unreadable is left out rather than failing the load. */
export function coerceGoals(x: unknown): Goals {
  if (!isObj(x) || !Array.isArray(x.goals)) return EMPTY_GOALS;
  const goals: Goal[] = [];
  for (const g of x.goals) {
    if (!isObj(g) || typeof g.id !== 'string' || typeof g.goal !== 'string' || !Array.isArray(g.steps)) continue;
    const steps = g.steps.map(coerceStep).filter((s): s is Step => s !== null);
    if (steps.length === 0) continue;
    goals.push({
      id: g.id,
      goal: g.goal,
      steps,
      state: GOAL_STATES.includes(g.state as GoalState) ? (g.state as GoalState) : 'parked',
      ...(typeof g.offer === 'string' ? { offer: g.offer } : {}),
      started: typeof g.started === 'number' ? g.started : 0,
      updated: typeof g.updated === 'number' ? g.updated : 0,
    });
  }
  // Exactly one active goal, the one the store names, if it is there.
  const named = typeof x.active === 'string' ? x.active : null;
  const active = goals.some((g) => g.id === named && g.state === 'active') ? named : null;
  const fixed = goals.map((g) => (g.state === 'active' && g.id !== active ? { ...g, state: 'parked' as const } : g));
  const next = typeof x.next === 'number' && Number.isInteger(x.next) && x.next > 0 ? x.next : 1;
  const highest = Math.max(0, ...fixed.map((g) => Number(/^g(\d+)$/.exec(g.id)?.[1] ?? 0)));
  return { next: Math.max(next, highest + 1), active, goals: fixed };
}
