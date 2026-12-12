/**
 * The Mac half of Mail, Calendar, Contacts and Messages (`agent/mac-tools.ts`). Electron-free: it
 * takes a `Runner`, so a test drives it with a fake.
 *
 * Each call is one `osascript` run: JavaScript for Automation, and AppleScript for Messages. Arguments go in as argv, never spliced into the
 * script, so nothing in an email or a name can become code.
 *
 * These are Apple events to another app, so the first one to each app makes macOS ask "Navi wants
 * to control Mail". `connect` asks all four at once, when they press the button in Settings.
 *
 * Calendar's scripting reads stored events: a repeating event shows on the day it was first made,
 * not on each day it repeats. EventKit would expand them, and it lives in the native helper's
 * reach, not osascript's.
 */

import { failureOf, MAC_APPS, type CalendarItem, type ContactMatch, type MacApp, type MacOutcome, type MailItem } from '../shared/mac-connector.js';
import type { MacPort } from '../agent/mac-tools.js';
import type { Runner } from './voice.js';

/** A read of a big inbox fetches every date in one event; a minute is generous for that. */
const TIMEOUT_MS = 60_000;

export const PROBE: Record<MacApp, string> = {
  Mail: "function run() { return String(Application('Mail').accounts.length); }",
  Calendar: "function run() { return String(Application('Calendar').calendars.length); }",
  Contacts: "function run() { return String(Application('Contacts').people.length); }",
  Messages: "function run() { return String(Application('Messages').accounts.length); }",
};

/**
 * Newest first by date received, filtered on sender and subject in this process: three bulk
 * events (dates, senders, subjects) whatever the inbox's size, then one per message shown.
 */
export const INBOX = `function run(argv) {
  const Mail = Application('Mail');
  const max = Number(argv[0]) || 5;
  const words = String(argv[1] || '').toLowerCase().split(/\\s+/).filter((w) => w !== '');
  const msgs = Mail.inbox.messages;
  const dates = msgs.dateReceived();
  let order = dates.map((d, i) => [d ? d.getTime() : 0, i]).sort((a, b) => b[0] - a[0]).map((p) => p[1]);
  if (words.length > 0) {
    const senders = msgs.sender();
    const subjects = msgs.subject();
    order = order.filter((i) => {
      const hay = (String(senders[i]) + ' ' + String(subjects[i])).toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }
  const out = [];
  for (const i of order.slice(0, max)) {
    const m = msgs[i];
    let text = '';
    try { text = String(m.content() || ''); } catch (e) { text = ''; }
    out.push({ from: String(m.sender()), subject: String(m.subject() || ''), at: dates[i] ? dates[i].getTime() : 0, unread: !m.readStatus(), text: text.replace(/\\s+/g, ' ').trim().slice(0, 400) });
  }
  return JSON.stringify(out);
}`;

export const CONTACTS = `function run(argv) {
  const C = Application('Contacts');
  const people = C.people.whose({ name: { _contains: argv[0] } })();
  return JSON.stringify(people.slice(0, 8).map((p) => ({
    name: String(p.name() || ''),
    values: (argv[1] === 'phone' ? p.phones.value() : p.emails.value()).map(String),
  })));
}`;

export const SEND_EMAIL = `function run(argv) {
  const Mail = Application('Mail');
  const msg = Mail.OutgoingMessage({ subject: argv[1], content: argv[2], visible: false });
  Mail.outgoingMessages.push(msg);
  msg.toRecipients.push(Mail.Recipient({ address: argv[0] }));
  msg.send();
  return 'sent';
}`;

export const EVENTS = `function run(argv) {
  const Cal = Application('Calendar');
  const from = new Date(Number(argv[0]));
  const to = new Date(Number(argv[1]));
  const out = [];
  for (const c of Cal.calendars()) {
    let evs = [];
    try { evs = c.events.whose({ _and: [{ startDate: { _lessThan: to } }, { endDate: { _greaterThan: from } }] })(); } catch (e) { continue; }
    const name = String(c.name());
    for (const e of evs) {
      out.push({ title: String(e.summary() || ''), start: e.startDate().getTime(), end: e.endDate().getTime(), allDay: Boolean(e.alldayEvent()), where: String(e.location() || ''), calendar: name });
    }
  }
  return JSON.stringify(out);
}`;

/** AppleScript, which is what Messages' scripting dictionary documents `send … to participant` in. */
export const SEND_IMESSAGE = `on run argv
  set target to item 1 of argv
  set body to item 2 of argv
  tell application "Messages"
    set svc to 1st account whose service type = iMessage
    send body to participant target of svc
  end tell
  return "sent"
end run`;

export interface MacConnector extends MacPort {
  /** Asks each app once: macOS shows its prompt for any it has not been asked about. */
  connect(): Promise<Record<MacApp, 'allowed' | 'not-allowed' | 'missing' | 'failed'>>;
}

export function createMacConnector(runner: Runner): MacConnector {
  const run = async (script: string, args: readonly string[], js = true): Promise<MacOutcome<string>> => {
    const out = await runner.run('osascript', [...(js ? ['-l', 'JavaScript'] : []), '-e', script, ...args], { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (out.code !== 0) return { ok: false, ...failureOf(out.stderr, out.code) };
    return { ok: true, value: out.stdout.trim() };
  };
  const json = async <T>(script: string, args: readonly string[]): Promise<MacOutcome<T>> => {
    const out = await run(script, args);
    if (!out.ok) return out;
    try {
      return { ok: true, value: JSON.parse(out.value) as T };
    } catch {
      return { ok: false, reason: 'failed', detail: 'it answered with something that could not be read' };
    }
  };
  const sent = async (out: Promise<MacOutcome<string>>): Promise<MacOutcome<true>> => {
    const done = await out;
    return done.ok ? { ok: true, value: true } : done;
  };

  return {
    async connect() {
      const results = {} as Record<MacApp, 'allowed' | 'not-allowed' | 'missing' | 'failed'>;
      // One at a time: macOS shows one prompt at a time, and each waits for its answer.
      for (const app of MAC_APPS) {
        const out = await run(PROBE[app], []);
        results[app] = out.ok ? 'allowed' : out.reason;
      }
      return results;
    },
    inbox: (count, words) => json<MailItem[]>(INBOX, [String(count), words]),
    contacts: (name, kind) => json<ContactMatch[]>(CONTACTS, [name, kind]),
    sendEmail: (to, subject, body) => sent(run(SEND_EMAIL, [to, subject, body])),
    events: (from, to) => json<CalendarItem[]>(EVENTS, [String(from), String(to)]),
    sendIMessage: (to, text) => sent(run(SEND_IMESSAGE, [to, text], false)),
  };
}
