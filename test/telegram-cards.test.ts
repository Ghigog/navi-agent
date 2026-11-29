import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../src/core/runtime.js';
import type { Surface } from '../src/core/server.js';
import { createEmotionStore } from '../src/core/stores/index.js';
import { DEFAULTS } from '../src/shared/settings.js';
import { PROTOCOL_VERSION, type SurfaceFrame, type WireEvent } from '../src/shared/protocol.js';
import { createBotApi } from '../src/telegram/bot-api.js';
import { createTelegramSurface, type TelegramSurface } from '../src/telegram/surface.js';
import { fakeProvider } from './fake-provider.js';
import { startFakeTelegram, type FakeTelegram } from './fake-telegram.js';

const OWNER = 4242;
let fake: FakeTelegram;
let dir: string;
let running: TelegramSurface[];

beforeEach(async () => {
  fake = await startFakeTelegram();
  dir = mkdtempSync(join(tmpdir(), 'navi-telegram-cards-'));
  running = [];
});
afterEach(async () => {
  await Promise.all(running.map((s) => s.stop()));
  await fake.close();
  rmSync(dir, { recursive: true, force: true });
});

function setup(desktopActive = false) {
  const tg = createTelegramSurface({
    api: createBotApi({ token: fake.token, baseUrl: fake.url }),
    allowedUserId: OWNER,
    dataDir: dir,
    desktopActive: () => desktopActive,
  });
  running.push(tg);
  const sent: SurfaceFrame[] = [];
  tg.surface.onFrame((f) => sent.push(f));
  let seq = 0;
  const push = (event: WireEvent) => tg.surface.send({ t: 'event', seq: ++seq, at: 0, turn: 1, event });
  tg.start();
  return { sent, push };
}

const confirm = (id: number): WireEvent =>
  ({ type: 'confirm', id, action: 'open_app', app: 'Notepad', detail: '', reason: 'you asked me to' }) as WireEvent;
const press = (data: string, messageId: number, from = OWNER) =>
  fake.queueUpdate({ callback_query: { id: `q${data}`, from: { id: from }, data, message: { message_id: messageId, chat: { id: from, type: 'private' } } } });
const lastEdit = () => fake.callsTo('editMessageText').at(-1)?.params;
const buttons = (p: Record<string, any> | undefined) => (p?.reply_markup?.inline_keyboard ?? []).flat().map((b: any) => b.text);
const noOthers = () => fake.calls.filter((c) => c.method === 'sendMessage');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('telegram confirm cards', () => {
  it('shows Approve / Deny, sends one answer, and edits to Approved with no buttons', async () => {
    const { sent, push } = setup();
    push({ type: 'user', text: 'hi', from: 'telegram' });
    push(confirm(7));
    await vi.waitFor(() => expect(fake.callsTo('sendMessage').at(-1)?.params.reply_markup).toBeTruthy());
    const card = fake.callsTo('sendMessage').at(-1)!.params;
    expect(card.text).toContain('open_app');
    expect(card.text).toContain('Notepad');
    expect(card.text).toContain('you asked me to');
    expect(card.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data)).toEqual(['c:7:y', 'c:7:n']);
    expect(buttons(card)).toEqual(['Approve', 'Deny']);
    press('c:7:y', 1);
    press('c:7:y', 1);
    await vi.waitFor(() => expect(fake.callsTo('answerCallbackQuery')).toHaveLength(2));
    expect(sent).toEqual([{ t: 'answer', id: 7, yes: true }]);
    expect(lastEdit()?.text).toContain('Approved');
    expect(lastEdit()?.reply_markup).toEqual({ inline_keyboard: [] });
  });

  it('settles a closed card, and a later press sends nothing and says already settled', async () => {
    const { sent, push } = setup();
    push({ type: 'user', text: 'hi', from: 'telegram' });
    push(confirm(7));
    await vi.waitFor(() => expect(noOthers()).toHaveLength(1));
    push({ type: 'confirmClosed', id: 7, by: 'desktop' });
    await vi.waitFor(() => expect(lastEdit()?.text).toContain('Already settled'));
    expect(buttons(lastEdit())).toEqual([]);
    press('c:7:n', 1);
    await vi.waitFor(() => expect(fake.callsTo('answerCallbackQuery')).toHaveLength(1));
    expect(fake.callsTo('answerCallbackQuery')[0]?.params.text).toMatch(/already settled/i);
    expect(sent).toEqual([]);
  });

  it('keeps an unprompted confirm off Telegram while a desktop is connected, but shows one from its own turn', async () => {
    const { push } = setup(true);
    push(confirm(1));
    await sleep(100);
    expect(noOthers()).toEqual([]);
    push({ type: 'user', text: 'hi', from: 'telegram' });
    push(confirm(2));
    await vi.waitFor(() => expect(noOthers()).toHaveLength(1));
  });

  it('shows an unprompted confirm when no desktop is connected', async () => {
    const { push } = setup(false);
    push(confirm(3));
    await vi.waitFor(() => expect(noOthers()).toHaveLength(1));
  });

  it('ignores button presses from anyone but the owner', async () => {
    const { sent, push } = setup();
    push({ type: 'user', text: 'hi', from: 'telegram' });
    push(confirm(7));
    await vi.waitFor(() => expect(noOthers()).toHaveLength(1));
    press('c:7:y', 1, 999);
    await sleep(150);
    expect(sent).toEqual([]);
    expect(fake.callsTo('answerCallbackQuery')).toEqual([]);
  });
});

describe('telegram draft cards', () => {
  const draft = (id: number): WireEvent => ({ type: 'draft', id, text: 'See you at six.', to: 'Sam' });

  it('sends Send and Discard as their action and edits the card', async () => {
    const { sent, push } = setup(true);
    push(draft(1));
    push(draft(2));
    await vi.waitFor(() => expect(noOthers()).toHaveLength(2));
    const card = noOthers()[0]!.params;
    expect(card.text).toContain('See you at six.');
    expect(buttons(card)).toEqual(['Send', 'Edit', 'Discard']);
    press('d:1:s', 1);
    press('d:2:x', 2);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent).toEqual([{ t: 'draft_answer', id: 1, action: 'send' }, { t: 'draft_answer', id: 2, action: 'discard' }]);
    await vi.waitFor(() => expect(fake.callsTo('editMessageText')).toHaveLength(2));
    expect(lastEdit()?.reply_markup).toEqual({ inline_keyboard: [] });
  });

  it('turns the next text after Edit into the edit, not a turn', async () => {
    const { sent, push } = setup();
    push(draft(1));
    await vi.waitFor(() => expect(noOthers()).toHaveLength(1));
    press('d:1:e', 1);
    await vi.waitFor(() => expect(noOthers()).toHaveLength(2));
    fake.queueUpdate({ message: { message_id: 5, from: { id: OWNER }, chat: { id: OWNER, type: 'private' }, text: 'make it shorter' } });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent).toEqual([{ t: 'draft_answer', id: 1, action: 'edit', text: 'make it shorter' }]);
    fake.queueUpdate({ message: { message_id: 6, from: { id: OWNER }, chat: { id: OWNER, type: 'private' }, text: 'thanks' } });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ t: 'send', text: 'thanks' });
  });

  it('clears a pending edit when any button is pressed', async () => {
    const { sent, push } = setup();
    push(draft(1));
    push(draft(2));
    await vi.waitFor(() => expect(noOthers()).toHaveLength(2));
    press('d:1:e', 1);
    await vi.waitFor(() => expect(noOthers()).toHaveLength(3));
    press('d:2:x', 2);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    fake.queueUpdate({ message: { message_id: 5, from: { id: OWNER }, chat: { id: OWNER, type: 'private' }, text: 'later' } });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ t: 'send', text: 'later' });
  });
});

describe('telegram unprompted events', () => {
  it('delivers a reminder as one plain message only with no desktop', async () => {
    const quiet = setup(true);
    quiet.push({ type: 'reminder', text: 'Call Mum' });
    await sleep(100);
    expect(noOthers()).toEqual([]);
    const { push } = setup(false);
    push({ type: 'reminder', text: 'Call Mum' });
    await vi.waitFor(() => expect(noOthers()).toHaveLength(1));
    expect(noOthers()[0]?.params.text).toBe('Call Mum');
    expect(noOthers()[0]?.params.reply_markup).toBeUndefined();
  });

  it('shows a remark with three buttons and sends the matching remark_action', async () => {
    const { sent, push } = setup();
    push({ type: 'remark', text: 'You have been at it a while.' });
    await vi.waitFor(() => expect(noOthers()).toHaveLength(1));
    expect(buttons(noOthers()[0]!.params)).toEqual(['Thanks', 'Not now', 'Stop bringing this up']);
    press('r:m', 1);
    await vi.waitFor(() => expect(sent).toEqual([{ t: 'remark_action', action: 'mute' }]));
    expect(lastEdit()?.reply_markup).toEqual({ inline_keyboard: [] });
  });
});

describe('telegram with the real runtime', () => {
  function runtimeWith(desktop: boolean) {
    const { provider } = fakeProvider({ turns: [] });
    const runtime = createRuntime({
      settings: () => DEFAULTS,
      createProvider: () => provider,
      registry: { schemas: () => [], run: () => { throw new Error('no tools'); } } as never,
      emotion: createEmotionStore(dir),
      memory: { recall: () => ({ lines: [], used: [] }), used: () => {}, episode: () => {}, prefer: () => {} },
    });
    const tg = createTelegramSurface({
      api: createBotApi({ token: fake.token, baseUrl: fake.url }), allowedUserId: OWNER, dataDir: dir,
      desktopActive: runtime.desktopActive,
    });
    running.push(tg);
    runtime.onSurface(tg.surface);
    if (desktop) {
      const d: Surface = {
        hello: { t: 'hello', v: PROTOCOL_VERSION, token: '', surface: { kind: 'desktop', id: 'desktop' }, capabilities: [], lastSeq: 0, epoch: '' },
        address: 'desktop', send: () => {}, close: () => {}, onFrame: () => {}, onClose: () => {},
      };
      runtime.onSurface(d);
    }
    tg.start();
    return runtime;
  }

  it('delivers a due reminder to the owner with no desktop connected', async () => {
    runtimeWith(false).emit({ type: 'reminder', text: 'Take the bins out' });
    await vi.waitFor(() => expect(noOthers()).toHaveLength(1));
    expect(noOthers()[0]?.params).toMatchObject({ chat_id: OWNER, text: 'Take the bins out' });
  });

  it('sends nothing to Telegram while a desktop is connected', async () => {
    runtimeWith(true).emit({ type: 'reminder', text: 'Take the bins out' });
    await sleep(150);
    expect(noOthers()).toEqual([]);
  });
});
