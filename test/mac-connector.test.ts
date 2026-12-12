import { describe, expect, it } from 'vitest';
import { createMacTools, MAC_TOOLS, type MacPort } from '../src/agent/mac-tools.js';
import { DESKTOP_TOOLS } from '../src/core/desktop-tools.js';
import { createGate } from '../src/main/gate.js';
import { createMacConnector, EVENTS, INBOX, PROBE, SEND_EMAIL, SEND_IMESSAGE } from '../src/main/mac-connector.js';
import type { RunResult } from '../src/main/voice.js';
import { abilities } from '../src/shared/abilities.js';
import {
  allowedMacApps,
  calendarText,
  dayName,
  failureOf,
  inboxText,
  macCapabilities,
  macStatusLine,
  pickRecipient,
} from '../src/shared/mac-connector.js';
import type { Action } from '../src/shared/policy.js';
import { coerce } from '../src/shared/settings.js';

// 12 Dec 2026, 10:00 local.
const NOW = new Date(2026, 11, 12, 10, 0).getTime();
const at = (day: number, h: number, m = 0): number => new Date(2026, 11, day, h, m).getTime();

describe('what macOS answered', () => {
  it('tells a refusal, a missing app and anything else apart', () => {
    expect(failureOf('execution error: Not authorized to send Apple events to Mail. (-1743)', 1).reason).toBe('not-allowed');
    expect(failureOf("execution error: Application can't be found. (-2700)", 1).reason).toBe('missing');
    expect(failureOf('execution error: Error: Can\'t get object. (-1728)', 1)).toEqual({ reason: 'failed', detail: "Error: Can't get object." });
    expect(failureOf('', 3)).toEqual({ reason: 'failed', detail: 'osascript exited 3' });
  });

  it('keeps only the apps it knows, and offers a capability per app with tools', () => {
    expect(allowedMacApps('mail, Calendar, Notes')).toEqual(['Mail', 'Calendar']);
    expect(allowedMacApps('')).toEqual([]);
    expect(macCapabilities(['Mail', 'Contacts', 'Messages'])).toEqual(['mail', 'messages']);
    expect(macStatusLine({ Mail: 'allowed', Calendar: 'not-allowed', Contacts: 'allowed', Messages: 'missing' })).toBe('Mail, Contacts · not allowed: Calendar');
  });

  it('is a setting that survives a settings file', () => {
    expect(coerce({ macApps: ' Mail, Calendar ' }).macApps).toBe('Mail, Calendar');
    expect(coerce({}).macApps).toBe('');
  });
});

describe('what she is shown', () => {
  it('names days around today', () => {
    expect(dayName(at(12, 8), NOW)).toBe('today');
    expect(dayName(at(13, 8), NOW)).toBe('tomorrow');
    expect(dayName(at(11, 23), NOW)).toBe('yesterday');
    expect(dayName(at(15, 8), NOW)).toBe('Tue 15 Dec');
  });

  it('quotes each email, newest first as given', () => {
    const text = inboxText([
      { from: 'Sam Lee <sam@example.com>', subject: 'Lunch?', at: at(12, 9, 12), unread: true, text: 'Are we still on?' },
      { from: 'Bank', subject: 'Statement', at: at(10, 7), unread: false, text: '' },
    ], '', NOW);
    expect(text).toBe('Newest in their inbox in Mail:\n1. From Sam Lee <sam@example.com>, "Lunch?", today 09:12, unread. It says: "Are we still on?"\n2. From Bank, "Statement", Thu 10 Dec 07:00.');
    expect(inboxText([], 'sam', NOW)).toBe('No email in their inbox in Mail matches "sam".');
    expect(inboxText([], '', NOW)).toBe('Their inbox in Mail is empty.');
  });

  it('lists events by day, in time order', () => {
    const from = at(12, 0);
    const text = calendarText([
      { title: 'Dentist', start: at(13, 15), end: at(13, 16), allDay: false, where: 'High St', calendar: 'Home' },
      { title: 'Standup', start: at(12, 9), end: at(12, 9, 15), allDay: false, where: '', calendar: 'Work' },
      { title: 'Holiday', start: at(12, 0), end: at(13, 0), allDay: true, where: '', calendar: 'Home' },
    ], from, 2, NOW);
    expect(text).toBe('Today: all day Holiday (Home); 09:00–09:15 Standup (Work).\nTomorrow: 15:00–16:00 Dentist at High St (Home).');
    expect(calendarText([], from, 1, NOW)).toBe('Nothing is on their calendar today.');
    expect(calendarText([], from, 3, NOW)).toBe('Nothing is on their calendar for the next 3 days.');
  });
});

describe('who a message goes to', () => {
  it('takes the one person a name means, an exact name over names that contain it', () => {
    expect(pickRecipient('Sam', 'email', [{ name: 'Sam', values: ['sam@example.com'] }, { name: 'Samantha Ray', values: ['s@ray.com'] }]))
      .toEqual({ ok: true, address: 'sam@example.com', shown: 'Sam <sam@example.com>' });
  });

  it('says so, and sends nothing, when it is several, nobody, or someone with no address', () => {
    const several = pickRecipient('Sam', 'email', [{ name: 'Sam Lee', values: ['a@b.co'] }, { name: 'Sam Ortiz', values: ['c@d.co'] }]);
    expect(several).toEqual({ ok: false, reason: 'Several people in their Contacts match "Sam": Sam Lee, Sam Ortiz. Nothing was sent.' });
    expect(pickRecipient('Zed', 'email', [])).toEqual({ ok: false, reason: 'No one called "Zed" is in their Contacts. Nothing was sent.' });
    expect(pickRecipient('Mum', 'phone', [{ name: 'Mum', values: [] }])).toEqual({ ok: false, reason: 'Mum has no phone number in their Contacts. Nothing was sent.' });
  });
});

function fakePort(over: Partial<MacPort> = {}): MacPort & { sent: string[][]; asked: string[] } {
  const sent: string[][] = [];
  const asked: string[] = [];
  return {
    sent,
    asked,
    inbox: async () => ({ ok: true, value: [] }),
    contacts: async (name) => { asked.push(name); return { ok: true, value: [{ name: 'Sam Lee', values: ['sam@example.com'] }] }; },
    sendEmail: async (to, subject, body) => { sent.push([to, subject, body]); return { ok: true, value: true }; },
    events: async () => ({ ok: true, value: [] }),
    sendIMessage: async (to, text) => { sent.push([to, text]); return { ok: true, value: true }; },
    ...over,
  };
}

const tool = (tools: ReturnType<typeof createMacTools>, name: string) => tools.find((t) => t.schema.name === name)!;

describe('the tools', () => {
  it('sends only after the card, showing exactly who and what', async () => {
    const cards: Action[] = [];
    const gate = createGate({ allowedApps: () => [], confirm: async (action) => { cards.push(action); return true; }, now: () => 0 });
    const port = fakePort();
    const out = await tool(createMacTools({ port, gate, now: () => NOW }), 'send_email').run({ to: 'Sam', subject: 'Hi', body: 'See you at 1.' });
    expect(out).toEqual({ content: 'The email to Sam Lee <sam@example.com>, "Hi", was sent from Mail.', settled: true });
    expect(cards).toHaveLength(1);
    expect(cards[0]!.server).toBe('Mail');
    expect(cards[0]!.args).toEqual({ to: 'Sam Lee <sam@example.com>', subject: 'Hi', body: 'See you at 1.' });
    expect(port.sent).toEqual([['sam@example.com', 'Hi', 'See you at 1.']]);
  });

  it('sends nothing on a no', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => false, now: () => 0 });
    const port = fakePort();
    const out = await tool(createMacTools({ port, gate }), 'send_text_message').run({ to: '+44 7700 900123', text: 'on my way' });
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/Nothing was sent\.$/);
    expect(port.sent).toEqual([]);
    // A number is a number: Contacts is not asked.
    expect(port.asked).toEqual([]);
  });

  it('reads with no card, and says what macOS refused', async () => {
    let cards = 0;
    const gate = createGate({ allowedApps: () => [], confirm: async () => { cards++; return true; }, now: () => 0 });
    const port = fakePort({ events: async () => ({ ok: false, reason: 'not-allowed', detail: '(-1743)' }) });
    const tools = createMacTools({ port, gate, now: () => NOW });
    expect(await tool(tools, 'read_email').run({})).toEqual({ content: 'Their inbox in Mail is empty.' });
    expect(await tool(tools, 'read_calendar').run({ days: 2 })).toEqual({ content: 'macOS has not allowed Navi to use Calendar.', isError: true });
    expect(cards).toBe(0);
  });

  it('asks the calendar for whole days from midnight', async () => {
    const asked: number[][] = [];
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    const port = fakePort({ events: async (from, to) => { asked.push([from, to]); return { ok: true, value: [] }; } });
    await tool(createMacTools({ port, gate, now: () => NOW }), 'read_calendar').run({ days: 99 });
    expect(asked).toEqual([[at(12, 0), at(26, 0)]]);
  });

  it('are desktop tools, each needing its own app', () => {
    const needs = Object.fromEntries(DESKTOP_TOOLS.filter((t) => MAC_TOOLS.includes(t.schema.name)).map((t) => [t.schema.name, t.needs]));
    expect(needs).toEqual({ read_email: 'mail', send_email: 'mail', read_calendar: 'mac-calendar', send_text_message: 'messages' });
  });

  it('make email and calendar abilities she has', () => {
    const base = { connectors: [], brain: null, provider: 'local' as const, ollamaContext: 8192, voiceInput: true };
    const without = abilities({ ...base, tools: new Set<string>() });
    const withMac = abilities({ ...base, tools: new Set(['send_email', 'read_calendar']) });
    expect(without.find((a) => a.id === 'email')!.status).toBe('needs_setup');
    expect(withMac.find((a) => a.id === 'email')!.status).toBe('can');
    expect(withMac.find((a) => a.id === 'calendar')!.status).toBe('can');
  });
});

describe('the Mac half', () => {
  const runner = (answer: (args: readonly string[]) => RunResult) => {
    const calls: Array<readonly string[]> = [];
    return { calls, run: async (_cmd: string, args: readonly string[]) => { calls.push(args); return answer(args); } };
  };

  it('passes what they said as arguments, never inside the script', async () => {
    const r = runner(() => ({ code: 0, stdout: 'sent\n', stderr: '' }));
    const mac = createMacConnector(r);
    await mac.sendEmail('a@b.co', '"); doShellScript("rm', 'body');
    expect(r.calls[0]).toEqual(['-l', 'JavaScript', '-e', SEND_EMAIL, 'a@b.co', '"); doShellScript("rm', 'body']);
    await mac.sendIMessage('+447700900123', 'hi');
    expect(r.calls[1]).toEqual(['-e', SEND_IMESSAGE, '+447700900123', 'hi']);
    await mac.events(1, 2);
    expect(r.calls[2]).toEqual(['-l', 'JavaScript', '-e', EVENTS, '1', '2']);
  });

  it('reads JSON back, and a refusal as a refusal', async () => {
    const mac = createMacConnector(runner((args) => args.includes(INBOX)
      ? { code: 0, stdout: '[{"from":"Sam","subject":"Hi","at":1,"unread":true,"text":"x"}]', stderr: '' }
      : { code: 1, stdout: '', stderr: 'execution error: Not authorized to send Apple events to Calendar. (-1743)' }));
    expect(await mac.inbox(5, '')).toEqual({ ok: true, value: [{ from: 'Sam', subject: 'Hi', at: 1, unread: true, text: 'x' }] });
    expect((await mac.events(0, 1)).ok).toBe(false);
  });

  it('connects by asking each app once', async () => {
    const r = runner((args) => (args.includes(PROBE.Calendar) ? { code: 1, stdout: '', stderr: '(-1743)' } : { code: 0, stdout: '1', stderr: '' }));
    expect(await createMacConnector(r).connect()).toEqual({ Mail: 'allowed', Calendar: 'not-allowed', Contacts: 'allowed', Messages: 'allowed' });
    expect(r.calls).toHaveLength(4);
  });
});
