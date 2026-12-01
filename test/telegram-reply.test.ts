import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBotApi, type BotApi } from '../src/telegram/bot-api.js';
import { createReply } from '../src/telegram/reply.js';
import { startFakeTelegram, type FakeTelegram } from './fake-telegram.js';

let fake: FakeTelegram;
beforeEach(async () => { fake = await startFakeTelegram(); });
afterEach(async () => { vi.useRealTimers(); await fake.close(); });

const make = () => createReply({ api: createBotApi({ token: fake.token, baseUrl: fake.url }), chatId: 7 });

/** An in-memory BotApi, for the tests that need fake timers (real sockets do not run under them). */
function stubApi() {
  const calls: string[] = [];
  const api: BotApi = {
    getUpdates: async () => [],
    sendMessage: async (p) => { calls.push(`sendMessage:${p.text}`); return { message_id: 1, chat: { id: p.chat_id } }; },
    editMessageText: async (p) => { calls.push(`edit:${p.text}`); return true; },
    deleteMessage: async () => true,
    sendChatAction: async () => { calls.push('typing'); return true; },
    getFile: async () => ({ file_id: 'f' }),
    downloadFile: async () => new Uint8Array(),
    answerCallbackQuery: async () => true,
    setMessageReaction: async () => true,
  };
  return { api, calls };
}

describe('streamed reply', () => {
  it('throttles edits to one per 1.5 s and skips unchanged text', async () => {
    vi.useFakeTimers();
    const { api, calls } = stubApi();
    const r = createReply({ api, chatId: 7 });
    r.start();
    await vi.advanceTimersByTimeAsync(50);
    expect(calls.filter((c) => c === 'sendMessage:…')).toHaveLength(1);
    const times: number[] = [];
    api.editMessageText = async (p) => { times.push(Date.now()); calls.push(`edit:${p.text}`); return true; };
    for (let i = 1; i <= 40; i++) { r.text('x'.repeat(i)); await vi.advanceTimersByTimeAsync(100); }
    await vi.advanceTimersByTimeAsync(2000);
    r.text('x'.repeat(40)); // unchanged
    await vi.advanceTimersByTimeAsync(2000);
    expect(times.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < times.length; i++) expect((times[i] as number) - (times[i - 1] as number)).toBeGreaterThanOrEqual(1500);
    expect(calls.at(-1)).toBe(`edit:${'x'.repeat(40)}`);
    expect(calls.filter((c) => c === `edit:${'x'.repeat(40)}`)).toHaveLength(1);
  });

  it('repeats typing every 4 s until the first text', async () => {
    vi.useFakeTimers();
    const { api, calls } = stubApi();
    const r = createReply({ api, chatId: 7 });
    r.start();
    await vi.advanceTimersByTimeAsync(8100);
    expect(calls.filter((c) => c === 'typing')).toHaveLength(3);
    r.text('hi');
    await vi.advanceTimersByTimeAsync(8000);
    expect(calls.filter((c) => c === 'typing')).toHaveLength(3);
  });

  it('finishes with one edit of the whole text and continues past 4096 characters', async () => {
    const r = make();
    r.start();
    const long = 'a'.repeat(4096) + 'b'.repeat(10);
    await r.done(long);
    expect(fake.callsTo('editMessageText').at(-1)?.params.text).toBe('a'.repeat(4096));
    expect(fake.callsTo('sendMessage').map((c) => c.params.text)).toEqual(['…', 'b'.repeat(10)]);
  });

  it('ignores "message is not modified"', async () => {
    const r = make();
    r.start();
    fake.failNext('editMessageText', 400, 'Bad Request: message is not modified');
    await r.done('hello');
    expect(fake.callsTo('deleteMessage')).toHaveLength(0);
    expect(fake.callsTo('sendMessage')).toHaveLength(1);
  });

  it('waits out a 429 once, then edits', async () => {
    const r = make();
    r.start();
    fake.failNext('editMessageText', 429, 'Too Many Requests', 0);
    await r.done('hello');
    expect(fake.callsTo('editMessageText')).toHaveLength(2);
    expect(fake.callsTo('sendMessage')).toHaveLength(1);
  });

  it('on a failed edit deletes the placeholder and sends the whole reply once', async () => {
    const r = make();
    r.start();
    fake.failNext('editMessageText', 400, 'Bad Request: message to edit not found');
    await r.done('the whole reply');
    expect(fake.callsTo('deleteMessage')).toHaveLength(1);
    expect(fake.callsTo('sendMessage').map((c) => c.params.text)).toEqual(['…', 'the whole reply']);
  });

  it('takes the placeholder away when there is nothing to say', async () => {
    const r = make();
    r.start();
    await r.drop();
    expect(fake.callsTo('deleteMessage')).toHaveLength(1);
    expect(fake.callsTo('sendMessage').map((c) => c.params.text)).toEqual(['…']);
    expect(fake.callsTo('editMessageText')).toEqual([]);
  });

  it('puts the foot on its own line', async () => {
    const r = make();
    r.start();
    await r.done('hello', '😊 Happiness · Friend');
    expect(fake.callsTo('editMessageText').at(-1)?.params.text).toBe('hello\n\n😊 Happiness · Friend');
  });
});
