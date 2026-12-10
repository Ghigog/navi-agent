import { describe, expect, it } from 'vitest';
import { takesClick } from '../src/shared/glass-hit.js';

describe('takesClick', () => {
  it('lets a click on her words through to the app underneath unless her window has the keyboard', () => {
    expect(takesClick('words', false)).toBe(false);
    expect(takesClick('words', true)).toBe(true);
  });
  it('always takes a click on the pill, a card or the goal list', () => {
    expect(takesClick('other', false)).toBe(true);
    expect(takesClick('other', true)).toBe(true);
  });
});
