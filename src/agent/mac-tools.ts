/**
 * Mail, Calendar and Messages on their Mac, as tools (12 Dec 2026). The connection is the Mac's
 * own apps with the accounts already in them (`shared/mac-connector.ts`), so there is nothing to
 * sign in to. Flat tools, one per thing she does: a small model reaches for `send_email` by name
 * (it called it before it existed), and "text Mum" reached send_text_message 4/4 where
 * send_imessage got 0/4 (12 Dec 2026); a tool whose first argument picks what it does is one it
 * almost never calls (NAV-173).
 *
 * Every call goes through the gate. Reads pass as reads. A send goes out in their name and cannot
 * be taken back, so it always shows the card with exactly what will go, to whom.
 *
 * Runs on the desktop (ADR 0002 § 5): core offers a schema only while a desktop offers its
 * capability, `main/tool-host.ts` runs it, and `main/mac-connector.ts` is the Mac half.
 */

import {
  calendarText,
  inboxText,
  looksLikeEmail,
  looksLikePhone,
  pickRecipient,
  type CalendarItem,
  type ContactMatch,
  type MacApp,
  type MacOutcome,
  type MailItem,
  type Recipient,
} from '../shared/mac-connector.js';
import type { Action } from '../shared/policy.js';
import type { Tool, ToolResult } from './tools.js';

export const READ_EMAIL = 'read_email';
export const SEND_EMAIL = 'send_email';
export const READ_CALENDAR = 'read_calendar';
export const SEND_IMESSAGE = 'send_text_message';
export const MAC_TOOLS: readonly string[] = [READ_EMAIL, SEND_EMAIL, READ_CALENDAR, SEND_IMESSAGE];
/** Which app each tool needs. */
export const MAC_TOOL_APP: Record<string, 'Mail' | 'Calendar' | 'Messages'> = {
  [READ_EMAIL]: 'Mail',
  [SEND_EMAIL]: 'Mail',
  [READ_CALENDAR]: 'Calendar',
  [SEND_IMESSAGE]: 'Messages',
};

export interface MacPort {
  /** The newest `count` emails in the inbox, newest first; only those whose sender or subject has every one of `words`. */
  inbox(count: number, words: string): Promise<MacOutcome<MailItem[]>>;
  /** People in Contacts whose name contains `name`, with their email addresses or phone numbers. */
  contacts(name: string, kind: 'email' | 'phone'): Promise<MacOutcome<ContactMatch[]>>;
  sendEmail(to: string, subject: string, body: string): Promise<MacOutcome<true>>;
  /** Events overlapping [from, to), epoch ms. */
  events(from: number, to: number): Promise<MacOutcome<CalendarItem[]>>;
  sendIMessage(to: string, text: string): Promise<MacOutcome<true>>;
}

/** The part of `main/gate.ts`'s `Gate` these need, duck-typed as in `agent/apps.ts`. */
export interface MacGate {
  attempt(action: Action): Promise<{ proceed: boolean; decision: { reason: string } }>;
}

export interface MacToolsDeps {
  port: MacPort;
  gate: MacGate;
  now?: () => number;
  /** Awaited once the gate has said yes to a send, before it goes: her words are heard first. Never rejects. */
  before?(): Promise<void>;
}

const MAX_EMAILS = 10;
const MAX_DAYS = 14;

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** What a refused or failed script is, said as what happened. */
function failed(app: MacApp, out: Extract<MacOutcome<unknown>, { ok: false }>, sending: boolean): ToolResult {
  const nothing = sending ? ' Nothing was sent.' : '';
  if (out.reason === 'not-allowed') return { content: `macOS has not allowed Navi to use ${app}.${nothing}`, isError: true };
  if (out.reason === 'missing') return { content: `${app} is not on this Mac.${nothing}`, isError: true };
  return { content: `${app} said: ${out.detail.replace(/[.\s]+$/, '')}.${nothing}`, isError: true };
}

export function createMacTools(deps: MacToolsDeps): Tool[] {
  // Read per call: core builds these once on a stub that answers nothing, for the schemas.
  const now = (): number => (deps.now ?? Date.now)();

  /** Read actions still pass the gate: the stop key halts them and the audit log has them. */
  const read = async (tool: string, app: MacApp, detail: string): Promise<ToolResult | null> => {
    const gated = await deps.gate.attempt({ name: tool, server: app, readOnlyHint: true, detail });
    return gated.proceed ? null : { content: gated.decision.reason, isError: true };
  };

  /** An address as given, or the one person in Contacts it names. */
  const recipient = async (to: string, kind: 'email' | 'phone'): Promise<Recipient | ToolResult> => {
    if (kind === 'email' ? looksLikeEmail(to) : looksLikePhone(to) || looksLikeEmail(to)) return { ok: true, address: to, shown: to };
    const found = await deps.port.contacts(to, kind);
    if (!found.ok) {
      return found.reason === 'not-allowed'
        ? { content: `"${to}" is not an address, and macOS has not allowed Navi to look in Contacts. Nothing was sent.`, isError: true }
        : failed('Contacts', found, true);
    }
    return pickRecipient(to, kind, found.value);
  };
  const isResult = (r: Recipient | ToolResult): r is ToolResult => 'content' in r;

  const send = async (tool: string, app: MacApp, args: Record<string, unknown>, go: () => Promise<MacOutcome<true>>, sent: string): Promise<ToolResult> => {
    const gated = await deps.gate.attempt({ name: tool, server: app, args, detail: String(args['to'] ?? '') });
    if (!gated.proceed) return { content: `${gated.decision.reason} Nothing was sent.`, isError: true };
    await deps.before?.().catch(() => undefined);
    const out = await go();
    if (!out.ok) return failed(app, out, true);
    return { content: sent, settled: true };
  };

  return [
    {
      schema: {
        name: READ_EMAIL,
        description: 'Reads the newest emails in the inbox of the Mail app on their Mac: who sent each, the subject, when, and the start of its text.',
        parameters: {
          type: 'object',
          properties: {
            from: { type: 'string', description: 'Optional: only emails whose sender or subject has these words, e.g. "Sam".' },
            count: { type: 'integer', description: `How many, newest first. Default 5, at most ${MAX_EMAILS}.` },
          },
          required: [],
        },
      },
      async run(args) {
        const words = str(args['from']);
        const count = Math.min(MAX_EMAILS, Math.max(1, Math.round(typeof args['count'] === 'number' ? args['count'] : 5)));
        const refused = await read(READ_EMAIL, 'Mail', words);
        if (refused) return refused;
        const out = await deps.port.inbox(count, words);
        if (!out.ok) return failed('Mail', out, false);
        return { content: inboxText(out.value, words, now()) };
      },
      changes: () => false,
    },
    {
      schema: {
        name: SEND_EMAIL,
        description: 'Sends an email from the Mail app on their Mac. They see it and say yes before it goes.',
        parameters: {
          type: 'object',
          properties: {
            to: { type: 'string', description: 'Who it goes to: an email address, or a name in their Contacts.' },
            subject: { type: 'string', description: 'The subject line.' },
            body: { type: 'string', description: 'The text of the email.' },
          },
          required: ['to', 'body'],
        },
      },
      async run(args) {
        const to = str(args['to']);
        const subject = str(args['subject']);
        const body = typeof args['body'] === 'string' ? args['body'].trim() : '';
        if (to === '') return { content: 'the "to" field is missing', isError: true };
        if (body === '') return { content: 'the "body" field is empty', isError: true };
        const who = await recipient(to, 'email');
        if (isResult(who)) return who;
        if (!who.ok) return { content: who.reason, isError: true };
        return send(SEND_EMAIL, 'Mail', { to: who.shown, subject, body }, () => deps.port.sendEmail(who.address, subject, body),
          `The email to ${who.shown}${subject === '' ? '' : `, "${subject}",`} was sent from Mail.`);
      },
      changes: () => true,
    },
    {
      schema: {
        name: READ_CALENDAR,
        description: 'Reads the events in the Calendar app on their Mac, from the start of today: when each is, what, where, and which calendar.',
        parameters: {
          type: 'object',
          properties: {
            days: { type: 'integer', description: `How many days from today. 1 is today only. Default 1, at most ${MAX_DAYS}.` },
          },
          required: [],
        },
      },
      async run(args) {
        const days = Math.min(MAX_DAYS, Math.max(1, Math.round(typeof args['days'] === 'number' ? args['days'] : 1)));
        const refused = await read(READ_CALENDAR, 'Calendar', `${days} day${days === 1 ? '' : 's'}`);
        if (refused) return refused;
        const start = new Date(now());
        start.setHours(0, 0, 0, 0);
        const end = new Date(start);
        end.setDate(end.getDate() + days);
        const out = await deps.port.events(start.getTime(), end.getTime());
        if (!out.ok) return failed('Calendar', out, false);
        return { content: calendarText(out.value, start.getTime(), days, now()) };
      },
      changes: () => false,
    },
    {
      schema: {
        name: SEND_IMESSAGE,
        description: 'Sends an iMessage from the Messages app on their Mac. They see it and say yes before it goes.',
        parameters: {
          type: 'object',
          properties: {
            to: { type: 'string', description: 'Who it goes to: a phone number, an Apple ID email, or a name in their Contacts.' },
            text: { type: 'string', description: 'The message.' },
          },
          required: ['to', 'text'],
        },
      },
      async run(args) {
        const to = str(args['to']);
        const text = typeof args['text'] === 'string' ? args['text'].trim() : '';
        if (to === '') return { content: 'the "to" field is missing', isError: true };
        if (text === '') return { content: 'the "text" field is empty', isError: true };
        const who = await recipient(to, 'phone');
        if (isResult(who)) return who;
        if (!who.ok) return { content: who.reason, isError: true };
        return send(SEND_IMESSAGE, 'Messages', { to: who.shown, text }, () => deps.port.sendIMessage(who.address, text),
          `The iMessage to ${who.shown} was sent.`);
      },
      changes: () => true,
    },
  ];
}
