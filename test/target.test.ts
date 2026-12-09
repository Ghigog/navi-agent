import { describe, expect, it } from 'vitest';
import { readTarget, targetRefusal, twin } from '../src/prompt/target.js';

describe('the second look before a click', () => {
  it('lets her pick go when the read names it', () => {
    expect(readTarget('e1', 'e1')).toEqual({ kind: 'same' });
    expect(targetRefusal(readTarget(' E1.', 'e1'), 'e1')).toBeNull();
  });

  it('stops a click on something they did not ask for', () => {
    expect(readTarget('none', 'e2')).toEqual({ kind: 'none' });
    expect(targetRefusal({ kind: 'none' }, 'e2')).toMatch(/^Nothing was done/);
  });

  it('stops a click when two could be meant, and asks', () => {
    expect(readTarget('two', 'e1')).toEqual({ kind: 'two' });
    expect(readTarget('e1 or e2', 'e1')).toEqual({ kind: 'two' });
    expect(targetRefusal({ kind: 'two' }, 'e1')).toMatch(/Ask them which one/);
  });

  it('points her at the other item when the read names a different one', () => {
    expect(readTarget('e3', 'e1')).toEqual({ kind: 'other', id: 'e3' });
  });

  it('lets her pick stand when there was no reading', () => {
    expect(targetRefusal(readTarget(null, 'e1'), 'e1')).toBeNull();
    expect(targetRefusal(readTarget('hmm', 'e1'), 'e1')).toBeNull();
  });

  it('knows two items that say the same thing are a choice, not a click', () => {
    const seen = 'Read around the cursor (3 items):\n<<<SCREEN\ne1 button "+" — at the cursor\ne2 button "+" — at the cursor\ne3 text "Bookmarks" — above the cursor\nSCREEN>>>';
    expect(twin(seen, 'e1')).toBe(true);
    expect(twin(seen, 'e3')).toBe(false);
    expect(twin('e1 button "New Tab" — at the cursor\ne2 button "Close Tab" — left of the cursor', 'e1')).toBe(false);
  });
});
