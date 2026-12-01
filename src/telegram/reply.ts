/**
 * One streamed reply in a Telegram chat: a typing indicator, a placeholder, throttled edits as
 * text arrives, and one final edit with the complete text. If an edit fails for any reason but
 * "message is not modified", the placeholder is deleted and the whole reply goes out as a new
 * message: never lost, never doubled. API calls run strictly one after another.
 */

import { TelegramApiError, type BotApi } from './bot-api.js';

export const MAX_MESSAGE = 4096;
export const EDIT_INTERVAL_MS = 1500;
export const TYPING_INTERVAL_MS = 4000;
export const PLACEHOLDER = '…';

export interface ReplyOptions {
  api: BotApi;
  chatId: number;
  log?: (line: string) => void;
}

export interface Reply {
  start(): void;
  /** The reply so far (the whole text, not the new piece). */
  text(text: string): void;
  /** The reply is complete; `foot` is appended on its own line. Resolves when it has all been sent. */
  done(text: string, foot?: string): Promise<void>;
  /** The turn ended with nothing said: the placeholder is taken away. */
  drop(): Promise<void>;
}

const chunks = (text: string): string[] => {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += MAX_MESSAGE) out.push(text.slice(i, i + MAX_MESSAGE));
  return out.length > 0 ? out : [PLACEHOLDER];
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createReply({ api, chatId, log = () => {} }: ReplyOptions): Reply {
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    const run = queue.then(job);
    queue = run.catch(() => {});
    return run;
  };

  let messageId: number | null = null;
  let shown = '';
  let latest = '';
  let broken = false;
  let finished = false;
  let lastEditAt = 0;
  let editTimer: ReturnType<typeof setTimeout> | null = null;
  let typingTimer: ReturnType<typeof setInterval> | null = null;

  const stopTyping = (): void => {
    if (typingTimer) clearInterval(typingTimer);
    typingTimer = null;
  };

  /** Edits, waiting out one 429. Returns false when editing should stop. */
  async function edit(text: string): Promise<boolean> {
    if (messageId === null) return false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await api.editMessageText({ chat_id: chatId, message_id: messageId, text });
        shown = text;
        return true;
      } catch (err) {
        if (err instanceof TelegramApiError) {
          if (err.isNotModified) { shown = text; return true; }
          if (err.code === 429 && attempt === 0) { await sleep((err.retryAfter ?? 1) * 1000); continue; }
        }
        log(`telegram: edit failed: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      }
    }
    return false;
  }

  /** Placeholder out, the complete reply in as new messages. */
  async function resend(parts: string[]): Promise<void> {
    if (messageId !== null) await api.deleteMessage({ chat_id: chatId, message_id: messageId }).catch(() => {});
    messageId = null;
    for (const part of parts) await api.sendMessage({ chat_id: chatId, text: part });
  }

  async function settle(full: string): Promise<void> {
    finished = true;
    stopTyping();
    if (editTimer) clearTimeout(editTimer);
    editTimer = null;
    await enqueue(async () => {
      const parts = chunks(full);
      try {
        if (messageId === null || broken || !(await edit(parts[0] as string))) return await resend(parts);
        for (const part of parts.slice(1)) await api.sendMessage({ chat_id: chatId, text: part });
      } catch (err) {
        log(`telegram: could not send reply: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
  }

  function flush(): void {
    editTimer = null;
    if (finished) return;
    void enqueue(async () => {
      const text = latest.slice(0, MAX_MESSAGE);
      if (broken || finished || text === '' || text === shown) return;
      lastEditAt = Date.now();
      if (!(await edit(text))) broken = true;
    });
  }

  return {
    start() {
      const typing = (): void => { void api.sendChatAction({ chat_id: chatId, action: 'typing' }).catch(() => {}); };
      typing();
      typingTimer = setInterval(typing, TYPING_INTERVAL_MS);
      void enqueue(async () => {
        try {
          messageId = (await api.sendMessage({ chat_id: chatId, text: PLACEHOLDER })).message_id;
          shown = PLACEHOLDER;
          lastEditAt = Date.now();
        } catch (err) {
          log(`telegram: could not send placeholder: ${err instanceof Error ? err.message : String(err)}`);
        }
      });
    },
    text(text) {
      latest = text;
      stopTyping();
      if (editTimer || finished || broken) return;
      editTimer = setTimeout(flush, Math.max(0, lastEditAt + EDIT_INTERVAL_MS - Date.now()));
    },
    done: (text, foot) => settle(foot ? `${text || latest}\n\n${foot}` : text || latest),
    async drop() {
      finished = true;
      stopTyping();
      if (editTimer) clearTimeout(editTimer);
      editTimer = null;
      await enqueue(() => resend([]));
    },
  };
}
