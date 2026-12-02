import { describe, expect, it } from 'vitest';
import { LETTER } from '../src/shared/letter.js';

const all = [LETTER.greeting, ...LETTER.paragraphs, LETTER.signoff, LETTER.postscript, LETTER.promise];

describe('the letter that comes with her', () => {
  it('never names a machine', () => {
    for (const text of all) expect(text).not.toMatch(/NUC|Mac|server/i);
  });

  it('does not promise she forgets: she has memory', () => {
    for (const text of all) expect(text).not.toMatch(/chat log|forget|drifts away/i);
    expect(all.join(' ')).toMatch(/remembers what you tell her/);
  });

  it('keeps the one hard line: no mood makes her lie', () => {
    expect(all.join(' ')).toMatch(/never lie to you/);
  });

  it('is written in her house style: no em dashes', () => {
    for (const text of all) expect(text).not.toContain('—');
  });
});
