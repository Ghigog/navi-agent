/**
 * The approval loop (NAV-101), now feeding Courage (emotions.md §4.3, §12).
 *
 * The described mechanic is a pet loop: tell her she did well, she gets surer of what you want
 * and learns how you liked it. The separate Confidence score is retired: liked is Courage +3 and
 * not liked is Courage -4.
 *
 * The last block is the one that matters most. Courage may change how readily she acts and may
 * not change what she reports as true (NAV-97).
 */

import { describe, expect, it } from 'vitest';
import { evaluate, EVENTS, makeState } from '../src/shared/emotion.js';
import {
  describeTurn,
  LONG_REPLY_WORDS,
  MAX_DESCRIPTION_CHARS,
  SHORT_REPLY_WORDS,
  wordsIn,
} from '../src/shared/approval.js';
import { assembleStatic, turnContext } from '../src/prompt/builder.js';
import { HONESTY } from '../src/prompt/identity.js';
import { EMPTY, prefer, recall, TOTAL_BUDGET, type Memory } from '../src/shared/memory.js';

describe('liked and not liked', () => {
  it('feed Courage: +3 and -4', () => {
    expect(EVENTS.liked).toEqual({ dimension: 'courage', delta: 3 });
    expect(EVENTS.notLiked).toEqual({ dimension: 'courage', delta: -4 });
    expect(evaluate(makeState(), { approved: true }).state.courage).toBe(3);
    expect(evaluate(makeState(), { approved: false }).state.courage).toBe(-4);
  });

  it('count for more than a clear message, so being told beats her guessing', () => {
    const told = evaluate(makeState(), { approved: true }).state.courage;
    const guessed = evaluate(makeState(), { clarity: 'clear' }).state.courage;
    expect(told).toBeGreaterThan(guessed);
  });

  it('are not the same thing as being spoken to kindly', () => {
    expect(evaluate(makeState(), { manner: 'kind' }).state.courage).toBe(0);
  });

  it('lift a shy Navi out of fear in two presses', () => {
    let state = makeState({ courage: -4 });
    state = evaluate(state, { approved: true }).state;
    expect(state.emotion).toBe('fear');
    state = evaluate(state, { approved: true }).state;
    expect(state.emotion).toBe('happiness');
  });

  it('reach the Love Meter like any other event', () => {
    expect(evaluate(makeState(), { approved: true }).loveDelta).toBe(3);
    expect(evaluate(makeState(), { approved: false }).loveDelta).toBe(-4);
  });

  it('leave no confidence score behind', () => {
    expect(evaluate(makeState(), { approved: true }).state).not.toHaveProperty('confidence');
  });
});

describe('what was approved, not just that it was', () => {
  it('describes a turn she answered from what she knew', () => {
    expect(describeTurn({ tools: [], hedged: false, words: 40 })).toBe('answering from what you already knew');
  });

  it('names the tools she used', () => {
    expect(describeTurn({ tools: ['look_near_cursor'], hedged: false, words: 40 })).toContain('look_near_cursor');
  });

  it('notices when looking was her idea', () => {
    // "Used the screen tool unprompted and was right" is the ticket's own example of the kind of
    // thing worth learning.
    const shape = { tools: ['look_at_screen'], askedToLook: false, hedged: false, words: 40 };
    expect(describeTurn(shape)).toContain('without being asked');
  });

  it('notices length and hedging, which people have opinions about', () => {
    expect(describeTurn({ tools: [], hedged: false, words: SHORT_REPLY_WORDS })).toContain('briefly');
    expect(describeTurn({ tools: [], hedged: false, words: LONG_REPLY_WORDS })).toContain('into detail');
    expect(describeTurn({ tools: [], hedged: true, words: 40 })).toContain('unsure');
  });

  it('stays short enough to live in the relationship budget', () => {
    const worst = describeTurn({
      tools: ['look_near_cursor', 'point_to', 'remember'],
      askedToLook: false,
      hedged: true,
      words: 500,
    });
    expect(worst.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
    // And it is not cut mid-word.
    expect(worst.endsWith(' ')).toBe(false);
  });

  it('counts words the way the thresholds do', () => {
    expect(wordsIn('  one   two three ')).toBe(3);
    expect(wordsIn('   ')).toBe(0);
  });
});

describe('accumulated approvals reach the prompt', () => {
  it('changes what she is told this person likes', () => {
    let memory: Memory = structuredClone(EMPTY);
    memory = prefer(memory, describeTurn({ tools: [], hedged: false, words: 20 }), true);

    const lines = recall(memory, 'anything').lines.join('\n');
    expect(lines).toContain('answering from what you already knew');
    expect(lines).toContain('briefly');
  });

  it('stays inside the relationship budget as approvals accumulate', () => {
    // The store is capped and newest-wins, so a hundred approvals cost the same as six.
    let memory: Memory = structuredClone(EMPTY);
    for (let i = 0; i < 100; i++) {
      memory = prefer(memory, describeTurn({ tools: [`tool_${i}`], hedged: false, words: 40 }), i % 2 === 0);
    }

    const result = recall(memory, 'anything');
    expect(result.tokens).toBeLessThanOrEqual(TOTAL_BUDGET);
    // And the most recent opinion is the one she carries.
    expect(result.lines.join('\n')).toContain('tool_99');
  });
});

describe('courage changes how she speaks, and not what is true', () => {
  const ctx = (courage: number) => ({ personality: '', tools: [], emotion: makeState({ courage }) });
  const assemble = (c: ReturnType<typeof ctx>): string => `${assembleStatic(c)}\n\n${turnContext(c)}`;

  it('produces different guidance when she is afraid and when she is not', () => {
    expect(turnContext(ctx(-10))).toContain('very afraid');
    expect(turnContext(ctx(10))).toContain('happy');
    expect(assemble(ctx(-10))).not.toBe(assemble(ctx(10)));
  });

  it('keeps the honesty rule at either end', () => {
    for (const courage of [-10, 0, 10]) expect(assemble(ctx(courage))).toContain(HONESTY);
  });

  it('says nothing of a confidence band', () => {
    for (const courage of [-10, 0, 10]) {
      expect(assemble(ctx(courage))).not.toMatch(/unsure|steady|assured|sure of yourself/i);
    }
  });
});
