/**
 * A small typed Telegram Bot API client. The base URL is injectable so tests point it at a
 * scripted fake server (test/fake-telegram.ts); nothing here touches the network on its own.
 * The bot token is never placed in an error message or log line.
 */

export interface TelegramUser { id: number; is_bot?: boolean; first_name?: string; username?: string }
export interface TelegramChat { id: number; type?: string }
export interface TelegramPhotoSize { file_id: string; file_unique_id?: string; width: number; height: number; file_size?: number }
export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  date?: number;
  text?: string;
  caption?: string;
  photo?: TelegramPhotoSize[];
  voice?: { file_id: string; duration: number; mime_type?: string };
}
export interface TelegramCallbackQuery { id: string; from: TelegramUser; message?: TelegramMessage; data?: string }
export interface TelegramUpdate { update_id: number; message?: TelegramMessage; callback_query?: TelegramCallbackQuery }
export interface TelegramFile { file_id: string; file_unique_id?: string; file_size?: number; file_path?: string }

export interface InlineKeyboardButton { text: string; callback_data: string }
export interface InlineKeyboardMarkup { inline_keyboard: InlineKeyboardButton[][] }

/** A non-ok Bot API response. `code` is Telegram's error_code; `retryAfter` is set on 429. */
export class TelegramApiError extends Error {
  constructor(
    readonly code: number,
    readonly description: string,
    readonly retryAfter?: number,
  ) {
    super(`Telegram API error ${code}: ${description}`);
    this.name = 'TelegramApiError';
  }
  get isNotModified(): boolean { return this.code === 400 && /message is not modified/i.test(this.description); }
}

export interface BotApiOptions {
  token: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}

export interface BotApi {
  getUpdates(p: { offset?: number; timeout?: number; signal?: AbortSignal }): Promise<TelegramUpdate[]>;
  sendMessage(p: { chat_id: number; text: string; reply_markup?: InlineKeyboardMarkup }): Promise<TelegramMessage>;
  editMessageText(p: { chat_id: number; message_id: number; text: string; reply_markup?: InlineKeyboardMarkup }): Promise<TelegramMessage | true>;
  deleteMessage(p: { chat_id: number; message_id: number }): Promise<true>;
  sendChatAction(p: { chat_id: number; action: string }): Promise<true>;
  getFile(p: { file_id: string }): Promise<TelegramFile>;
  downloadFile(filePath: string): Promise<Uint8Array>;
  answerCallbackQuery(p: { callback_query_id: string; text?: string }): Promise<true>;
  /** One emoji reaction on a message; an empty list takes it off. */
  setMessageReaction(p: { chat_id: number; message_id: number; reaction: { type: 'emoji'; emoji: string }[] }): Promise<true>;
}

export function createBotApi(opts: BotApiOptions): BotApi {
  const { token } = opts;
  const baseUrl = (opts.baseUrl ?? 'https://api.telegram.org').replace(/\/+$/, '');
  const doFetch = opts.fetch ?? globalThis.fetch;

  const scrub = (s: string) => (token ? s.split(token).join('<token>') : s);

  async function send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await doFetch(url, init);
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') throw e;
      // Network errors can quote the URL, which holds the token.
      throw new Error(scrub(`Telegram request failed: ${e instanceof Error ? e.message : String(e)}`));
    }
  }

  async function call<T>(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
    const res = await send(`${baseUrl}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
      ...(signal ? { signal } : {}),
    });
    let body: { ok?: boolean; result?: T; error_code?: number; description?: string; parameters?: { retry_after?: number } } | undefined;
    try { body = await res.json(); } catch { /* non-JSON body */ }
    if (!res.ok || !body?.ok) {
      throw new TelegramApiError(
        body?.error_code ?? res.status,
        scrub(body?.description ?? res.statusText ?? 'unknown error'),
        body?.parameters?.retry_after,
      );
    }
    return body.result as T;
  }

  return {
    getUpdates: ({ offset, timeout, signal }) =>
      call('getUpdates', { offset, timeout, allowed_updates: ['message', 'callback_query'] }, signal),
    sendMessage: (p) => call('sendMessage', p),
    editMessageText: (p) => call('editMessageText', p),
    deleteMessage: (p) => call('deleteMessage', p),
    sendChatAction: (p) => call('sendChatAction', p),
    getFile: (p) => call('getFile', p),
    answerCallbackQuery: (p) => call('answerCallbackQuery', p),
    setMessageReaction: (p) => call('setMessageReaction', p),
    async downloadFile(filePath) {
      const res = await send(`${baseUrl}/file/bot${token}/${filePath}`, { method: 'GET' });
      if (!res.ok) throw new TelegramApiError(res.status, scrub(res.statusText || 'file download failed'));
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}
