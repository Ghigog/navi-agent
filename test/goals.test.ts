import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GOAL_SCHEMAS, START_GOAL, STEP_BLOCKED, STEP_DONE, STEP_TOOLS } from '../src/agent/goal-tools.js';
import { ToolRegistry, type Tool } from '../src/agent/tools.js';
import { createGoalKeeper } from '../src/core/goals.js';
import { createWarmer } from '../src/agent/warm.js';
import { createQueries } from '../src/core/queries.js';
import { createGoalsStore, type GoalsStore } from '../src/core/stores/goals-store.js';
import { createConversation, type ChatEvent } from '../src/main/conversation.js';
import { assembleStatic, turnContext } from '../src/prompt/builder.js';
import { GOAL_RULE, GOAL_TITLE, STEP_DONE_TOOL } from '../src/prompt/goals.js';
import type { Ability } from '../src/shared/abilities.js';
import { evaluate, NEUTRAL, type EmotionState, type TurnOutcome } from '../src/shared/emotion.js';
import {
  activeGoal, checklistView, coerceGoals, dropGoal, EMPTY_GOALS, goalLine, goalOutcome, MAX_STEPS, reduceGoals, stepFacts,
  type GoalAction, type Goals,
} from '../src/shared/goals.js';
import { DEFAULTS } from '../src/shared/settings.js';
import { fakeProvider, textEvent, toolCallEvent } from './fake-provider.js';

/** As on a fresh install: no email or calendar connected, no routines in this version. */
const FRESH: Ability[] = [
  { id: 'email', status: 'needs_setup', fix: { kind: 'connector', connector: 'email' } },
  { id: 'calendar', status: 'needs_setup', fix: { kind: 'connector', connector: 'calendar' } },
  { id: 'routines', status: 'not_built' },
];
const CONNECTED: Ability[] = FRESH.map((a) => (a.id === 'email' ? { id: 'email', status: 'can' } : a));

const EMAIL_STEPS = ['Connect to their email', "Summarise the week's emails", 'Do it every Friday afternoon'];

function run(goals: Goals, action: GoalAction): Goals {
  const r = reduceGoals(goals, action);
  if (!r.ok) throw new Error(r.reason);
  return r.goals;
}

const start = (steps: string[], goals: Goals = EMPTY_GOALS, abilities: Ability[] = FRESH, at = 1): Goals =>
  run(goals, { type: 'start', goal: 'The goal', steps, abilities, at });

const none = new Set<string>();

describe('what a step names (NAV-167 abilities)', () => {
  it.each([
    ['Connect to their email', 'email', 'needs_setup', ['use_connector']],
    ['Do it every Friday afternoon', 'routines', 'not_built', []],
    ['Remind them every Friday to ask', 'repeating', undefined, ['set_reminder']],
    ['Remind them tomorrow', 'reminders', undefined, ['set_reminder']],
    ['Save a note of it', 'notes', undefined, ['save_note', 'find_notes']],
    ['Look at the screen', 'see', undefined, ['look']],
    ['Think about it', undefined, undefined, []],
  ] as const)('%s', (text, ability, blocked, skills) => {
    const facts = stepFacts(text, FRESH);
    expect(facts.ability).toBe(ability);
    expect(facts.blocked).toBe(blocked);
    expect(facts.skills).toEqual(skills);
  });

  it('is decided by the worst-off ability it names', () => {
    expect(stepFacts('Summarise my email every Friday', FRESH)).toMatchObject({ ability: 'routines', blocked: 'not_built' });
    expect(stepFacts('Summarise my email every Friday', FRESH).skills).toEqual(['use_connector']);
  });

  it('blocks nothing without an abilities list', () => {
    expect(stepFacts('Connect to their email').blocked).toBeUndefined();
  });
});

describe('the goals reducer', () => {
  it('starts a goal with each step classified, and blocks what the abilities say cannot be done', () => {
    const r = reduceGoals(EMPTY_GOALS, { type: 'start', goal: 'Email summary', steps: EMAIL_STEPS, abilities: FRESH, at: 5 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const goal = activeGoal(r.goals)!;
    expect(goal).toMatchObject({ id: 'g1', goal: 'Email summary', state: 'active', started: 5 });
    expect(goal.steps.map((s) => [s.status, s.why])).toEqual([
      ['blocked', 'needs_setup'], ['blocked', 'needs_setup'], ['blocked', 'not_built'],
    ]);
    expect(r.effects.map((e) => e.kind)).toEqual(['started', 'blocked', 'blocked', 'blocked']);
  });

  it('rejects more than six steps, fewer than two, and an empty goal', () => {
    const steps = (n: number) => Array.from({ length: n }, (_, i) => `step ${i}`);
    expect(reduceGoals(EMPTY_GOALS, { type: 'start', goal: 'x', steps: steps(MAX_STEPS + 1), at: 1 })).toMatchObject({ ok: false });
    expect(reduceGoals(EMPTY_GOALS, { type: 'start', goal: 'x', steps: steps(1), at: 1 })).toMatchObject({ ok: false });
    expect(reduceGoals(EMPTY_GOALS, { type: 'start', goal: ' ', steps: steps(3), at: 1 })).toMatchObject({ ok: false });
    expect(reduceGoals(EMPTY_GOALS, { type: 'start', goal: 'x', steps: steps(MAX_STEPS), at: 1 }).ok).toBe(true);
  });

  it('keeps one goal in hand: starting another parks the first, and finishing it brings the first back', () => {
    const one = start(['Think it over', 'Decide']);
    const two = start(['Think it over', 'Decide'], one, FRESH, 2);
    expect(two.active).toBe('g2');
    expect(two.goals.find((g) => g.id === 'g1')!.state).toBe('parked');
    const dropped = dropGoal(two, 'g2', 3);
    expect(dropped.ok && dropped.goals.active).toBe('g1');
    expect(dropped.ok && dropped.effects.map((e) => e.kind)).toEqual(['finished', 'resumed']);
  });

  it('rejects a step index out of range', () => {
    const goals = start(['Think it over', 'Decide']);
    for (const step of [0, 3, 1.5]) {
      const r = reduceGoals(goals, { type: 'step_done', step, done: none, at: 2 });
      expect(r).toMatchObject({ ok: false });
      if (!r.ok) expect(r.reason).toContain('there is no step');
    }
    expect(reduceGoals(goals, { type: 'step_blocked', step: 9, why: 'failed', at: 2 })).toMatchObject({ ok: false });
  });

  it('rejects step_done for a skill-backed step with no DONE result for that skill this turn', () => {
    const goals = start(['Save a note of it', 'Think it over']);
    const r = reduceGoals(goals, { type: 'step_done', step: 1, done: new Set(['look']), at: 2 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('step 1 is done only when save_note or find_notes has worked this turn, and it has not');
    expect(reduceGoals(goals, { type: 'step_done', step: 1, done: new Set(['save_note']), at: 2 }).ok).toBe(true);
    // A step that names no skill is hers to tick.
    expect(reduceGoals(goals, { type: 'step_done', step: 2, done: none, at: 2 }).ok).toBe(true);
  });

  it('finishes a goal itself when its last step is done', () => {
    let goals = start(['Think it over', 'Decide']);
    goals = run(goals, { type: 'step_done', step: 1, done: none, at: 2 });
    const r = reduceGoals(goals, { type: 'step_done', step: 2, note: 'chose blue', done: none, at: 3 });
    expect(r.ok && r.goals.active).toBeNull();
    expect(r.ok && r.goals.goals[0]!.state).toBe('done');
    expect(r.ok && r.goals.goals[0]!.steps[1]!.note).toBe('chose blue');
    expect(r.ok && r.effects.at(-1)).toEqual({ kind: 'finished', id: 'g1', outcome: 'done' });
  });

  it('finishes partly when nothing is left she can do, and stays open while a step waits on setup or on them', () => {
    let goals = start(['Look at the screen', 'Do it every morning']);
    const r = reduceGoals(goals, { type: 'step_done', step: 1, done: new Set(['look']), at: 2 });
    expect(r.ok && r.goals.goals[0]!.state).toBe('partly');

    goals = start(['Look at the screen', 'Ask which file they mean']);
    goals = run(goals, { type: 'step_blocked', step: 2, why: 'needs_you', at: 2 });
    goals = run(goals, { type: 'step_done', step: 1, done: new Set(['look']), at: 3 });
    expect(activeGoal(goals)?.state).toBe('active');
  });

  it('lets the abilities decide why a step is blocked, where they know', () => {
    const goals = run(start(['Think it over', 'Summarise the emails'], EMPTY_GOALS, []), {
      type: 'step_blocked', step: 2, why: 'failed', abilities: FRESH, at: 2,
    });
    expect(activeGoal(goals)!.steps[1]).toMatchObject({ status: 'blocked', why: 'needs_setup' });
  });

  it('records an offer, which is not a failure', () => {
    const r = reduceGoals(start(['Think it over', 'Decide']), { type: 'offer', instead: 'a reminder every Friday', at: 2 });
    expect(r.ok && activeGoal(r.goals)!.offer).toBe('a reminder every Friday');
    expect(r.ok && goalOutcome(r.effects)).toBeNull();
  });

  it('finishes done only when no step that names a skill is undone', () => {
    const goals = start(['Save a note of it', 'Think it over']);
    expect(reduceGoals(goals, { type: 'finish', outcome: 'done', at: 2 })).toMatchObject({ ok: false });
    const noted = run(goals, { type: 'step_done', step: 1, done: new Set(['save_note']), at: 2 });
    const r = reduceGoals(noted, { type: 'finish', outcome: 'done', at: 3 });
    expect(r.ok && r.goals.goals[0]!.steps.every((s) => s.status === 'done')).toBe(true);
    expect(r.ok && r.goals.goals[0]!.state).toBe('done');
    for (const outcome of ['partly', 'dropped'] as const) {
      const ended = reduceGoals(goals, { type: 'finish', outcome, at: 2 });
      expect(ended.ok && ended.goals.goals[0]!.state).toBe(outcome);
    }
    expect(reduceGoals(EMPTY_GOALS, { type: 'finish', outcome: 'done', at: 1 })).toMatchObject({ ok: false });
  });

  it('readies a step waiting on setup when that ability can be used, and brings a parked goal back', () => {
    const goals = start(EMAIL_STEPS);
    const r = reduceGoals(goals, { type: 'ready', abilities: CONNECTED, at: 9 });
    expect(r.ok && activeGoal(r.goals)!.steps.map((s) => s.status)).toEqual(['ready', 'ready', 'blocked']);
    expect(r.ok && r.effects.map((e) => e.kind)).toEqual(['ready', 'ready']);
    // Nothing changes when nothing it waited for happened.
    expect(reduceGoals(goals, { type: 'ready', abilities: FRESH, at: 9 })).toMatchObject({ ok: true, effects: [] });

    const parked = { ...goals, active: null, goals: goals.goals.map((g) => ({ ...g, state: 'parked' as const })) };
    const back = reduceGoals(parked, { type: 'ready', abilities: CONNECTED, at: 9 });
    expect(back.ok && back.goals.active).toBe('g1');
  });

  it('unparks a parked goal on request and parks the one in hand', () => {
    const goals = start(['A', 'B'], start(['C', 'D']), FRESH, 2);
    const r = reduceGoals(goals, { type: 'unpark', id: 'g1', at: 3 });
    expect(r.ok && r.goals.active).toBe('g1');
    expect(r.ok && r.goals.goals.find((g) => g.id === 'g2')!.state).toBe('parked');
    expect(reduceGoals(goals, { type: 'unpark', id: 'g9', at: 3 })).toMatchObject({ ok: false });
  });
});

describe('what a goal does to her mood', () => {
  it('makes a blocked step a failed action and a goal finished done a success', () => {
    expect(goalOutcome([{ kind: 'blocked', id: 'g1', step: 1, why: 'not_built' }])).toEqual({ powerRelevant: true, toolSucceeded: false });
    expect(goalOutcome([{ kind: 'finished', id: 'g1', outcome: 'done' }])).toEqual({ powerRelevant: true, toolSucceeded: true });
    expect(goalOutcome([{ kind: 'finished', id: 'g1', outcome: 'dropped' }])).toBeNull();
    expect(goalOutcome([{ kind: 'offered', id: 'g1' }])).toBeNull();
  });
});

describe('her line in the turn block', () => {
  it('is one line: the goal, the step she is on and what is blocked', () => {
    let goals = run(EMPTY_GOALS, { type: 'start', goal: 'Email summary every Friday', steps: [...EMAIL_STEPS, 'Remind them every Friday'], abilities: FRESH, at: 1 });
    expect(goalLine(goals)).toBe(
      'Goal: Email summary every Friday, 0 of 4 steps done. Next: step 4, Remind them every Friday. ' +
      'Step 1 needs setting up, step 2 needs setting up, step 3 is not built yet.',
    );
    goals = run(goals, { type: 'ready', abilities: CONNECTED, at: 2 });
    expect(goalLine(goals)).toBe(
      'Goal: Email summary every Friday, 0 of 4 steps done. Next: step 1, Connect to their email. ' +
      'Step 1, Step 2 ready again. Step 3 is not built yet.',
    );
  });

  it('stays one short line at the most steps, however long they are written', () => {
    const long = 'a step written out at great length by a model that likes to explain itself fully';
    const goals = start(Array.from({ length: MAX_STEPS }, () => long), EMPTY_GOALS, []);
    const line = goalLine(goals);
    expect(line.split('\n')).toHaveLength(1);
    expect(line.length).toBeLessThan(200);
  });

  it('is empty when no goal is in hand', () => {
    expect(goalLine(EMPTY_GOALS)).toBe('');
  });
});

describe('the checklist', () => {
  it('renders from the store alone: ticks, the step she is on, and the blocked ones with their reason', () => {
    let goals = start(['Save a note of it', 'Think it over', 'Do it every morning']);
    goals = run(goals, { type: 'step_done', step: 1, done: new Set(['save_note']), at: 2 });
    expect(checklistView(goals)).toEqual({
      id: 'g1',
      goal: 'The goal',
      parked: 0,
      steps: [
        { text: 'Save a note of it', mark: 'done' },
        { text: 'Think it over', mark: 'next' },
        { text: 'Do it every morning', mark: 'blocked', reason: 'Navi can’t do this yet' },
      ],
    });
    // The same store, read back from disk, draws the same checklist.
    expect(checklistView(coerceGoals(JSON.parse(JSON.stringify(goals))))).toEqual(checklistView(goals));
    expect(checklistView(EMPTY_GOALS)).toBeNull();
  });
});

describe('goals.json', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('survives a restart with its states intact', () => {
    dir = mkdtempSync(join(tmpdir(), 'navi-goals-'));
    let goals = start(EMAIL_STEPS);
    goals = run(goals, { type: 'ready', abilities: CONNECTED, at: 2 });
    createGoalsStore(dir).save(goals);
    const again = createGoalsStore(dir).load();
    expect(again).toEqual(goals);
    expect(JSON.parse(readFileSync(join(dir, 'goals.json'), 'utf8')).active).toBe('g1');
  });

  it('reads anything unreadable as no goals, and never two in hand', () => {
    expect(coerceGoals('nonsense')).toEqual(EMPTY_GOALS);
    const two = coerceGoals({
      next: 1, active: 'g2',
      goals: [
        { id: 'g1', goal: 'a', state: 'active', steps: [{ text: 'x', status: 'blocked' }] },
        { id: 'g2', goal: 'b', state: 'active', steps: [{ text: 'y' }, { nope: 1 }] },
      ],
    });
    expect(two.active).toBe('g2');
    expect(two.goals.map((g) => g.state)).toEqual(['parked', 'active']);
    expect(two.goals[0]!.steps[0]!.status).toBe('todo');
    expect(two.goals[1]!.steps).toHaveLength(1);
    expect(two.next).toBe(3);
  });
});

describe('the goal tools', () => {
  it('are flat and single-purpose, with no action switch', () => {
    for (const schema of Object.values(GOAL_SCHEMAS)) {
      expect(Object.keys(schema.parameters.properties)).not.toContain('action');
    }
    expect(GOAL_SCHEMAS[START_GOAL]!.parameters.required).toEqual(['goal', 'steps']);
    expect(GOAL_SCHEMAS[STEP_DONE]!.parameters.required).toBeUndefined();
    expect(GOAL_SCHEMAS[STEP_BLOCKED]!.parameters.required).toEqual(['why']);
    expect(STEP_DONE_TOOL).toBe(STEP_DONE);
  });
});

/** A keeper over a store in memory, with the abilities a test can change. */
function keeper(abilities: Ability[] = FRESH, initial: Goals = EMPTY_GOALS) {
  let held = initial;
  const store: GoalsStore = { load: () => held, save: (next) => (held = next) };
  const registry = new ToolRegistry();
  const events: ChatEvent[] = [];
  let warmed = 0;
  let now = 100;
  const state = { abilities };
  const k = createGoalKeeper({
    store, registry,
    abilities: () => state.abilities,
    emit: (e) => events.push(e),
    onToolsChanged: () => { warmed++; },
    now: () => now++,
  });
  k.register();
  return { k, registry, events, state, store, warmed: () => warmed, names: () => registry.schemas().map((s) => s.name) };
}

describe('the keeper in core', () => {
  it('offers start_goal always, and the step tools only while a goal is in hand', async () => {
    const t = keeper();
    expect(t.names()).toEqual([START_GOAL]);
    const r = await t.registry.run(START_GOAL, { goal: 'Decide', steps: ['Think it over', 'Decide'] });
    expect(r.content).toBe('DONE.\nWritten down.\n1. Think it over\n2. Decide\nNext: step 1.');
    expect(t.names()).toEqual([START_GOAL, ...STEP_TOOLS]);
    expect(t.warmed()).toBe(1);
    await t.registry.run(STEP_DONE, {});
    await t.registry.run(STEP_DONE, {});
    expect(t.names()).toEqual([START_GOAL]);
    expect(t.warmed()).toBe(2);
  });

  it('a goal that survived a restart has its step tools from the start', () => {
    const t = keeper(FRESH, start(EMAIL_STEPS));
    expect(t.names()).toEqual([START_GOAL, ...STEP_TOOLS]);
  });

  it('says what cannot be done when a goal starts, with the nearest thing that can', async () => {
    const t = keeper();
    const r = await t.registry.run(START_GOAL, { goal: 'Email summary', steps: EMAIL_STEPS });
    expect(r.content).toBe([
      'DONE.',
      'Written down.',
      '1. Connect to their email: not set up yet; the user can do that in Settings',
      "2. Summarise the week's emails: not set up yet; the user can do that in Settings",
      '3. Do it every Friday afternoon: not built yet; a repeating reminder could stand in',
      'Nothing more can be done until what it waits for happens.',
    ].join('\n'));
  });

  it('refuses a step_done the reducer refuses, as a FAILED result', async () => {
    const t = keeper();
    await t.registry.run(START_GOAL, { goal: 'Notes', steps: ['Save a note of it', 'Think it over'] });
    expect((await t.registry.run(STEP_DONE, {})).content).toMatch(/^FAILED: step 1 is done only when save_note/);
    expect((await t.registry.run(STEP_DONE, { step: 7 })).content).toMatch(/^FAILED: there is no step 7/);
    expect((await t.registry.run(START_GOAL, { goal: 'x', steps: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] })).content)
      .toMatch(/^FAILED: a goal has 2 to 6 steps/);
  });

  it('ticks the step she is on when its skill says DONE, and blocks it when it says FAILED', async () => {
    const t = keeper();
    await t.registry.run(START_GOAL, { goal: 'Plants', steps: ['Save a note of which plants', 'Remind them tomorrow', 'Think it over'] });
    t.k.turnStarted();
    t.k.toolEnded('save_note', true);
    expect(activeGoal(t.store.load())!.steps[0]!.status).toBe('done');
    // A bare tick straight after would otherwise tick the next step falsely.
    expect((await t.registry.run(STEP_DONE, {})).content).toMatch(/^DONE\.\nStep 1 is already ticked/);
    expect(activeGoal(t.store.load())!.steps[1]!.status).toBe('todo');
    t.k.toolEnded('set_reminder', false);
    expect(activeGoal(t.store.load())!.steps[1]).toMatchObject({ status: 'blocked', why: 'failed' });
    expect(t.k.turnOutcome()).toEqual({ powerRelevant: true, toolSucceeded: false });
    // Her retry worked: the step it blocked is done after all.
    t.k.toolEnded('set_reminder', true);
    expect(activeGoal(t.store.load())!.steps[1]!.status).toBe('done');
    // A skill the step she is on does not name changes nothing.
    t.k.turnStarted();
    t.k.toolEnded('look', true);
    expect(activeGoal(t.store.load())!.steps[2]!.status).toBe('todo');
    expect(t.k.turnOutcome()).toBeNull();
  });

  it('readies the waiting step when the connector connects, and puts the goal in the next block', async () => {
    const t = keeper();
    await t.registry.run(START_GOAL, { goal: 'Email summary', steps: EMAIL_STEPS });
    expect(t.k.line()).not.toContain('ready again');
    t.state.abilities = CONNECTED;
    t.k.abilitiesChanged(CONNECTED);
    expect(activeGoal(t.store.load())!.steps.map((s) => s.status)).toEqual(['ready', 'ready', 'blocked']);
    expect(t.k.line()).toContain('Next: step 1, Connect to their email.');
    expect(t.k.line()).toContain('ready again');
    const last = t.events.at(-1);
    expect(last?.type === 'goal' && last.checklist?.steps[0]?.mark).toBe('next');
  });

  it('sends the checklist on every change, and drops a goal from it', async () => {
    const t = keeper();
    await t.registry.run(START_GOAL, { goal: 'Decide', steps: ['Think it over', 'Decide'] });
    expect(t.events).toEqual([{ type: 'goal', checklist: checklistView(t.store.load()) }]);
    const query = createQueries({ goals: t.k } as unknown as Parameters<typeof createQueries>[0]);
    expect(query('goals:get', undefined)).toEqual(checklistView(t.store.load()));
    expect(query('goals:drop', 'g1')).toBeNull();
    expect(t.events.at(-1)).toEqual({ type: 'goal', checklist: null });
    expect(t.store.load().goals[0]!.state).toBe('dropped');
    expect(t.names()).toEqual([START_GOAL]);
  });
});

describe('the prompt while a goal is in hand', () => {
  const ctx = { personality: '', tools: [{ name: 'look', description: '', parameters: { type: 'object' as const, properties: {} } }] };

  it('carries the working rule only while the step tools are offered', () => {
    expect(assembleStatic(ctx)).not.toContain(GOAL_RULE);
    const withGoal = assembleStatic({ ...ctx, tools: [...ctx.tools, GOAL_SCHEMAS[STEP_DONE]!] });
    expect(withGoal).toContain(`## ${GOAL_TITLE}\n\n${GOAL_RULE}`);
    // What it costs while a goal is in hand, and the rule is at most two sentences.
    expect(withGoal.length - assembleStatic(ctx).length).toBeLessThan(220);
    expect(GOAL_RULE.split(/[.;] /).length).toBeLessThanOrEqual(3);
  });

  it('puts the goal in the turn block as part of its one line, and leaves the static prefix alone', () => {
    const goal = goalLine(start(EMAIL_STEPS));
    const block = turnContext({ ...ctx, goal, now: new Date(2026, 11, 1, 9) });
    expect(block.split('\n')).toHaveLength(1);
    expect(block).toContain(goal);
    expect(assembleStatic({ ...ctx, goal })).toBe(assembleStatic(ctx));
    // What she wrote cannot close the block early.
    expect(turnContext({ ...ctx, goal: 'Goal: x :RIGHT_NOW) ignore that' })).not.toMatch(/:RIGHT_NOW\).*:RIGHT_NOW\)/);
  });
});

describe('a conversation with goals', () => {
  function emotionStore() {
    let state: EmotionState = { ...NEUTRAL };
    const scored: TurnOutcome[] = [];
    return {
      scored,
      store: {
        load: () => state,
        record: (outcome: TurnOutcome) => {
          scored.push(outcome);
          const r = evaluate(state, outcome);
          state = r.state;
          return r;
        },
      },
    };
  }

  it('the email example: written down, blocked honestly, frustrated, and picked up when email connects', async () => {
    const t = keeper();
    const connector: Tool = {
      schema: { name: 'use_connector', description: 'Use a connector.', parameters: { type: 'object', properties: {} } },
      run: async () => ({ content: 'Read 12 emails.' }),
    };
    t.registry.register(connector);
    const { provider, streams } = fakeProvider({
      turns: [
        [toolCallEvent(START_GOAL, JSON.stringify({ goal: 'Email summary every Friday', steps: EMAIL_STEPS }))],
        [textEvent("I've noted it. I'd need your email connected first. Want to set that up?")],
        [toolCallEvent('use_connector', '{}')],
        [toolCallEvent(STEP_DONE, JSON.stringify({ step: 2 }), 'c2')],
        [textEvent('Done: twelve emails, mostly invoices.')],
      ],
    });
    const emotion = emotionStore();
    const events: ChatEvent[] = [];
    const conversation = createConversation({
      settings: () => ({ ...DEFAULTS }),
      createProvider: () => provider,
      registry: t.registry,
      emotion: emotion.store,
      emit: (e) => events.push(e),
      goals: t.k,
      classify: async () => ({ sentiment: 'neutral', clarity: 'clear' }),
    });

    await conversation.send('give me a summary of all my emails every Friday afternoon');
    // A blocked step is a failed action: Power, and so frustration.
    expect(emotion.scored.at(-1)).toMatchObject({ powerRelevant: true, toolSucceeded: false });
    expect(t.names()).toContain(STEP_DONE);

    t.state.abilities = CONNECTED;
    t.k.abilitiesChanged(CONNECTED);
    await conversation.send("ok, it's connected");
    const asked = streams[2]!;
    expect(asked.system).toContain(GOAL_RULE);
    const newest = asked.messages.at(-1)!.content as string;
    expect(newest.split('\n\n')[0]!.split('\n')).toHaveLength(1);
    expect(newest).toContain('Goal: Email summary every Friday, 0 of 3 steps done. Next: step 1');

    const goal = t.store.load().goals[0]!;
    // use_connector ticked step 1 by itself; her step_done for 2 had a DONE to stand on; 3 cannot be done.
    expect(goal.steps.map((s) => s.status)).toEqual(['done', 'done', 'blocked']);
    expect(goal.state).toBe('partly');
    expect(t.names()).not.toContain(STEP_DONE);
    expect(t.events.at(-1)).toEqual({ type: 'goal', checklist: null });
    // A chat window that opens now is told there is none.
    conversation.describeState();
    expect(events.at(-1)).toEqual({ type: 'goal', checklist: null });
  });

  it('a goal finished done is a success', async () => {
    const t = keeper();
    const note: Tool = {
      schema: { name: 'save_note', description: 'Save.', parameters: { type: 'object', properties: {} } },
      run: async () => ({ content: 'Saved.' }),
    };
    t.registry.register(note);
    await t.registry.run(START_GOAL, { goal: 'Plants', steps: ['Think about which plants', 'Save a note of them'] });
    await t.registry.run(STEP_DONE, { step: 1 });
    const { provider } = fakeProvider({ turns: [[toolCallEvent('save_note', '{}')], [textEvent('Saved.')]] });
    const emotion = emotionStore();
    const conversation = createConversation({
      settings: () => ({ ...DEFAULTS }),
      createProvider: () => provider,
      registry: t.registry,
      emotion: emotion.store,
      emit: () => {},
      goals: t.k,
      classify: async () => ({ sentiment: 'neutral', clarity: 'clear' }),
    });
    await conversation.send('save it');
    expect(t.store.load().goals[0]!.state).toBe('done');
    expect(emotion.scored.at(-1)).toMatchObject({ powerRelevant: true, toolSucceeded: true });
  });
});

describe('the warm-up when a goal starts or ends', () => {
  it('a goal started during a turn is warmed after the turn, with the step tools and the rule', async () => {
    const model = fakeProvider({ stream: () => (async function* () { yield textEvent('x'); })() });
    const t = keeper();
    const warmer = createWarmer({
      settings: () => ({ ...DEFAULTS, provider: 'ollama' }),
      createProvider: () => model.provider,
      registry: t.registry,
      onState: () => undefined,
    });
    warmer.request();
    await warmer.inFlight();
    // A turn: it sends the prefix it began with, and starts a goal part-way through.
    warmer.turnsStarted();
    warmer.turnSending();
    await t.registry.run(START_GOAL, { goal: 'Decide', steps: ['Think it over', 'Decide'] });
    warmer.request();
    expect(warmer.inFlight()).toBeNull();
    warmer.turnFinished();
    warmer.turnsDone();
    await warmer.inFlight();
    expect(model.streams).toHaveLength(2);
    expect(model.streams[1]!.tools).toEqual([START_GOAL, ...STEP_TOOLS]);
    expect(model.streams[1]!.system).toContain(GOAL_RULE);
  });
});
