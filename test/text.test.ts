import { describe, expect, it } from 'vitest';
import { unquoteWhole } from '../src/shared/text.js';

describe('a reply wrapped in quotes', () => {
  it('comes out without them', () => {
    expect(unquoteWhole('"That was a bit sudden."')).toBe('That was a bit sudden.');
    expect(unquoteWhole('\u201cThat was... gentle.\u201d')).toBe('That was... gentle.');
  });
  it('keeps quotes inside a reply, and two quoted parts', () => {
    expect(unquoteWhole('She said "no."')).toBe('She said "no."');
    expect(unquoteWhole('"Hi," I said, "there."')).toBe('"Hi," I said, "there."');
    expect(unquoteWhole('"')).toBe('"');
  });
});
