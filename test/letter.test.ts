import { describe, expect, it } from 'vitest';
import { LETTER, letterParagraphs, SHORTCUT } from '../src/shared/letter.js';

const all = [LETTER.greeting, ...LETTER.paragraphs, LETTER.signoff, LETTER.promise];

describe('the letter that comes with her', () => {
  it('never names a machine', () => {
    for (const text of all) expect(text).not.toMatch(/NUC|Mac\b|server/i);
  });

  it('names each dimension in the order of its meaning (emotions.md § 2)', () => {
    const moods = all.join(' ');
    expect(moods).toMatch(/courage, wisdom and power/);
    expect(moods).toMatch(/confidence in what you want, her knowledge, and her ability/);
  });

  it('writes the summon key in, once', () => {
    const out = letterParagraphs('⇧⌘N').join(' ');
    expect(out).toContain('Use ⇧⌘N to activate her');
    expect(out).not.toContain(SHORTCUT);
  });

  it('has no em dashes', () => {
    for (const text of all) expect(text).not.toContain('—');
  });
});
