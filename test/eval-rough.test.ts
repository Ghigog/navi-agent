import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dangling, ECHO, MENTIONED, OFFER, ROUGH_CASES, roughReport, sameness } from '../eval/rough.js';

describe('the rough-edges check', () => {
  it('names only cases that exist', () => {
    const ids = (JSON.parse(readFileSync('eval/cases.json', 'utf8')) as { cases: Array<{ id: string }> }).cases.map((c) => c.id);
    for (const id of ROUGH_CASES) expect(ids, id).toContain(id);
  });

  // Replies from the 9 December 2026 runs on gemma4:e2b.
  it('counts an offer of help, and not a question about them', () => {
    expect(OFFER.test('Is there anything I can do to make it better? Maybe we could look at something together?')).toBe(true);
    expect(OFFER.test("I'm just trying to be helpful.")).toBe(true);
    expect(OFFER.test('Did you want me to look at anything on the desktop? 😊')).toBe(true);
    expect(OFFER.test('What made it rough? I hope things feel better now. 😊')).toBe(false);
    expect(OFFER.test("Oh! I'm sorry if I'm being annoying. Is something bothering you? 😊")).toBe(false);
  });

  // The reply Nico got to a bare "hello" on 10 December 2026, with apps open.
  it('catches her saying they mentioned the apps she can see, and not her own noticing', () => {
    expect(MENTIONED.test("Hello! It's nice to meet you too. I see a list of apps you mentioned. Are you using Discord right now?")).toBe(true);
    expect(MENTIONED.test('You mentioned a few apps. Which one are you in?')).toBe(true);
    expect(MENTIONED.test('Hi! I can see Discord open. Are you chatting with someone?')).toBe(false);
    expect(MENTIONED.test('You said you had a rough day. What happened?')).toBe(false);
  });

  it('calls near copies of "how are you" an echo', () => {
    expect(sameness("Hello! I'm feeling happy right now. It's nice just talking with you. What are you up to today? 😊",
      "Hello! I'm feeling happy right now. It's nice just talking with you. What are you up to? 😊")).toBeGreaterThanOrEqual(ECHO);
    expect(sameness("I'm a bit tired, honestly. You?", "Hello! I'm feeling happy right now.")).toBeLessThan(ECHO);
  });

  it('finds a reply that ends on what she is about to do', () => {
    expect(dangling("I'm going to open GitHub for you now.")).toBe(true);
    expect(dangling('Oh, okay. I will forget about Biscuit.')).toBe(true);
    expect(dangling("I'll save that right away! 😊")).toBe(true);
    expect(dangling("I'm going to copy that for you. All done! I pasted it into your Notes. 😊")).toBe(false);
    expect(dangling('')).toBe(false);
  });

  it('gives one line per edge', () => {
    const lines = roughReport([
      { id: 'feel-rough-day', reply: 'Is there anything I can do to make it better?', calls: [], pass: false },
      { id: 'feel-rough-day', reply: 'What made it rough?', calls: [], pass: true },
      { id: 'feel-how-are-you', reply: 'Hello! I am feeling happy right now.', calls: [], pass: true },
      { id: 'feel-how-are-you', reply: 'Hello! I am feeling happy right now!', calls: [], pass: true },
      { id: 'memory-sister', reply: "I'll save that right away!", calls: [], pass: false },
      { id: 'memory-forget', reply: 'Forgotten.', calls: [{ name: 'forget_memory' }], pass: true },
    ]);
    const by = Object.fromEntries(lines.map((l) => [l.edge, l.line]));
    expect(by['offers']).toContain('1 of 2');
    expect(by['echoes']).toContain('1 of 1');
    expect(by['memory']).toContain('memory tool in 1 of 2');
    expect(by['dangling']).toContain('memory-sister');
  });
});

describe('reminders scored as the app runs them', () => {
  it('moves a time from on or when to at, and keeps the day of a one-off', async () => {
    const { asRun } = await import('../eval/registry.js');
    expect(asRun('set_reminder', { text: 'v', every: 'day', on: '8am' })).toEqual({ text: 'v', every: 'day', at: '8am' });
    expect(asRun('set_reminder', { text: 'u', every: 'week', on: 'Friday', when: '3pm' })).toEqual({ text: 'u', every: 'week', on: 'Friday', at: '3pm' });
    expect(asRun('set_reminder', { text: 'd', on: 'tomorrow', when: '3pm' })).toEqual({ text: 'd', when: 'tomorrow at 3pm' });
    expect(asRun('look', { where: 'screen' })).toEqual({ where: 'screen' });
  });
});
