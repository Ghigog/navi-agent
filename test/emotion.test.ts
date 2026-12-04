/**
 * The emotion engine (emotions.md, the 1 December 2026 design).
 *
 * Every rule here is deterministic, and the clock is passed in, so nothing in this file waits or
 * reads the time.
 */

import { describe as suite, expect, it } from 'vitest';
import { readOutcome } from '../src/agent/sentiment.js';
import {
  asksQuestion,
  coerceState,
  containsCorrection,
  containsHedging,
  deriveRelationship,
  describe,
  DIMENSIONS,
  drift,
  DRIFT_HALF_LIFE_MS,
  emotionColor,
  emotionFor,
  emotionPatterns,
  evaluate,
  EVENTS,
  feelingWords,
  intensityOf,
  makeState,
  MAX_LOVE_DELTA,
  NEW_NAVI,
  newNavi,
  RESTING_POINT,
  saysCannot,
  saysDontKnow,
  settle,
  settleRadius,
  type Emotion,
  type EmotionState,
  type Level,
  type TurnOutcome,
} from '../src/shared/emotion.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** All three High at zero: nothing is missing and nothing is about to flip. */
const well = (over: Parameters<typeof makeState>[0] = {}): EmotionState => makeState(over);

/** Runs outcomes in order, with no clock. */
function play(start: EmotionState, ...outcomes: TurnOutcome[]): EmotionState {
  return outcomes.reduce((state, outcome) => evaluate(state, outcome).state, start);
}

suite('the emotion map (§3)', () => {
  const H: Level = 'high';
  const L: Level = 'low';
  const table: [Level, Level, Level, Emotion][] = [
    [H, H, H, 'happiness'],
    [H, L, H, 'curiosity'],
    [H, H, L, 'boredom'],
    [L, H, H, 'fear'],
    [L, H, L, 'sadness'],
    [L, L, H, 'anger'],
    [H, L, L, 'pain'],
    [L, L, L, 'oblivion'],
  ];

  it.each(table)('courage %s, wisdom %s, power %s is %s', (courage, wisdom, power, emotion) => {
    expect(emotionFor({ courage, wisdom, power })).toBe(emotion);
  });

  it('has no serenity anywhere', () => {
    const emotions = emotionPatterns().map((p) => p.emotion);
    expect(emotions).toHaveLength(8);
    expect(emotions).not.toContain('serenity');
  });

  it('reports which dimensions are Low in each emotion, from the map itself', () => {
    const low = Object.fromEntries(emotionPatterns().map((p) => [p.emotion, p.low]));
    expect(low['happiness']).toEqual([]);
    expect(low['curiosity']).toEqual(['wisdom']);
    expect(low['fear']).toEqual(['courage']);
    expect(low['pain']).toEqual(['wisdom', 'power']);
    expect(low['oblivion']).toEqual(DIMENSIONS);
  });
});

suite('High and Low (§3.1)', () => {
  it('becomes Low at -2 and High at +2', () => {
    expect(settle(-2, 'high')).toBe('low');
    expect(settle(2, 'low')).toBe('high');
    expect(settle(-10, 'high')).toBe('low');
    expect(settle(10, 'low')).toBe('high');
  });

  it('keeps the last state anywhere between them', () => {
    for (const v of [-1.99, -1, 0]) {
      expect(settle(v, 'high')).toBe('high');
      expect(settle(v, 'low')).toBe('low');
    }
    expect(settle(0.01, 'low')).toBe('high');
  });

  it('does not flip her emotion on wobbles around zero', () => {
    // Went ahead, asked, went ahead on the answer: Courage goes 0, 1, -1, 2 and never flips.
    let state = well();
    const seen: Emotion[] = [];
    for (const asked of [false, true, false]) {
      state = evaluate(state, { asked }).state;
      seen.push(state.emotion);
    }
    expect(state.courage).toBe(2);
    expect(seen).toEqual(['happiness', 'happiness', 'happiness']);

    // Asking twice more takes her to 0, which holds, and then to -2, which is the flip.
    state = evaluate(state, { asked: true }).state;
    expect(state.courage).toBe(0);
    expect(state.emotion).toBe('happiness');
    state = evaluate(state, { asked: true }).state;
    expect(state.courage).toBe(-2);
    expect(state.emotion).toBe('fear');
  });

  it('stays Low on the way back up until it is above 0', () => {
    let state = makeState({ courage: -3 });
    state = play(state, { asked: false }, { asked: false }, { asked: false });
    expect(state.courage).toBe(0);
    expect(state.levels.courage).toBe('low');
    state = play(state, { asked: false });
    expect(state.courage).toBe(1);
    expect(state.levels.courage).toBe('high');
    expect(state.emotion).toBe('happiness');
  });
});

suite('intensity (§3.2)', () => {
  it('comes from the lowest value among her Low dimensions', () => {
    expect(intensityOf(makeState({ courage: -4 }))).toBe(1);
    expect(intensityOf(makeState({ courage: -5 }))).toBe(2);
    expect(intensityOf(makeState({ courage: -8 }))).toBe(2);
    expect(intensityOf(makeState({ courage: -9 }))).toBe(3);
    expect(intensityOf(makeState({ courage: -3, power: -9 }))).toBe(3);
  });

  it('ignores a High dimension however low its number', () => {
    // Power at -1 is High: it never crossed -2. Only Courage is Low.
    expect(intensityOf(makeState({ courage: -3, power: -1 }))).toBe(1);
  });

  it('gives the wording of the design', () => {
    expect(feelingWords(makeState({ courage: -4 }))).toBe('a little afraid');
    expect(feelingWords(makeState({ courage: -6 }))).toBe('afraid');
    expect(feelingWords(makeState({ courage: -9 }))).toBe('very afraid');
  });

  it('gives happiness no qualifier', () => {
    expect(intensityOf(well())).toBe(0);
    expect(feelingWords(well())).toBe('happy');
  });

  it('has words for every emotion at every strength', () => {
    for (const { emotion, low } of emotionPatterns()) {
      for (const value of [-3, -6, -10]) {
        const state = makeState(Object.fromEntries(low.map((d) => [d, value])));
        expect(state.emotion).toBe(emotion);
        expect(feelingWords(state)).toMatch(/\S/);
      }
    }
  });
});

suite('the shy start (§10)', () => {
  it('is Courage -4 and Low, Wisdom and Power 0 and High, Love 0', () => {
    expect(NEW_NAVI).toMatchObject({
      courage: -4,
      wisdom: 0,
      power: 0,
      levels: { courage: 'low', wisdom: 'high', power: 'high' },
      loveScore: 0,
      relationshipLevel: 'acquaintance',
      emotion: 'fear',
    });
    expect(feelingWords(NEW_NAVI)).toBe('a little afraid');
  });

  it('hands out a fresh copy each time', () => {
    const a = newNavi();
    a.levels.courage = 'high';
    expect(newNavi()).toEqual(NEW_NAVI);
  });

  it('heals as she gets to know the user', () => {
    // Six clear messages: -4 to +2.
    const state = play(newNavi(), ...Array.from({ length: 6 }, () => ({ asked: false })));
    expect(state.courage).toBe(2);
    expect(state.emotion).toBe('happiness');
  });
});

suite('events (§4.1, §4.3)', () => {
  it('moves nothing on an empty outcome', () => {
    const before = makeState({ courage: 3, wisdom: -4, power: 6, loveScore: 250 });
    const result = evaluate(before, {});
    expect(result.state).toEqual(before);
    expect(result.events).toEqual([]);
    expect(result.loveDelta).toBe(0);
  });

  it('adds to the value it had, never scoring from zero', () => {
    const state = evaluate(makeState({ wisdom: 5 }), { lookupsFound: 1 }).state;
    expect(state.wisdom).toBe(8);
  });

  it('holds a dimension with no event', () => {
    const before = makeState({ courage: 3, wisdom: -4, power: 6 });
    const after = evaluate(before, { skillsWorked: 1 }).state;
    expect(after.courage).toBe(3);
    expect(after.wisdom).toBe(-4);
    expect(after.power).toBe(8);
  });

  it('clamps to -10..+10', () => {
    expect(evaluate(makeState({ power: 9 }), { skillAdded: true }).state.power).toBe(10);
    expect(evaluate(makeState({ power: -9 }), { saidCannot: true }).state.power).toBe(-10);
  });

  it('gives every event exactly one dimension', () => {
    for (const event of Object.values(EVENTS)) expect(DIMENSIONS).toContain(event.dimension);
  });

  suite('Courage', () => {
    it.each([
      ['going ahead without having to ask', { asked: false }, 1],
      ['having to ask what was meant', { asked: true }, -2],
      ['a liked reply', { approved: true }, 3],
      ['a reply marked not liked', { approved: false }, -4],
      ['a correction of what was meant', { corrected: true }, -4],
    ] as [string, TurnOutcome, number][])('%s', (_, outcome, delta) => {
      const after = evaluate(well(), outcome).state;
      expect(after.courage).toBe(delta);
      expect(after.wisdom).toBe(0);
      expect(after.power).toBe(0);
    });

    it('earns +3, not +1, for going ahead on the answer to a question she asked last turn', () => {
      const asked = evaluate(well(), { asked: true }).state;
      const result = evaluate(asked, { asked: false });
      expect(result.events.map((e) => e.name)).toEqual(['answered']);
      expect(result.state.courage).toBe(1);
      // A question she put back at small talk leaves nothing to answer.
      const chatted = evaluate(well(), { askedQuestion: true }).state;
      expect(evaluate(chatted, { asked: false }).events.map((e) => e.name)).toEqual(['wentAhead']);
      // The question is used up: the turn after is an ordinary one.
      expect(evaluate(result.state, { asked: false }).state.courage).toBe(2);
    });

    it('gives no bonus when she has to ask again', () => {
      const asked = evaluate(well(), { askedQuestion: true }).state;
      const again = evaluate(asked, { asked: true });
      expect(again.events.map((e) => e.name)).toEqual(['hadToAsk']);
      expect(again.state.courage).toBe(-2);
    });

    it('is not judged when the turn does not say whether she asked', () => {
      // A failed read, and a press of liked / not liked.
      expect(evaluate(well(), { manner: 'neutral' }).state.courage).toBe(0);
      expect(evaluate(well(), { clarity: 'vague' }).events).toEqual([]);
    });

    it('takes nothing from the read\'s clarity, which is kept and drives nothing (§4.2)', () => {
      expect(evaluate(well(), { asked: false, clarity: 'vague' }).state.courage).toBe(1);
      expect(evaluate(well(), { asked: true, clarity: 'clear' }).state.courage).toBe(-2);
    });

    it('does not take a request with no skill call as a skill she lacks', () => {
      expect(evaluate(well(), { asked: true, needsSkill: true }).events.map((e) => e.name)).toEqual(['hadToAsk']);
      // "Write me a haiku" is a request she answers in words. Only her own "I can't" costs Power.
      expect(evaluate(well(), { asked: false, needsSkill: true }).events.map((e) => e.name)).toEqual(['wentAhead']);
      expect(evaluate(well(), { asked: false, needsSkill: true, saidCannot: true }).events.map((e) => e.name)).toEqual(['wentAhead', 'cannot']);
    });

    it('remembers a turn as a knowledge answer when she looked something up, whatever the read called it', () => {
      const looked = evaluate(well(), { needsKnowledge: false, lookupsFound: 1 }).state;
      expect(looked.lastTurn.knowledge).toBe(true);
    });
  });

  suite('Wisdom', () => {
    it.each([
      ['she looked something up and found it', { lookupsFound: 1 }, 3],
      // Being told is not Wisdom; finding it later is.
      ['she saved what she was told', { savedToMemory: true }, 0],
      ['she said she did not know the answer to a question', { needsKnowledge: true, saidUnknown: true }, -2],
      ['she said "I don\'t know" in chat', { saidUnknown: true }, 0],
      ['she looked, found nothing and said so: counted once', { needsKnowledge: true, lookupsEmpty: 1, saidUnknown: true }, -2],
      ['she looked and found nothing', { lookupsEmpty: 1 }, -2],
      // Answering a question, however it was worded, is not an event: nothing was observed.
      ['she answered a question without looking anything up', { needsKnowledge: true }, 0],
    ] as [string, TurnOutcome, number][])('%s', (_, outcome, delta) => {
      const after = evaluate(well(), outcome).state;
      expect(after.wisdom).toBe(delta);
      expect(after.courage).toBe(0);
      expect(after.power).toBe(0);
    });

    it('counts a second lookup that found it as found', () => {
      const result = evaluate(well(), { lookupsEmpty: 1, lookupsFound: 1 });
      expect(result.events.map((e) => e.name)).toEqual(['found']);
    });

    it('is not judged on a turn that did none of those', () => {
      const result = evaluate(well(), { asked: false, skillsWorked: 2 });
      expect(result.events.some((e) => e.dimension === 'wisdom')).toBe(false);
    });
  });

  suite('Power', () => {
    it.each([
      ['a skill or connector was added', { skillAdded: true }, 5],
      ['a goal finished', { goalFinished: true }, 3],
      ['a skill ran and worked', { skillsWorked: 1 }, 2],
      ['a skill failed', { skillsFailed: 1 }, -3],
      ['a goal step was blocked', { goalBlocked: true }, -3],
      ['the turn hit the ceiling', { hitCeiling: true }, -3],
      ['she said she can\'t', { saidCannot: true }, -4],
    ] as [string, TurnOutcome, number][])('%s', (_, outcome, delta) => {
      const after = evaluate(well(), outcome).state;
      expect(after.power).toBe(delta);
      expect(after.courage).toBe(0);
      expect(after.wisdom).toBe(0);
    });

    it('counts several working skills once, and a failed skill with a blocked step once', () => {
      expect(evaluate(well(), { skillsWorked: 4 }).state.power).toBe(2);
      expect(evaluate(well(), { skillsFailed: 2, goalBlocked: true }).state.power).toBe(-3);
    });

    it('is not judged on plain conversation', () => {
      const result = evaluate(well(), { asked: false, manner: 'kind' });
      expect(result.events.some((e) => e.dimension === 'power')).toBe(false);
      expect(result.state.power).toBe(0);
    });
  });

  suite('corrections', () => {
    it('cost Wisdom when the corrected turn was a knowledge answer', () => {
      const answered = evaluate(well(), { lookupsFound: 1 }).state;
      const result = evaluate(answered, { corrected: true });
      expect(result.events.map((e) => e.name)).toEqual(['factCorrected']);
      expect(result.state.wisdom).toBe(3 - 4);
      expect(result.state.courage).toBe(0);
    });

    it('cost Courage otherwise', () => {
      const chatted = evaluate(well(), { asked: false }).state;
      const result = evaluate(chatted, { corrected: true });
      expect(result.events.map((e) => e.name)).toEqual(['misunderstood']);
      expect(result.state.courage).toBe(1 - 4);
      expect(result.state.wisdom).toBe(0);
    });

    it('cost more than a success earns', () => {
      expect(Math.abs(EVENTS.factCorrected.delta)).toBeGreaterThan(EVENTS.found.delta);
      expect(Math.abs(EVENTS.misunderstood.delta)).toBeGreaterThan(EVENTS.answered.delta);
    });

    it('are found by phrase', () => {
      expect(containsCorrection('No, I meant the other file')).toBe(true);
      expect(containsCorrection("That's not what I asked")).toBe(true);
      expect(containsCorrection('That’s not what I asked')).toBe(true);
      expect(containsCorrection('what did I ask you yesterday?')).toBe(false);
    });
  });

  suite('the liked / not liked control', () => {
    it('feeds Courage and leaves what is remembered of the last turn alone', () => {
      const asked = evaluate(well(), { askedQuestion: true, lookupsFound: 1 }).state;
      const liked = evaluate(asked, { approved: true }).state;
      expect(liked.courage).toBe(3);
      expect(liked.lastTurn).toEqual(asked.lastTurn);
      expect(evaluate(asked, { approved: false }).state.courage).toBe(-4);
    });

    it('has no confidence score to move', () => {
      expect(evaluate(well(), { approved: true }).state).not.toHaveProperty('confidence');
    });
  });

  suite('the read\'s two missing answers', () => {
    it('moves Wisdom on what a lookup returned, never on the question alone', () => {
      expect(evaluate(well(), { needsKnowledge: true }).state.wisdom).toBe(0);
      expect(evaluate(well(), { needsKnowledge: true, lookupsFound: 1 }).state.wisdom).toBe(3);
      expect(evaluate(well(), { needsKnowledge: true, lookupsEmpty: 1 }).state.wisdom).toBe(-2);
    });

    it('does not judge her wording on a turn the read says needed neither', () => {
      const result = evaluate(well(), { needsKnowledge: false, needsSkill: false, saidCannot: true });
      expect(result.events).toEqual([]);
    });

    it('costs Power when she says she cannot on a turn read as a question ("Can you open Terminal?")', () => {
      expect(evaluate(well(), { needsKnowledge: true, needsSkill: false, saidCannot: true }).state.power).toBe(-4);
    });

    it('leaves Power alone on a request answered in words, and costs it when she says she cannot', () => {
      expect(evaluate(well(), { needsSkill: true }).state.power).toBe(0);
      expect(evaluate(well(), { needsSkill: true, saidCannot: true }).state.power).toBe(-4);
      expect(evaluate(well(), { needsSkill: true, skillsWorked: 1 }).state.power).toBe(2);
    });

    it('does not count asking back as a plain answer', () => {
      // "Fix it" is read as a question; "Fix what?" earns no Wisdom and is no knowledge answer.
      const asked = evaluate(well(), { needsKnowledge: true, asked: true });
      expect(asked.events.map((e) => e.name)).toEqual(['hadToAsk']);
      expect(asked.state.wisdom).toBe(0);
      expect(asked.state.lastTurn.knowledge).toBe(false);
    });

    it('marks the turn a knowledge answer for a later correction', () => {
      const answered = evaluate(well(), { needsKnowledge: true }).state;
      expect(evaluate(answered, { corrected: true }).events.map((e) => e.name)).toEqual(['factCorrected']);
    });
  });
});

suite('manner (§4.1 rule 5, §6)', () => {
  it('never moves a dimension', () => {
    for (const manner of ['kind', 'mean', 'neutral'] as const) {
      const before = makeState({ courage: 3, wisdom: -4, power: 6 });
      const after = evaluate(before, { manner }).state;
      expect([after.courage, after.wisdom, after.power]).toEqual([3, -4, 6]);
      expect(after.emotion).toBe(before.emotion);
    }
  });

  it('moves the Love Meter by +2 for kind and -5 for mean', () => {
    expect(evaluate(well(), { manner: 'kind' }).loveDelta).toBe(2);
    expect(evaluate(well(), { manner: 'mean' }).loveDelta).toBe(-5);
    expect(evaluate(well(), { manner: 'neutral' }).loveDelta).toBe(0);
  });

  it('cannot flatter her into recklessness', () => {
    const state = play(newNavi(), ...Array.from({ length: 50 }, () => ({ manner: 'kind' as const })));
    expect(state.courage).toBe(-4);
    expect(state.emotion).toBe('fear');
  });
});

suite('the Love Meter (§5)', () => {
  it('moves by the sum of the turn\'s event deltas plus manner', () => {
    // Clear +1, found +3, a skill worked +2, kind +2.
    const result = evaluate(well(), { asked: false, lookupsFound: 1, skillsWorked: 1, manner: 'kind' });
    expect(result.loveDelta).toBe(8);
    expect(result.state.loveScore).toBe(8);
  });

  it('shrinks when she is left without what she needs', () => {
    // Had to ask -2, said she can't -4, mean -5.
    const result = evaluate(well(), { asked: true, saidCannot: true, manner: 'mean' });
    expect(result.loveDelta).toBe(-11);
  });

  it('is clamped to ±30 an exchange', () => {
    expect(MAX_LOVE_DELTA).toBe(30);
    // Stacked far past what one turn could really hold, to reach the clamp at all.
    const start = makeState({ loveScore: 100 });
    const up = evaluate(start, { skillAdded: true, goalFinished: true, skillsWorked: 1, lookupsFound: 1, savedToMemory: true, asked: false, manner: 'kind' });
    expect(up.loveDelta).toBe(16);

    const down = evaluate(
      { ...start, lastTurn: { askedQuestion: false, knowledge: true } },
      { asked: true, corrected: true, lookupsEmpty: 1, skillsFailed: 1, hitCeiling: true, saidCannot: true, manner: 'mean' },
    );
    // -2 -4 -2 -3 -3 -4 -5 is -23: one turn cannot reach the clamp from the tables as they are.
    expect(down.loveDelta).toBe(-23);
    expect(Math.abs(down.loveDelta)).toBeLessThanOrEqual(MAX_LOVE_DELTA);
  });

  it('counts an event\'s stated delta even when the value was already at its limit', () => {
    const result = evaluate(makeState({ power: 10 }), { skillAdded: true });
    expect(result.state.power).toBe(10);
    expect(result.loveDelta).toBe(5);
  });

  it('stays within -1000..+1000', () => {
    expect(evaluate(makeState({ loveScore: 999 }), { skillAdded: true }).state.loveScore).toBe(1000);
    expect(evaluate(makeState({ loveScore: -999 }), { manner: 'mean' }).state.loveScore).toBe(-1000);
  });

  it('does not decay, and drift never counts toward it', () => {
    const start = makeState({ courage: -8, loveScore: 250, at: 0 });
    const later = drift(start, 30 * DAY);
    expect(later.loveScore).toBe(250);
    expect(evaluate(start, {}, 30 * DAY).loveDelta).toBe(0);
  });

  it('maps onto the five relationships', () => {
    expect(deriveRelationship(-1000)).toBe('nemesis');
    expect(deriveRelationship(-600)).toBe('nemesis');
    expect(deriveRelationship(-599)).toBe('enemy');
    expect(deriveRelationship(-200)).toBe('enemy');
    expect(deriveRelationship(-199)).toBe('acquaintance');
    expect(deriveRelationship(199)).toBe('acquaintance');
    expect(deriveRelationship(200)).toBe('friend');
    expect(deriveRelationship(599)).toBe('friend');
    expect(deriveRelationship(600)).toBe('best_friend');
  });

  it('takes real help, not forty compliments, to make a friend', () => {
    const flattered = play(well(), ...Array.from({ length: 40 }, () => ({ manner: 'kind' as const })));
    expect(flattered.loveScore).toBe(80);
    expect(flattered.relationshipLevel).toBe('acquaintance');
  });
});

suite('drift (§4.4)', () => {
  it('closes half the remaining distance every six hours', () => {
    const start = makeState({ courage: -8, wisdom: 8, at: 0 });
    const six = drift(start, DRIFT_HALF_LIFE_MS);
    expect(six.courage).toBeCloseTo(-4);
    expect(six.wisdom).toBeCloseTo(4);
    const twelve = drift(start, 2 * DRIFT_HALF_LIFE_MS);
    expect(twelve.courage).toBeCloseTo(-2);
    expect(twelve.at).toBe(2 * DRIFT_HALF_LIFE_MS);
  });

  it('gives the same answer in one step or many', () => {
    const start = makeState({ courage: -8, power: 7, loveScore: 300, at: 0 });
    let stepped = start;
    for (let t = HOUR; t <= 10 * HOUR; t += HOUR) stepped = drift(stepped, t);
    const once = drift(start, 10 * HOUR);
    expect(stepped.courage).toBeCloseTo(once.courage);
    expect(stepped.power).toBeCloseTo(once.power);
    expect(stepped.levels).toEqual(once.levels);
  });

  it('rests where the relationship says', () => {
    expect(RESTING_POINT).toEqual({ nemesis: -4, enemy: -2, acquaintance: 0, friend: 3, best_friend: 5 });
    for (const [loveScore, rest] of [[-800, -4], [-300, -2], [0, 0], [300, 3], [800, 5]] as const) {
      const settled = drift(makeState({ courage: 9, wisdom: -9, loveScore, at: 0 }), 60 * DAY);
      expect(settled.courage).toBe(rest);
      expect(settled.wisdom).toBe(rest);
    }
  });

  it('leaves an acquaintance\'s Low dimension at 0 and still Low', () => {
    const settled = drift(makeState({ courage: -6, at: 0 }), 60 * DAY);
    expect(settled.courage).toBe(0);
    expect(settled.levels.courage).toBe('low');
    expect(settled.emotion).toBe('fear');
    // Only help lifts her out: one clear message takes her above 0.
    expect(play(settled, { asked: false }).emotion).toBe('happiness');
  });

  it('leaves an acquaintance\'s High dimension at 0 and still High', () => {
    const settled = drift(makeState({ power: 9, at: 0 }), 60 * DAY);
    expect(settled.power).toBe(0);
    expect(settled.levels.power).toBe('high');
  });

  it('lets a friend recover on her own', () => {
    const start = makeState({ courage: -6, loveScore: 300, at: 0 });
    // After six hours she is at -1.5: better, and still Low.
    expect(drift(start, 6 * HOUR).levels.courage).toBe('low');
    const next = drift(start, DAY);
    expect(next.courage).toBeGreaterThanOrEqual(2);
    expect(next.levels.courage).toBe('high');
    expect(next.emotion).toBe('happiness');
  });

  it('lets an enemy\'s confidence fade on its own', () => {
    const settled = drift(makeState({ courage: 8, wisdom: 8, power: 8, loveScore: -300, at: 0 }), 10 * DAY);
    expect(settled.courage).toBe(-2);
    expect(settled.levels).toEqual({ courage: 'low', wisdom: 'low', power: 'low' });
    expect(settled.emotion).toBe('oblivion');
  });

  it('stamps a state that has never met a clock and moves nothing', () => {
    const start = makeState({ courage: -6, loveScore: 300 });
    expect(start.at).toBeNull();
    const stamped = drift(start, 5 * DAY);
    expect(stamped).toEqual({ ...start, at: 5 * DAY });
  });

  it('does nothing when the clock has not moved, or has gone backwards', () => {
    const start = makeState({ courage: -6, loveScore: 300, at: DAY });
    expect(drift(start, DAY)).toBe(start);
    expect(drift(start, 0)).toBe(start);
  });

  it('is applied before a turn\'s events when the clock is passed in', () => {
    // A friend left for a day has recovered to about +2.4; a clear message adds to that.
    const start = makeState({ courage: -6, loveScore: 300, at: 0 });
    const result = evaluate(start, { asked: false }, DAY);
    expect(result.state.courage).toBeCloseTo(drift(start, DAY).courage + 1);
    expect(result.state.at).toBe(DAY);
    expect(result.loveDelta).toBe(1);
  });

  it('is left out entirely when no clock is passed', () => {
    const start = makeState({ courage: -6, loveScore: 300, at: 0 });
    expect(evaluate(start, {}).state).toEqual(start);
  });
});

suite('the trace that started the audit, replayed (§12)', () => {
  const start = makeState({ courage: -2, wisdom: 1, power: -1 });

  it('starts in Fear', () => {
    expect(start.levels).toEqual({ courage: 'low', wisdom: 'high', power: 'high' });
    expect(start.emotion).toBe('fear');
  });

  // Both messages are chat, so the read leaves `asked` out and no dimension is judged.
  it('"You\'re pretty cute": nothing moves but Love, +2, and Fear holds', () => {
    const cute = evaluate(start, readOutcome({ sentiment: 'kind', clarity: 'clear', type: 'chat' }, {}));
    expect(cute.events).toEqual([]);
    expect(cute.state.courage).toBe(-2);
    expect(cute.state.wisdom).toBe(1);
    expect(cute.state.power).toBe(-1);
    expect(cute.state.emotion).toBe('fear');
    expect(cute.emotionChanged).toBe(false);
    expect(cute.loveDelta).toBe(2);
  });

  it('"actually I think you\'re pretty silly": nothing moves but Love, -5, and Fear holds', () => {
    const cute = evaluate(start, readOutcome({ sentiment: 'kind', clarity: 'clear', type: 'chat' }, {})).state;
    // She echoed "Silly?" back, which is not asking, and chat would not be judged if she had asked.
    const seen = { askedQuestion: asksQuestion('Silly? Hmm. I suppose so.', "Hmm. actually i think you're pretty silly") };
    const silly = evaluate(cute, readOutcome({ sentiment: 'mean', clarity: 'vague', type: 'chat' }, seen));
    expect(silly.events).toEqual([]);
    expect(silly.state.courage).toBe(-2);
    expect(silly.state.wisdom).toBe(1);
    expect(silly.state.power).toBe(-1);
    expect(silly.state.emotion).toBe('fear');
    expect(silly.emotionChanged).toBe(false);
    expect(silly.loveDelta).toBe(-5);
    expect(silly.state.lastTurn.askedQuestion).toBe(false);
  });
});

suite('reading a saved state', () => {
  it('round-trips a state of this shape through JSON', () => {
    const state = evaluate(makeState({ courage: -3, loveScore: 250, at: 1000 }), { askedQuestion: true, lookupsFound: 1 }, 5000).state;
    expect(coerceState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  });

  it('keeps a saved level that the number alone could not give', () => {
    const low = coerceState({ courage: 0, wisdom: 0, power: 0, levels: { courage: 'low', wisdom: 'high', power: 'high' } });
    expect(low.levels.courage).toBe('low');
    expect(low.emotion).toBe('fear');
  });

  it('migrates a file from the old shape', () => {
    // What the audit's trace left on disk: no levels, a confidence score, and no timestamp.
    const old = {
      courage: -4,
      wisdom: 3,
      power: -5,
      emotion: 'sadness',
      loveScore: -54,
      relationshipLevel: 'acquaintance',
      confidence: -12,
    };
    const state = coerceState(old);
    expect(state).toMatchObject({
      courage: -4,
      wisdom: 3,
      power: -5,
      levels: { courage: 'low', wisdom: 'high', power: 'low' },
      emotion: 'sadness',
      loveScore: -54,
      relationshipLevel: 'acquaintance',
      at: null,
      lastTurn: { askedQuestion: false, knowledge: false },
    });
    expect(state).not.toHaveProperty('confidence');
  });

  it('reads an old value inside the hold band by the old rule, High at zero or more', () => {
    const state = coerceState({ courage: -1, wisdom: 0, power: 1, emotion: 'serenity', loveScore: 0, confidence: 0 });
    expect(state.levels).toEqual({ courage: 'low', wisdom: 'high', power: 'high' });
    expect(state.emotion).toBe('fear');
  });

  it('renames nothing by hand: an old "serenity" or "happiness" label is re-derived', () => {
    expect(coerceState({ courage: 5, wisdom: 5, power: 5, emotion: 'serenity' }).emotion).toBe('happiness');
    expect(coerceState({ courage: 5, wisdom: -5, power: 5, emotion: 'happiness' }).emotion).toBe('curiosity');
  });

  it('does not trust a hand-edited label', () => {
    const state = coerceState({ courage: 5, wisdom: 5, power: 5, loveScore: 0, emotion: 'oblivion', relationshipLevel: 'best_friend' });
    expect(state.emotion).toBe('happiness');
    expect(state.relationshipLevel).toBe('acquaintance');
  });

  it('clamps what is out of range and replaces what is not a number', () => {
    const state = coerceState({ courage: 99, wisdom: 'lots', power: -99, loveScore: 5000 });
    expect(state).toMatchObject({ courage: 10, wisdom: 0, power: -10, loveScore: 1000 });
  });

  it.each([null, undefined, 'happy', 7, []])('starts a new Navi from %j', (junk) => {
    expect(coerceState(junk)).toEqual(NEW_NAVI);
  });
});

suite('what her own words are read for', () => {
  it('finds hedging, with either apostrophe', () => {
    expect(containsHedging("Honestly, I'm not sure about that.")).toBe(true);
    expect(containsHedging('I don’t know.')).toBe(true);
    expect(containsHedging('It is Tuesday.')).toBe(false);
  });

  it('hears "I don\'t know" about a thing, not about the message', () => {
    expect(saysDontKnow("I don't know that.")).toBe(true);
    expect(saysDontKnow('I do not know your sister’s name.')).toBe(true);
    expect(saysDontKnow("I don't have that information.")).toBe(true);
    expect(saysDontKnow("I don't know what you mean by that.")).toBe(false);
    expect(saysDontKnow("Oh. I... I don't know what to say to that.")).toBe(false);
    expect(saysDontKnow("I don't know how to do that.")).toBe(false);
    expect(saysDontKnow('The capital of France is Paris.')).toBe(false);
  });

  it('finds her saying she can\'t', () => {
    expect(saysCannot("I can't do that yet.")).toBe(true);
    expect(saysCannot('I am unable to open that.')).toBe(true);
    expect(saysCannot("I can't wait to hear how it goes!")).toBe(false);
  });

  suite('asksQuestion: whether her reply asked something (§4.3)', () => {
    it('finds a question wherever it is in the reply', () => {
      expect(asksQuestion('Which file did you mean?')).toBe(true);
      // An echo of their own words asks for nothing; a real question beside it still counts.
      expect(asksQuestion('Silly? Hmm. I suppose that is one way to put it.', "Hmm. actually i think you're pretty silly")).toBe(false);
      expect(asksQuestion('Fix it? Fix what?', 'fix it')).toBe(true);
      expect(asksQuestion('Fix what?', 'fix it')).toBe(true);
      // Asking with no question mark.
      expect(asksQuestion('I still don\'t know what "it" is. Please tell me what you are referring to so I can help.')).toBe(true);
      expect(asksQuestion('Tell me what needs fixing.')).toBe(true);
      expect(asksQuestion('Tell me more whenever you like.')).toBe(false);
      expect(asksQuestion('Which one? 🙂')).toBe(true);
      // Replies gemma4:e2b gave to "Can you fix it?" and "Make it better.": the ask is not last.
      expect(asksQuestion('Fix what, dear? Tell me what you need me to fix. 😊')).toBe(true);
      expect(asksQuestion("Oh, I'm here. What is it that you'd like me to make better? Tell me what you mean! 😊")).toBe(true);
      expect(asksQuestion('What would you like me to make better?')).toBe(true);
      expect(asksQuestion("Just to make sure I get it right, you'd like me to send an email to Sam?")).toBe(true);
    });

    it('does not count a stock closing question', () => {
      expect(asksQuestion('Hello there! How can I help you today? 😊')).toBe(false);
      expect(asksQuestion("I've saved that. Is there anything else I can help you with?")).toBe(false);
      expect(asksQuestion('That was about the router. Is there something else I can look for?')).toBe(false);
      expect(asksQuestion('I’m well, thank you! How are you?')).toBe(false);
    });

    it('does not count a yes/no offer to do a named thing', () => {
      expect(asksQuestion("I can't send emails. Would you like me to write a draft?")).toBe(false);
      expect(asksQuestion('Shall I save that as a note?')).toBe(false);
      expect(asksQuestion('Do you want me to set a reminder for it?')).toBe(false);
    });

    it('finds nothing in a reply with no question', () => {
      expect(asksQuestion('The capital of Australia is Canberra.')).toBe(false);
      expect(asksQuestion('?')).toBe(false);
      expect(asksQuestion('')).toBe(false);
    });

    it('counts a real question beside a stock one', () => {
      expect(asksQuestion('Which note did you mean? Or is there anything else?')).toBe(true);
    });
  });
});

suite('colour and logs', () => {
  it('maps power to red, courage to green and wisdom to blue', () => {
    expect(emotionColor(10, -10, -10, 1000)).toEqual({ r: 0, g: 255, b: 0 });
    expect(emotionColor(-10, 10, -10, 1000)).toEqual({ r: 0, g: 0, b: 255 });
    expect(emotionColor(-10, -10, 10, 1000)).toEqual({ r: 255, g: 0, b: 0 });
  });

  it('dims with the Love Meter, from 45% to 100%', () => {
    expect(emotionColor(10, 10, 10, -1000).g).toBe(Math.round(255 * 0.45));
    expect(emotionColor(10, 10, 10, 1000).g).toBe(255);
  });

  it('describes a state in one line, with Low dimensions in lower case', () => {
    expect(describe(NEW_NAVI)).toBe('a little afraid (fear) · acquaintance · love 0 · c-4 W0 P0');
    expect(describe(drift(makeState({ courage: -8, at: 0 }), DRIFT_HALF_LIFE_MS))).toContain('c-4');
  });

  it('keeps a stranger at a distance and lets a best friend in close (NAV-182)', () => {
    expect(settleRadius(0)).toBeGreaterThan(settleRadius(1));
    expect(settleRadius(0.5)).toBeGreaterThan(settleRadius(1));
    expect(settleRadius(0.5)).toBeLessThan(settleRadius(0));
    // Out-of-range love is clamped rather than producing a radius past either end.
    expect(settleRadius(-1)).toBe(settleRadius(0));
    expect(settleRadius(2)).toBe(settleRadius(1));
  });
});
