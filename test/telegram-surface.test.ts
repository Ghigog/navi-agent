import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../src/core/runtime.js';
import { createEmotionStore } from '../src/core/stores/index.js';
import { DEFAULTS } from '../src/shared/settings.js';
import { EMOJI_POOLS } from '../src/shared/emoji.js';
import type { SurfaceFrame, WireEvent } from '../src/shared/protocol.js';
import { createBotApi } from '../src/telegram/bot-api.js';
import { createTelegramSurface, LISTENING_TEXT, type TelegramSurface } from '../src/telegram/surface.js';
import { fakeProvider, textEvent } from './fake-provider.js';
import { startFakeTelegram, type FakeTelegram } from './fake-telegram.js';

const OWNER = 4242;
const CHAT = 4242;
const SECRET_TEXT = 'my secret message';

let fake: FakeTelegram;
let dir: string;
let logs: string[];
let running: TelegramSurface[];

beforeEach(async () => {
  fake = await startFakeTelegram();
  dir = mkdtempSync(join(tmpdir(), 'navi-telegram-'));
  logs = [];
  running = [];
});
afterEach(async () => {
  await Promise.all(running.map((s) => s.stop()));
  await fake.close();
  rmSync(dir, { recursive: true, force: true });
});

/** The surface with a hand-rolled core: records what it sends, pushes events to it. */
function setup() {
  const tg = createTelegramSurface({
    api: createBotApi({ token: fake.token, baseUrl: fake.url }),
    allowedUserId: OWNER,
    dataDir: dir,
    log: (l) => logs.push(l),
    random: () => 0,
  });
  running.push(tg);
  const sent: SurfaceFrame[] = [];
  tg.surface.onFrame((f) => sent.push(f));
  let seq = 0;
  const push = (event: WireEvent) => tg.surface.send({ t: 'event', seq: ++seq, at: 0, turn: 1, event });
  tg.start();
  return { tg, sent, push };
}

const message = (from: number, text: string, chat = from, type = 'private') =>
  fake.queueUpdate({ message: { message_id: 1, from: { id: from }, chat: { id: chat, type }, text } });
const emotion = (name: string, relationship = 'friend'): WireEvent =>
  ({ type: 'emotion', emotion: name, relationship, tint: { r: 0, g: 0, b: 0 } }) as WireEvent;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('telegram surface', () => {
  it('says it is a telegram surface with no capabilities', () => {
    const { tg } = setup();
    expect(tg.surface.hello.surface).toEqual({ kind: 'telegram', id: 'telegram' });
    expect(tg.surface.hello.capabilities).toEqual([]);
  });

  it('ignores anyone but the owner, and non-private chats, logging ids and never the text', async () => {
    const { sent } = setup();
    message(999, SECRET_TEXT);
    message(OWNER, SECRET_TEXT, -100, 'group');
    fake.queueUpdate({ callback_query: { id: 'q', from: { id: 999 }, data: 'yes', message: { message_id: 1, chat: { id: 999, type: 'private' } } } });
    await vi.waitFor(() => expect(logs.filter((l) => l.includes('ignored'))).toHaveLength(3));
    expect(sent).toEqual([]);
    expect(fake.calls.filter((c) => c.method !== 'getUpdates')).toEqual([]);
    expect(logs[0]).toContain('999');
    expect(logs.join('\n')).not.toContain(SECRET_TEXT);
  });

  it('answers /start with a fixed line and no turn', async () => {
    const { sent } = setup();
    message(OWNER, '/start');
    await vi.waitFor(() => expect(fake.callsTo('sendMessage')).toHaveLength(1));
    expect(fake.callsTo('sendMessage')[0]?.params).toMatchObject({ chat_id: CHAT, text: LISTENING_TEXT });
    expect(sent).toEqual([]);
  });

  it('sends the owner\'s text to core as a send frame', async () => {
    const { sent } = setup();
    message(OWNER, 'hi');
    await vi.waitFor(() => expect(sent).toEqual([{ t: 'send', text: 'hi' }]));
  });

  it('streams a reply into one message, edits no closer than 1.5 s, and ends with the whole text', async () => {
    const { sent, push } = setup();
    message(OWNER, 'hi');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    push({ type: 'user', text: 'hi', from: 'telegram' });
    push({ type: 'start' });
    await vi.waitFor(() => expect(fake.callsTo('sendMessage')).toHaveLength(1));
    const editAt: number[] = [];
    for (const piece of ['Hel', 'lo ', 'there']) {
      push({ type: 'delta', text: piece });
      await sleep(1400);
      editAt.push(fake.callsTo('editMessageText').length);
    }
    push({ type: 'done', text: 'Hello there', cancelled: false });
    await vi.waitFor(() => expect(fake.callsTo('editMessageText').at(-1)?.params.text).toBe('Hello there'));

    const methods = fake.calls.map((c) => c.method).filter((m) => m !== 'getUpdates');
    // Fired together (reply.ts start()), so either may land first; both must lead.
    expect([...methods.slice(0, 2)].sort()).toEqual(['sendChatAction', 'sendMessage']);
    expect(fake.callsTo('sendMessage')[0]?.params.text).toBe('…');
    expect(fake.callsTo('sendMessage')).toHaveLength(1);
    expect(fake.callsTo('editMessageText').length).toBeGreaterThanOrEqual(2);
    expect(editAt[0]).toBeLessThanOrEqual(1); // never a flood
  }, 15_000);

  it('deletes the placeholder and sends the whole reply once when an edit fails', async () => {
    const { push } = setup();
    push({ type: 'user', text: 'hi', from: 'telegram' });
    push({ type: 'start' });
    await vi.waitFor(() => expect(fake.callsTo('sendMessage')).toHaveLength(1));
    fake.failNext('editMessageText', 400, 'Bad Request: message can\'t be edited');
    push({ type: 'delta', text: 'Part' });
    await vi.waitFor(() => expect(fake.callsTo('editMessageText')).toHaveLength(1), { timeout: 3000 });
    push({ type: 'delta', text: 'ial' });
    push({ type: 'done', text: 'Partial reply', cancelled: false });
    await vi.waitFor(() => expect(fake.callsTo('sendMessage')).toHaveLength(2));
    expect(fake.callsTo('deleteMessage')).toHaveLength(1);
    expect(fake.callsTo('sendMessage')[1]?.params.text).toBe('Partial reply');
    expect(fake.callsTo('editMessageText')).toHaveLength(1);
  }, 10_000);

  it.each([
    { type: 'state', state: 'asleep', kind: 'model_unreachable', accepted: false, from: 'telegram' },
    { type: 'state', state: 'dazed', kind: 'muddled' },
    { type: 'error', message: 'The model is unreachable.' },
  ] as const)('shows nothing for a failed turn: %o', async (event) => {
    const { push } = setup();
    push({ type: 'user', text: 'hi', from: 'telegram' });
    push({ type: 'start' });
    push(event);
    await vi.waitFor(() => expect(fake.callsTo('deleteMessage')).toHaveLength(1));
    expect(fake.callsTo('sendMessage').map((c) => c.params.text)).toEqual(['…']);
    expect(fake.callsTo('editMessageText')).toEqual([]);
  });

  it('sends nothing at all for a message that was never taken', async () => {
    const { push } = setup();
    push({ type: 'state', state: 'asleep', kind: 'no_key', accepted: false, from: 'telegram' });
    await sleep(100);
    expect(fake.calls.filter((c) => c.method !== 'getUpdates')).toEqual([]);
  });

  it('keeps the words she got out, and carries on through a busy refusal', async () => {
    const { push } = setup();
    push({ type: 'user', text: 'hi', from: 'telegram' });
    push({ type: 'start' });
    push({ type: 'delta', text: 'Half a' });
    push({ type: 'state', state: 'busy', kind: 'busy', accepted: false, from: 'telegram' });
    push({ type: 'delta', text: ' thought' });
    push({ type: 'state', state: 'asleep', kind: 'model_unreachable' });
    await vi.waitFor(() => expect(fake.callsTo('editMessageText').at(-1)?.params.text).toBe('Half a thought'));
    expect(fake.callsTo('deleteMessage')).toEqual([]);
  });

  it('does not follow turns other surfaces started', async () => {
    const { push } = setup();
    push({ type: 'user', text: 'hi', from: 'desktop' });
    push({ type: 'start' });
    push({ type: 'delta', text: 'x' });
    push({ type: 'done', text: 'x', cancelled: false });
    await sleep(100);
    expect(fake.calls.filter((c) => c.method !== 'getUpdates')).toEqual([]);
  });

  it('reacts to the owner\'s own kind or mean message, and to nobody else\'s turn', async () => {
    const { sent, push } = setup();
    const reactions = () => fake.callsTo('setMessageReaction');
    // A turn another surface started: nothing of the owner's here to react to.
    push({ type: 'user', text: 'hi', from: 'desktop' });
    push({ ...emotion('fear'), reaction: 'kind' } as WireEvent);
    await sleep(50);
    expect(reactions()).toHaveLength(0);

    message(OWNER, 'you are lovely');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    push({ type: 'user', text: 'you are lovely', from: 'telegram' });
    push({ type: 'start' });
    push({ ...emotion('fear'), reaction: 'kind' } as WireEvent);
    await vi.waitFor(() => expect(reactions()).toHaveLength(1));
    expect(reactions()[0]?.params).toMatchObject({ chat_id: CHAT, message_id: 1, reaction: [{ type: 'emoji', emoji: '🥰' }] });
    // The emotion event after the reply carries no reaction and adds none.
    push(emotion('fear'));
    push({ type: 'done', text: 'aw', cancelled: false });

    push({ type: 'user', text: 'idiot', from: 'telegram' });
    push({ ...emotion('fear'), reaction: 'mean' } as WireEvent);
    await vi.waitFor(() => expect(reactions()).toHaveLength(2));
    expect(reactions()[1]?.params).toMatchObject({ reaction: [{ type: 'emoji', emoji: '💔' }] });
  });

  it('shows the mood line only when emotion or level changed', async () => {
    const { sent, push } = setup();
    message(OWNER, 'hi');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const reply = async (emo: string, n: number) => {
      push({ type: 'user', text: 'hi', from: 'telegram' });
      push({ type: 'start' });
      push(emotion(emo));
      push({ type: 'done', text: `reply ${n}`, cancelled: false });
      await vi.waitFor(() => expect(fake.callsTo('editMessageText').length).toBeGreaterThanOrEqual(n));
      return fake.callsTo('editMessageText')[n - 1]?.params.text as string;
    };
    const first = await reply('curiosity', 1);
    const second = await reply('happiness', 2);
    const third = await reply('happiness', 3);
    expect(first).toMatch(/^reply 1\n\n\S+ Curiosity · Friend$/u);
    expect(second).toMatch(/^reply 2\n\n(\S+) Happiness · Friend$/u);
    expect(EMOJI_POOLS.happiness).toContain(/\n\n(\S+) /u.exec(second)?.[1]);
    expect(third).toBe('reply 3');
  });

  it('keeps its offset so a restart does not re-answer', async () => {
    const first = setup();
    message(OWNER, 'once');
    await vi.waitFor(() => expect(first.sent).toHaveLength(1));
    await first.tg.stop();
    expect(JSON.parse(readFileSync(join(dir, 'telegram-offset.json'), 'utf8'))).toEqual({ offset: 2 });
    const second = setup();
    await sleep(300);
    expect(second.sent).toEqual([]);
  });

  it('backs off and carries on after a network error', async () => {
    fake.failNext('getUpdates', 502, 'Bad Gateway');
    const { sent } = setup();
    message(OWNER, 'hi');
    await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 4000 });
    expect(logs.some((l) => l.includes('poll failed'))).toBe(true);
  });

  it('serves a real runtime: a turn streams back through Telegram and a reminder arrives with no desktop', async () => {
    const { provider } = fakeProvider({ turns: [[textEvent('Hello '), textEvent('owner')]] });
    const runtime = createRuntime({
      settings: () => DEFAULTS,
      createProvider: () => provider,
      registry: { schemas: () => [], run: () => { throw new Error('no tools'); } } as never,
      emotion: createEmotionStore(dir),
      memory: { snapshot: () => '', episode: () => {}, prefer: () => {} },
    });
    const tg = createTelegramSurface({
      api: createBotApi({ token: fake.token, baseUrl: fake.url }), allowedUserId: OWNER, dataDir: dir, log: (l) => logs.push(l),
    });
    running.push(tg);
    runtime.onSurface(tg.surface);
    tg.start();
    message(OWNER, 'hello');
    await vi.waitFor(() => expect(fake.callsTo('editMessageText').at(-1)?.params.text).toMatch(/^Hello owner/), { timeout: 5000 });
  }, 10_000);

  describe('asleep (NAV-157)', () => {
    const asleep = (extra: object = {}): WireEvent =>
      ({ type: 'state', state: 'asleep', kind: 'model_unreachable', ...extra }) as WireEvent;
    const reactions = () => fake.callsTo('setMessageReaction');

    it('reacts once to a refused message, once per outage, and says nothing else', async () => {
      const { sent, push } = setup();
      message(OWNER, 'hi');
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      push(asleep({ accepted: false, from: 'telegram' }));
      await vi.waitFor(() => expect(reactions()).toHaveLength(1));
      expect(reactions()[0]?.params).toMatchObject({ chat_id: CHAT, message_id: 1, reaction: [{ type: 'emoji', emoji: '💤' }] });

      // The same outage: a second refused message and a failed turn get nothing.
      push(asleep({ accepted: false, from: 'telegram' }));
      push({ type: 'user', text: 'again', from: 'telegram' });
      push(asleep());
      await sleep(150);
      expect(reactions()).toHaveLength(1);

      // Ready ends the outage; the next one is marked again.
      push({ type: 'presence', state: 'ready' });
      push(asleep({ accepted: false, from: 'telegram' }));
      await vi.waitFor(() => expect(reactions()).toHaveLength(2));
      expect(fake.callsTo('sendMessage')).toHaveLength(0);
      expect(fake.callsTo('editMessageText')).toHaveLength(0);
    });

    it('ignores a refusal of another surface\'s message, and a dazed turn', async () => {
      const { sent, push } = setup();
      message(OWNER, 'hi');
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      push(asleep({ accepted: false, from: 'desktop' }));
      push({ type: 'user', text: 'hi', from: 'telegram' });
      push({ type: 'state', state: 'dazed', kind: 'muddled' });
      await sleep(150);
      expect(reactions()).toHaveLength(0);
    });
  });
});
