/** The Bot API client against the scripted fake server. Loopback only; no network. */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBotApi, TelegramApiError, type BotApi } from '../src/telegram/bot-api.js';
import { startFakeTelegram, type FakeTelegram } from './fake-telegram.js';

let fake: FakeTelegram;
let api: BotApi;
beforeEach(async () => {
  fake = await startFakeTelegram();
  api = createBotApi({ token: fake.token, baseUrl: fake.url });
});
afterEach(() => fake.close());

const text = (t: string) => ({ message: { message_id: 9, chat: { id: 5 }, from: { id: 5 }, text: t } });

describe('getUpdates', () => {
  it('returns a queued update and records offset, timeout and allowed_updates', async () => {
    const u = fake.queueUpdate(text('hi'));
    const got = await api.getUpdates({ offset: 0, timeout: 1 });
    expect(got).toEqual([u]);
    expect(fake.callsTo('getUpdates')[0]!.params).toEqual({ offset: 0, timeout: 1, allowed_updates: ['message', 'callback_query'] });
  });

  it('holds the long poll until an update is queued', async () => {
    const started = Date.now();
    const pending = api.getUpdates({ offset: 0, timeout: 30 });
    await new Promise((r) => setTimeout(r, 50));
    fake.queueUpdate(text('later'));
    const got = await pending;
    expect(got[0]!.message!.text).toBe('later');
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('skips updates below the offset', async () => {
    const first = fake.queueUpdate(text('a'));
    const second = fake.queueUpdate(text('b'));
    expect(await api.getUpdates({ offset: first.update_id + 1 })).toEqual([second]);
  });
});

describe('methods', () => {
  it('sendMessage assigns ids and passes reply_markup', async () => {
    const markup = { inline_keyboard: [[{ text: 'Approve', callback_data: 'a' }]] };
    const m1 = await api.sendMessage({ chat_id: 5, text: 'one', reply_markup: markup });
    const m2 = await api.sendMessage({ chat_id: 5, text: 'two' });
    expect(m2.message_id).toBe(m1.message_id + 1);
    expect(fake.callsTo('sendMessage')[0]!.params).toEqual({ chat_id: 5, text: 'one', reply_markup: markup });
  });

  it('editMessageText edits by id', async () => {
    const m = await api.sendMessage({ chat_id: 5, text: 'x' });
    await api.editMessageText({ chat_id: 5, message_id: m.message_id, text: 'y' });
    expect(fake.callsTo('editMessageText')[0]!.params).toEqual({ chat_id: 5, message_id: m.message_id, text: 'y' });
  });

  it('deleteMessage, sendChatAction and answerCallbackQuery are recorded', async () => {
    await api.deleteMessage({ chat_id: 5, message_id: 1 });
    await api.sendChatAction({ chat_id: 5, action: 'typing' });
    await api.answerCallbackQuery({ callback_query_id: 'cb1', text: 'ok' });
    expect(fake.calls.map((c) => c.method)).toEqual(['deleteMessage', 'sendChatAction', 'answerCallbackQuery']);
    expect(fake.calls[2]!.params).toEqual({ callback_query_id: 'cb1', text: 'ok' });
  });

  it('getFile then downloadFile returns the file bytes', async () => {
    const bytes = new Uint8Array([1, 2, 3, 250]);
    const id = fake.addFile(bytes, 'photos/p1.jpg');
    const file = await api.getFile({ file_id: id });
    expect(file.file_path).toBe('photos/p1.jpg');
    expect(await api.downloadFile(file.file_path!)).toEqual(bytes);
  });
});

describe('errors', () => {
  it('maps error_code and description, without the token in the message', async () => {
    fake.failNext('editMessageText', 400, 'Bad Request: message is not modified');
    const err = await api.editMessageText({ chat_id: 5, message_id: 1, text: 'same' }).catch((e) => e);
    expect(err).toBeInstanceOf(TelegramApiError);
    expect(err.code).toBe(400);
    expect(err.description).toBe('Bad Request: message is not modified');
    expect(err.isNotModified).toBe(true);
    expect(err.message).not.toContain(fake.token);
  });

  it('carries retry_after on 429', async () => {
    fake.failNext('sendMessage', 429, 'Too Many Requests: retry after 7', 7);
    const err = await api.sendMessage({ chat_id: 5, text: 'x' }).catch((e) => e);
    expect(err.code).toBe(429);
    expect(err.retryAfter).toBe(7);
  });

  it('fails only the next call', async () => {
    fake.failNext('sendMessage', 500, 'boom');
    await expect(api.sendMessage({ chat_id: 5, text: 'x' })).rejects.toThrow();
    await expect(api.sendMessage({ chat_id: 5, text: 'x' })).resolves.toBeDefined();
  });

  it('keeps the token out of network-failure messages', async () => {
    const dead = createBotApi({ token: fake.token, baseUrl: 'http://127.0.0.1:1' });
    const err = await dead.sendMessage({ chat_id: 5, text: 'x' }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String(err.message)).not.toContain(fake.token);
  });
});
