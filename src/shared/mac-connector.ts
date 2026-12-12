/**
 * The Mac's own apps as one connection: Mail, Calendar, Contacts and Messages, through the
 * accounts macOS already has. No sign-in and no token: macOS asks "Navi wants to control Mail"
 * once per app, and that answer is the whole connection (12 Dec 2026).
 *
 * Pure: what an app answered, said as a status, and the words she is shown. `main/mac-connector.ts`
 * runs the scripts, `agent/mac-tools.ts` holds the tools.
 */

export const MAC_APPS = ['Mail', 'Calendar', 'Contacts', 'Messages'] as const;
export type MacApp = (typeof MAC_APPS)[number];

/**
 * What a script came to. `not-allowed`: macOS refused the Apple event (-1743), so they said no
 * or have not been asked. `missing`: the app is not on this Mac. `failed`: anything else, with
 * the app's own words.
 */
export type MacOutcome<T> = { ok: true; value: T } | { ok: false; reason: 'not-allowed' | 'missing' | 'failed'; detail: string };

/** Reads osascript's failure. Its stderr carries the Apple event error number in brackets. */
export function failureOf(stderr: string, code: number): { reason: 'not-allowed' | 'missing' | 'failed'; detail: string } {
  const text = stderr.trim();
  if (/\(-1743\)|not authori[sz]ed to send apple events/i.test(text)) return { reason: 'not-allowed', detail: text };
  if (/\(-2700\)|\(-10814\)|can.t be found|application isn.t running|unable to find application/i.test(text)) return { reason: 'missing', detail: text };
  // osascript's own prefix, `execution error: ... (-1728)`, says nothing a person needs.
  const said = text.replace(/^.*?execution error:\s*/s, '').replace(/\s*\(-?\d+\)\s*$/, '').trim();
  return { reason: 'failed', detail: said === '' ? `osascript exited ${code}` : said };
}

/**
 * The stored setting (`macApps`): the apps macOS allowed when they connected, comma-separated.
 * Empty is not connected.
 */
export function allowedMacApps(setting: string): MacApp[] {
  const said = setting.split(',').map((a) => a.trim().toLowerCase());
  return MAC_APPS.filter((a) => said.includes(a.toLowerCase()));
}

/** What a desktop offers core for each app: the tools need only their own app. */
export const MAC_CAPABILITY: Record<'Mail' | 'Calendar' | 'Messages', string> = {
  Mail: 'mail',
  Calendar: 'mac-calendar',
  Messages: 'messages',
};

export function macCapabilities(allowed: readonly MacApp[]): string[] {
  return (['Mail', 'Calendar', 'Messages'] as const).filter((a) => allowed.includes(a)).map((a) => MAC_CAPABILITY[a]);
}

/** One line for Settings: what is connected, and what macOS did not allow. */
export function macStatusLine(results: Partial<Record<MacApp, 'allowed' | 'not-allowed' | 'missing' | 'failed'>>): string {
  const allowed = MAC_APPS.filter((a) => results[a] === 'allowed');
  const refused = MAC_APPS.filter((a) => results[a] === 'not-allowed');
  const parts: string[] = [];
  if (allowed.length > 0) parts.push(allowed.join(', '));
  if (refused.length > 0) parts.push(`not allowed: ${refused.join(', ')}`);
  return parts.length > 0 ? parts.join(' · ') : 'Not connected';
}

// --- What she is shown ------------------------------------------------------------------------

export interface MailItem {
  from: string;
  subject: string;
  /** Received, epoch ms. */
  at: number;
  unread: boolean;
  /** The start of its text, whitespace folded. */
  text: string;
}

export interface CalendarItem {
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  where: string;
  calendar: string;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const clock = (d: Date): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const midnight = (t: number): number => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** "today", "yesterday", "tomorrow", else "Mon 15 Dec". Local time. */
export function dayName(t: number, now: number): string {
  const days = Math.round((midnight(t) - midnight(now)) / 86_400_000);
  if (days === 0) return 'today';
  if (days === -1) return 'yesterday';
  if (days === 1) return 'tomorrow';
  const d = new Date(t);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** The emails, newest first, as she reads them. What an email says is quoted, never her words. */
export function inboxText(items: readonly MailItem[], words: string, now: number): string {
  if (items.length === 0) return words === '' ? 'Their inbox in Mail is empty.' : `No email in their inbox in Mail matches "${words}".`;
  const lines = items.map((m, i) => {
    const when = `${dayName(m.at, now)} ${clock(new Date(m.at))}`;
    const text = m.text === '' ? '' : ` It says: "${m.text}"`;
    return `${i + 1}. From ${m.from}, "${m.subject}", ${when}${m.unread ? ', unread' : ''}.${text}`;
  });
  return `${words === '' ? 'Newest in their inbox in Mail' : `In their inbox in Mail, matching "${words}"`}:\n${lines.join('\n')}`;
}

/** Their events by day, in order. */
export function calendarText(items: readonly CalendarItem[], from: number, days: number, now: number): string {
  const span = days === 1 ? dayName(from, now) : `the next ${days} days`;
  if (items.length === 0) return `Nothing is on their calendar ${span === 'today' ? 'today' : `for ${span}`}.`;
  const sorted = [...items].sort((a, b) => a.start - b.start);
  const byDay = new Map<string, string[]>();
  for (const e of sorted) {
    const day = dayName(Math.max(e.start, from), now);
    const time = e.allDay ? 'all day' : `${clock(new Date(e.start))}–${clock(new Date(e.end))}`;
    const where = e.where === '' ? '' : ` at ${e.where}`;
    const line = `${time} ${e.title}${where} (${e.calendar})`;
    byDay.set(day, [...(byDay.get(day) ?? []), line]);
  }
  return [...byDay].map(([day, lines]) => `${day[0]!.toUpperCase()}${day.slice(1)}: ${lines.join('; ')}.`).join('\n');
}

// --- Who a message goes to --------------------------------------------------------------------

export const looksLikeEmail = (s: string): boolean => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s);
export const looksLikePhone = (s: string): boolean => /^\+?[\d\s().-]{6,}$/.test(s) && (s.match(/\d/g)?.length ?? 0) >= 6;

export interface ContactMatch {
  name: string;
  values: string[];
}

export type Recipient = { ok: true; address: string; shown: string } | { ok: false; reason: string };

/**
 * Who `to` is: an address as given, or the one person in their Contacts it names. Several people,
 * or one with no address of that kind, is said as it is and nothing is guessed.
 */
export function pickRecipient(to: string, kind: 'email' | 'phone', matches: readonly ContactMatch[]): Recipient {
  const people = matches.filter((m) => m.name.trim() !== '');
  // An exact name wins over names that only contain it: "Sam" is Sam, not also Samantha.
  const exact = people.filter((m) => m.name.trim().toLowerCase() === to.trim().toLowerCase());
  const pool = exact.length > 0 ? exact : people;
  if (pool.length === 0) return { ok: false, reason: `No one called "${to}" is in their Contacts. Nothing was sent.` };
  if (pool.length > 1) return { ok: false, reason: `Several people in their Contacts match "${to}": ${pool.map((m) => m.name).join(', ')}. Nothing was sent.` };
  const person = pool[0]!;
  const address = person.values.map((v) => v.trim()).find((v) => v !== '');
  if (address === undefined) return { ok: false, reason: `${person.name} has no ${kind === 'email' ? 'email address' : 'phone number'} in their Contacts. Nothing was sent.` };
  return { ok: true, address, shown: `${person.name} <${address}>` };
}
