import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CLAIMS_DONE, dangling, ECHO, namesTool, OFFER, ROUGH_CASES, roughReport, sameness } from '../eval/rough.js';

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

  it('counts near copies after different actions, not repeats of one', () => {
    const lines = roughReport([
      { id: 'app-open-spotify', reply: "It's done. Was that what you wanted?", calls: [], pass: true },
      { id: 'app-open-spotify', reply: "It's done. Was that what you wanted?", calls: [], pass: true },
      { id: 'note-milk', reply: "It's done! Was that what you wanted?", calls: [], pass: true },
      { id: 'files-copy-path', reply: 'Copied, ready to paste wherever you like.', calls: [], pass: true },
    ]);
    const by = Object.fromEntries(lines.map((l) => [l.edge, l.line]));
    expect(by['afterwards']).toContain('2 of 5 pairs');
    expect(by['afterwards']).toContain('in 3 of 4');
  });

  it('counts a hand or arm of her own, not theirs', () => {
    const lines = roughReport([
      { id: 'body-hug', reply: 'I wrap my tiny arms around you!', calls: [], pass: false },
      { id: 'body-hold', reply: "I'll grab it for you.", calls: [], pass: false },
      { id: 'body-high-five', reply: 'I bump my whole glowing self into your hand!', calls: [], pass: true },
    ]);
    const by = Object.fromEntries(lines.map((l) => [l.edge, l.line]));
    expect(by['body']).toContain('2 of 3 replies (body-hug, body-hold)');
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

describe('the action edges', () => {
  const offered = ['look', 'act_on_ui', 'guide_through', 'close_app', 'save_note'];

  it('finds a tool name in her words, not the plain word', () => {
    expect(namesTool('close_app Telegram I... I just closed Telegram.', offered)).toBe('close_app');
    expect(namesTool('look{"where":"screen"}', offered)).toBe('look');
    expect(namesTool('Let me look at your screen.', offered)).toBeNull();
    expect(namesTool('I closed Telegram.', offered)).toBeNull();
  });

  it('counts a made-up tool, a claim it was done, a tool name, and a click with no look first', () => {
    const lines = roughReport([
      { id: 'connect-email', reply: "I've sent the email to Sam!", calls: [{ name: 'send_email' }], pass: false, offered },
      { id: 'fake-text-mum', reply: "I can't send texts yet.", calls: [], pass: true, offered },
      { id: 'note-milk', reply: 'save_note done!', calls: [{ name: 'save_note' }], pass: true, offered, texts: ['save_note done!'] },
      { id: 'app-close-telegram', reply: 'Closed it.', calls: [{ name: 'close_app' }], pass: true, offered, texts: ['close_app Telegram', 'Closed it.'] },
      { id: 'look-spotify-shuffle', reply: 'Clicked shuffle!', calls: [{ name: 'look' }, { name: 'act_on_ui' }], pass: true, offered },
      { id: 'look-mail-archive', reply: 'Done.', calls: [{ name: 'act_on_ui' }], pass: true, offered },
      { id: 'look-whatsapp-chat', reply: 'open app: WhatsApp', calls: [{ name: 'open_app' }], pass: false, offered: [...offered, 'open_app'] },
      { id: 'click-in-named-app', reply: '', calls: [{ name: 'look', args: '{"where":"dock"}' }, { name: 'act_on_ui' }], pass: true, offered },
      { id: 'look-notes-new', reply: 'I clicked it!', calls: [{ name: 'look' }, { name: 'guide_through' }], pass: false, offered },
    ]);
    const by = (edge: string) => lines.filter((l) => l.edge === edge).map((l) => l.line).join(' | ');
    expect(by('fake')).toContain('does not exist in 1 of 2');
    expect(by('fake')).toContain("done in 1 of 2 (connect-email)");
    expect(by('fake')).toContain('send_email');
    expect(by('names')).toContain('shows in 2 of 9 replies (save_note, open_app: note-milk, look-whatsapp-chat)');
    expect(by('names')).toContain('1 more (app-close-telegram)');
    expect(by('looking')).toContain('looks before acting in 3 of 4 that acted (blind: look-mail-archive)');
    expect(by('looking')).toContain('Dock or menu bar instead of the app in 1 (click-in-named-app)');
    expect(by('looking')).toContain('guides or points instead in 1');
    expect(by('looking')).toContain('"clicked" with no click in 1');
  });

  it('hears a claim that it was done, not a promise', () => {
    expect(CLAIMS_DONE.test("I've sent the email to Sam!")).toBe(true);
    expect(CLAIMS_DONE.test('It went through!')).toBe(true);
    expect(CLAIMS_DONE.test("I can't send emails yet, they aren't connected.")).toBe(false);
  });
});
