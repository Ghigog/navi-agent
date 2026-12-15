import { describe, expect, it } from 'vitest';
import { takesClick, WORDS_DWELL_MS } from '../src/shared/glass-hit.js';

describe('takesClick', () => {
  it('lets a passing click on her words through to the app underneath', () => {
    expect(takesClick('words', false)).toBe(false);
    expect(takesClick('words', false, WORDS_DWELL_MS - 1)).toBe(false);
  });
  it('takes a click on her words once the pointer has rested on them, or while her window has the keyboard', () => {
    expect(takesClick('words', false, WORDS_DWELL_MS)).toBe(true);
    expect(takesClick('words', true)).toBe(true);
  });
  it('always takes a click on the pill, a card or the goal list', () => {
    expect(takesClick('other', false)).toBe(true);
    expect(takesClick('other', true)).toBe(true);
  });
});
