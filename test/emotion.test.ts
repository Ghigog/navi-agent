/**
 * The emotion engine (emotions.md, the 1 December 2026 design).
 *
 * Every rule here is deterministic, and the clock is passed in, so nothing in this file waits or
 * reads the time.
 */

import { describe as suite, expect, it } from 'vitest';
import { readOutcome } from '../src/agent/sentiment.js';
import { triforceLevels } from '../src/shared/triforce.js';
import {
  coerceState,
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
  settle,
  settleRadius,
  paceFor,
  PACE_MAX,
  PACE_MIN,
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
    // A skill worked, one failed, one worked: Power goes 0, 2, -1, 1 and never flips.
    let state = well();
    const seen: Emotion[] = [];
    for (const outcome of [{ skillsWorked: 1 }, { skillsFailed: 1 }, { skillsWorked: 1 }]) {
      state = evaluate(state, outcome).state;
      seen.push(state.emotion);
    }
    expect(state.power).toBe(1);
    expect(seen).toEqual(['happiness', 'happiness', 'happiness']);

    // Another failure takes her to -2, which is the flip.
    state = evaluate(state, { skillsFailed: 1 }).state;
    expect(state.power).toBe(-2);
    expect(state.emotion).toBe('boredom');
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
    expect(evaluate(makeState({ power: -9 }), { skillsFailed: 1 }).state.power).toBe(-10);
  });

  it('gives every event exactly one dimension', () => {
    for (const event of Object.values(EVENTS)) expect(DIMENSIONS).toContain(event.dimension);
  });

  suite('Courage', () => {
    it.each([
      ['going ahead without having to ask', { asked: false }, 1],
      // Asking is how she finds out, not a failure: it costs nothing.
      ['having to ask what was meant', { asked: true }, 0],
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
      expect(result.state.courage).toBe(3);
      // A question she put back at small talk leaves nothing to answer.
      const chatted = evaluate(well(), { askedQuestion: true }).state;
      expect(evaluate(chatted, { asked: false }).events.map((e) => e.name)).toEqual(['wentAhead']);
      // The question is used up: the turn after is an ordinary one.
      expect(evaluate(result.state, { asked: false }).state.courage).toBe(4);
    });

    it('gives no bonus when she has to ask again', () => {
      const asked = evaluate(well(), { askedQuestion: true }).state;
      const again = evaluate(asked, { asked: true });
      expect(again.events).toEqual([]);
      expect(again.state.courage).toBe(0);
    });

    it('earns a little when the answer to her question sets her straight: the check caught it', () => {
      const asked = evaluate(well(), { asked: true }).state;
      const result = evaluate(asked, { corrected: true });
      expect(result.events.map((e) => e.name)).toEqual(['caught']);
      expect(result.state.courage).toBe(1);
    });

    it('is not judged when the turn does not say whether she asked', () => {
      // A failed read, and a press of liked / not liked.
      expect(evaluate(well(), { manner: 'neutral' }).state.courage).toBe(0);
      expect(evaluate(well(), { fit: 'odd' }).events).toEqual([]);
    });

    it('scores the same whatever the fit word: fit decides whether Courage is judged, not by how much', () => {
      expect(evaluate(well(), { asked: false, fit: 'odd' }).state.courage).toBe(1);
      expect(evaluate(well(), { asked: true, fit: 'fits' }).state.courage).toBe(0);
    });

    it('does not take a request with no skill call as a skill she lacks', () => {
      expect(evaluate(well(), { asked: true, needsSkill: true }).events).toEqual([]);
      // "Write me a haiku" is a request she answers in words. Only a skill that failed costs Power.
      expect(evaluate(well(), { asked: false, needsSkill: true }).events.map((e) => e.name)).toEqual(['wentAhead']);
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
      ['she said she did it and no skill ran', { saidNotDone: true }, -3],
      ['she told them what she needs', { askedForHelp: true }, 1],
      ['something that had failed now worked', { skillsWorked: 1, needMet: true }, 6],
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

    it('does not count said-and-not-done on top of a skill that ran', () => {
      expect(evaluate(well(), { saidNotDone: true, skillsFailed: 1 }).state.power).toBe(-3);
      expect(evaluate(well(), { saidNotDone: true, skillsWorked: 1 }).state.power).toBe(2);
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

    it('after a question of hers are the check working, not a misunderstanding', () => {
      const asked = evaluate(well(), { asked: true }).state;
      expect(evaluate(asked, { corrected: true }).state.courage).toBe(EVENTS.caught.delta);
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

    it('never judges her wording: a request answered in words leaves Power alone', () => {
      expect(evaluate(well(), { needsSkill: true }).state.power).toBe(0);
      expect(evaluate(well(), { needsSkill: true, skillsWorked: 1 }).state.power).toBe(2);
    });

    it('does not count asking back as a plain answer', () => {
      // "Fix it" is read as a question; "Fix what?" earns no Wisdom and is no knowledge answer.
      const asked = evaluate(well(), { needsKnowledge: true, asked: true });
      expect(asked.events).toEqual([]);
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
  it('kind and neutral never move a dimension', () => {
    for (const manner of ['kind', 'neutral'] as const) {
      const before = makeState({ courage: 3, wisdom: -4, power: 6 });
      const after = evaluate(before, { manner }).state;
      expect([after.courage, after.wisdom, after.power]).toEqual([3, -4, 6]);
      expect(after.emotion).toBe(before.emotion);
    }
  });

  it('mean hurts: Courage and Power fall by 3, and Wisdom is left alone', () => {
    const result = evaluate(makeState({ courage: 3, wisdom: -4, power: 6 }), { manner: 'mean' });
    expect(result.events.map((e) => e.name)).toEqual(['stung', 'helpless']);
    expect([result.state.courage, result.state.wisdom, result.state.power]).toEqual([0, -4, 3]);
  });

  it('a happy friend shrugs off one insult and is sad after a second and a hit she fled', () => {
    const friend = makeState({ courage: 5, wisdom: 5, power: 5, loveScore: 500 });
    expect(play(friend, { manner: 'mean' }).emotion).toBe('happiness');
    // After insults not yet put right, a hit is a second hurt (the store says so: `hitAgain`).
    expect(play(friend, { manner: 'mean' }, { manner: 'mean' }, { hit: 'fled', hitAgain: true }).emotion).toBe('sadness');
  });

  it('a new Navi who is insulted is sad, not only afraid', () => {
    expect(evaluate(newNavi(), { manner: 'mean' }).state.emotion).toBe('sadness');
  });

  it('a first hit puzzles her, a hit again also shakes her, and Power goes by what she did about it', () => {
    const start = makeState({ courage: 3, wisdom: 3, power: 3 });
    const after = (hit: 'back' | 'fled' | 'took', hitAgain = false) => {
      const s = evaluate(start, { hit, ...(hitAgain ? { hitAgain } : {}) }).state;
      return [s.courage, s.wisdom, s.power];
    };
    expect(after('took')).toEqual([3, 0, 3]);
    expect(after('fled')).toEqual([3, 0, 0]);
    expect(after('back')).toEqual([3, 0, 6]);
    expect(after('took', true)).toEqual([0, 0, 3]);
    expect(evaluate(start, { hit: 'fled' }).loveDelta).toBe(-6);
    expect(evaluate(start, { hit: 'fled', hitAgain: true }).loveDelta).toBe(-9);
  });

  it('one hard hit leaves a happy Navi puzzled, not hurt', () => {
    const happy = makeState({ courage: 3, wisdom: 0, power: 7 });
    expect(evaluate(happy, { hit: 'took' }).state.emotion).toBe('curiosity');
  });

  it('hit again and again, one who fights back grows angry and one who flees goes empty', () => {
    const hits = (hit: 'back' | 'fled') => play(newNavi(), { hit }, { hit }, { hit });
    expect(hits('back').emotion).toBe('anger');
    expect(hits('fled').emotion).toBe('oblivion');
  });

  it('a hit is not a turn: what is remembered of the last one stands', () => {
    const asked = evaluate(well(), { asked: true }).state;
    expect(evaluate(asked, { hit: 'took' }).state.lastTurn).toEqual(asked.lastTurn);
  });

  it('moves the Love Meter by +2 for kind, and by -5 and the hurt for mean', () => {
    expect(evaluate(well(), { manner: 'kind' }).loveDelta).toBe(2);
    expect(evaluate(well(), { manner: 'mean' }).loveDelta).toBe(-11);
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
    // A skill failed -3, mean -5 and the hurt -6. Having to ask costs nothing.
    const result = evaluate(well(), { asked: true, skillsFailed: 1, manner: 'mean' });
    expect(result.loveDelta).toBe(-14);
  });

  it('is clamped to ±30 an exchange', () => {
    expect(MAX_LOVE_DELTA).toBe(30);
    // Stacked far past what one turn could really hold, to reach the clamp at all.
    const start = makeState({ loveScore: 100 });
    const up = evaluate(start, { skillAdded: true, goalFinished: true, skillsWorked: 1, lookupsFound: 1, savedToMemory: true, asked: false, manner: 'kind' });
    expect(up.loveDelta).toBe(16);

    const down = evaluate(
      { ...start, lastTurn: { askedQuestion: false, knowledge: true } },
      { corrected: true, lookupsEmpty: 1, skillsFailed: 1, hitCeiling: true, manner: 'mean' },
    );
    // -4 -2 -3 -3, the hurt -3 -3, and -5 is -23: one turn cannot reach the clamp from the tables as they are.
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
    const cute = evaluate(start, readOutcome({ sentiment: 'kind', fit: 'fits', type: 'chat' }, {}));
    expect(cute.events).toEqual([]);
    expect(cute.state.courage).toBe(-2);
    expect(cute.state.wisdom).toBe(1);
    expect(cute.state.power).toBe(-1);
    expect(cute.state.emotion).toBe('fear');
    expect(cute.emotionChanged).toBe(false);
    expect(cute.loveDelta).toBe(2);
  });

  it('"actually I think you\'re pretty silly": it hurts, and Fear turns to Sadness', () => {
    const cute = evaluate(start, readOutcome({ sentiment: 'kind', fit: 'fits', type: 'chat' }, {})).state;
    // She echoed "Silly?" back, which the read does not take for asking, and chat is not judged.
    const seen = { askedQuestion: false };
    const silly = evaluate(cute, readOutcome({ sentiment: 'mean', fit: 'fits', type: 'chat' }, seen));
    expect(silly.events.map((e) => e.name)).toEqual(['stung', 'helpless']);
    expect(silly.state.courage).toBe(-5);
    expect(silly.state.wisdom).toBe(1);
    expect(silly.state.power).toBe(-4);
    expect(silly.state.emotion).toBe('sadness');
    expect(silly.emotionChanged).toBe(true);
    expect(silly.loveDelta).toBe(-11);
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

  it('moves slowly when the Love Meter is low and quickly when it is high, by degrees rather than in steps', () => {
    expect(paceFor(0)).toBeCloseTo(PACE_MIN);
    expect(paceFor(1)).toBeCloseTo(PACE_MAX);
    expect(paceFor(0.5)).toBeCloseTo(1);
    // A new Navi, a stranger on an untouched meter, moves at her usual pace.
    expect(paceFor(triforceLevels(NEW_NAVI).love)).toBeCloseTo(1);
    expect(paceFor(0.9)).toBeGreaterThan(paceFor(0.5));
    expect(paceFor(0.2)).toBeLessThan(paceFor(0.5));
    for (let m = 0; m < 1; m += 0.01) expect(Math.abs(paceFor(m + 0.01) - paceFor(m))).toBeLessThan(0.03);
    // Out of range or not a number, nothing runs away.
    expect(paceFor(5)).toBeCloseTo(PACE_MAX);
    expect(paceFor(Number.NaN)).toBe(1);
  });
});

suite('skills she checks (§4.3)', () => {
  const names = (outcome: TurnOutcome) => evaluate(makeState(), outcome).events.map((e) => e.name);

  it('a yes to something new raises Courage and Power', () => {
    const after = evaluate(makeState(), { skill: 'learned' }).state;
    expect(names({ skill: 'learned' })).toEqual(['skillConfirmed', 'skillLearned']);
    expect(after.courage).toBe(EVENTS.skillConfirmed.delta);
    expect(after.power).toBe(EVENTS.skillLearned.delta);
  });

  it('a yes to a skill she knew raises Courage only', () => {
    expect(names({ skill: 'confirmed' })).toEqual(['skillConfirmed']);
  });

  it('a no lowers both, and a correction read of the same message is not counted again', () => {
    expect(names({ skill: 'rejected', corrected: true })).toEqual(['skillRejected', 'skillWrong']);
    const after = evaluate(makeState(), { skill: 'rejected', corrected: true }).state;
    expect(after.courage).toBeLessThan(0);
    expect(after.power).toBeLessThan(0);
  });

  it('no answer moves nothing', () => {
    expect(names({})).toEqual([]);
  });
});
