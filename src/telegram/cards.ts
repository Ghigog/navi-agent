/**
 * The cards of the Telegram surface: approvals, drafts and remarks as messages with inline
 * buttons, and reminders as plain messages. A card settles once; a press on a settled card sends
 * nothing to core and says so. Callback data is `c:<id>:y|n` (confirm), `d:<id>:s|e|x` (draft) and
 * `r:a|d|m` (remark).
 */

import type { DraftAnswerFrame, RemarkAction, SurfaceFrame, WireEvent } from '../shared/protocol.js';
import type { BotApi, InlineKeyboardMarkup, TelegramCallbackQuery } from './bot-api.js';

export const ALREADY_SETTLED = 'Already settled';

type Confirm = Extract<WireEvent, { type: 'confirm' }>;
type Draft = Extract<WireEvent, { type: 'draft' }>;

export interface CardsOptions {
  api: BotApi;
  chatId: number;
  toCore(frame: SurfaceFrame): void;
  /** True while a desktop surface is connected; unprompted cards then belong to it, not here. */
  desktopActive(): boolean;
  log?: (line: string) => void;
}

export interface Cards {
  /** `ownTurn`: the owner started the turn this confirm came from, on Telegram. */
  confirm(event: Confirm, ownTurn: boolean): void;
  confirmClosed(id: number): void;
  draft(event: Draft): void;
  reminder(text: string): void;
  remark(text: string): void;
  /** A button was pressed (already past the allowlist). */
  press(query: TelegramCallbackQuery): Promise<void>;
  /** The owner's text: true if it was the new wording for a draft, so it is not a turn. */
  takeEdit(text: string): boolean;
}

const keyboard = (...buttons: [string, string][]): InlineKeyboardMarkup => ({
  inline_keyboard: buttons.map(([text, callback_data]) => [{ text, callback_data }]),
});
const row = (...buttons: [string, string][]): InlineKeyboardMarkup => ({
  inline_keyboard: [buttons.map(([text, callback_data]) => ({ text, callback_data }))],
});

const REMARK_LABELS: Record<RemarkAction, string> = { ack: 'Thanks', dismiss: 'Not now', mute: 'Stop bringing this up' };

export function createCards({ api, chatId, toCore, desktopActive, log = () => {} }: CardsOptions): Cards {
  /** Open cards by id: where they are and what they said. Absent once settled or never shown. */
  const confirms = new Map<number, { messageId: number; text: string }>();
  const drafts = new Map<number, { messageId: number; text: string }>();
  const remarks = new Map<number, string>();
  let pendingEdit: number | null = null;

  const warn = (what: string, err: unknown): void =>
    log(`telegram: ${what}: ${err instanceof Error ? err.message : String(err)}`);
  const post = async (text: string, reply_markup?: InlineKeyboardMarkup): Promise<number | null> => {
    try {
      return (await api.sendMessage({ chat_id: chatId, text, ...(reply_markup ? { reply_markup } : {}) })).message_id;
    } catch (err) { warn('could not send a card', err); return null; }
  };
  /** Rewrites a card and takes its buttons away. */
  const settle = async (messageId: number, text: string): Promise<void> => {
    try { await api.editMessageText({ chat_id: chatId, message_id: messageId, text, reply_markup: { inline_keyboard: [] } }); }
    catch (err) { warn('could not edit a card', err); }
  };

  const confirmText = (e: Confirm): string => {
    const where = e.app ? ` in ${e.app}` : '';
    const detail = e.detail ? `\n“${e.detail}”` : '';
    const why = e.reason ? `\n${e.reason}` : '';
    return `May I ${e.action}${where}?${detail}${why}`;
  };

  function confirm(e: Confirm, ownTurn: boolean): void {
    if (!ownTurn && desktopActive()) return;
    const text = confirmText(e);
    void post(text, row(['Approve', `c:${e.id}:y`], ['Deny', `c:${e.id}:n`])).then((messageId) => {
      if (messageId !== null) confirms.set(e.id, { messageId, text });
    });
  }

  function confirmClosed(id: number): void {
    const card = confirms.get(id);
    if (!card) return;
    confirms.delete(id);
    void settle(card.messageId, `${card.text}\n\n${ALREADY_SETTLED}`);
  }

  function draft(e: Draft): void {
    const text = e.to ? `Draft for ${e.to}:\n\n${e.text}` : `Draft:\n\n${e.text}`;
    void post(text, row(['Send', `d:${e.id}:s`], ['Edit', `d:${e.id}:e`], ['Discard', `d:${e.id}:x`])).then((messageId) => {
      if (messageId !== null) drafts.set(e.id, { messageId, text });
    });
  }

  const reminder = (text: string): void => {
    if (!desktopActive()) void post(text);
  };

  function remark(text: string): void {
    if (desktopActive()) return;
    void post(text, keyboard(['Thanks', 'r:a'], ['Not now', 'r:d'], ['Stop bringing this up', 'r:m'])).then((messageId) => {
      if (messageId !== null) remarks.set(messageId, text);
    });
  }

  const toast = (q: TelegramCallbackQuery, text?: string) =>
    api.answerCallbackQuery({ callback_query_id: q.id, ...(text ? { text } : {}) });

  async function press(q: TelegramCallbackQuery): Promise<void> {
    pendingEdit = null;
    const [kind, a, b] = (q.data ?? '').split(':');
    if (kind === 'c' && (b === 'y' || b === 'n')) {
      const id = Number(a);
      const card = confirms.get(id);
      if (!card) return void (await toast(q, ALREADY_SETTLED));
      confirms.delete(id);
      toCore({ t: 'answer', id, yes: b === 'y' });
      await toast(q);
      return settle(card.messageId, `${card.text}\n\n${b === 'y' ? 'Approved' : 'Denied'}`);
    }
    if (kind === 'd' && (b === 's' || b === 'e' || b === 'x')) {
      const id = Number(a);
      const card = drafts.get(id);
      if (!card) return void (await toast(q, ALREADY_SETTLED));
      if (b === 'e') {
        pendingEdit = id;
        await toast(q);
        await post('What should it say instead? Send me the new wording.');
        return;
      }
      drafts.delete(id);
      const action: DraftAnswerFrame['action'] = b === 's' ? 'send' : 'discard';
      toCore({ t: 'draft_answer', id, action });
      await toast(q);
      return settle(card.messageId, `${card.text}\n\n${b === 's' ? 'Sent' : 'Discarded'}`);
    }
    if (kind === 'r' && (a === 'a' || a === 'd' || a === 'm')) {
      const messageId = q.message?.message_id;
      const text = messageId === undefined ? undefined : remarks.get(messageId);
      if (messageId === undefined || text === undefined) return void (await toast(q, ALREADY_SETTLED));
      remarks.delete(messageId);
      const action: RemarkAction = a === 'a' ? 'ack' : a === 'd' ? 'dismiss' : 'mute';
      toCore({ t: 'remark_action', action });
      await toast(q);
      return settle(messageId, `${text}\n\n${REMARK_LABELS[action]}`);
    }
    await toast(q);
  }

  function takeEdit(text: string): boolean {
    if (pendingEdit === null) return false;
    const id = pendingEdit;
    pendingEdit = null;
    const card = drafts.get(id);
    if (!card) return false;
    drafts.delete(id);
    toCore({ t: 'draft_answer', id, action: 'edit', text });
    void settle(card.messageId, `${card.text}\n\nSent, reworded`);
    return true;
  }

  return { confirm, confirmClosed, draft, reminder, remark, press, takeEdit };
}
