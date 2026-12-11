/**
 * The Telegram surface (ADR 0002 § 1: the adapter runs inside core). It long-polls the Bot API
 * for the one allowed owner, turns their messages into `send` frames, and turns the events of the
 * turns it started into a streamed reply with her mood at the foot. Plain Node, no Electron.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Surface } from '../core/server.js';
import { PROTOCOL_VERSION, type CoreFrame, type SurfaceFrame, type WireEvent } from '../shared/protocol.js';
import { receiptFor } from '../shared/chat-model.js';
import { redact } from '../shared/redact.js';
import type { BotApi, TelegramMessage, TelegramUpdate } from './bot-api.js';
import { createCards } from './cards.js';
import { createMedia, type MediaOptions } from './media.js';
import { moodLine, sameMood, type Mood } from './mood-line.js';
import { createReply, type Reply } from './reply.js';

export const SURFACE_ID = 'telegram';
export const LISTENING_TEXT = "I'm here, and I'm listening.";
/** The one mark an unanswered message gets while she is asleep, and what to try if Telegram will not take it. */
export const ASLEEP_REACTION = '💤';
export const ASLEEP_REACTION_FALLBACK = '😴';
/**
 * How a kind or mean message is answered here (emotions.md §6): a reaction on the owner's own
 * message, before she replies. Telegram has no body to glow or dim, and takes only its own set
 * of reaction emoji, so these stand in for the §9.2 pools.
 */
export const MANNER_REACTION = { kind: '🥰', mean: '💔' } as const;
export const POLL_SECONDS = 30;
export const BACKOFF_START_MS = 1000;
export const BACKOFF_MAX_MS = 30_000;

export interface TelegramSurfaceOptions {
  api: BotApi;
  allowedUserId: number;
  /** Where `telegram-offset.json` lives. */
  dataDir: string;
  log?: (line: string) => void;
  random?: () => number;
  /** True while a desktop is connected (`runtime.desktopActive`); unprompted events then stay off Telegram. Defaults to no desktop. */
  desktopActive?: () => boolean;
  /** Test seams for photos and voice notes: the Runner and where whisper lives. */
  media?: Omit<MediaOptions, 'api' | 'log'>;
}

export interface TelegramSurface {
  /** Hand this to `runtime.onSurface`. */
  surface: Surface;
  /** Begin long polling. */
  start(): void;
  stop(): Promise<void>;
}

export function createTelegramSurface(opts: TelegramSurfaceOptions): TelegramSurface {
  const { api, allowedUserId, log = () => {}, random, desktopActive = () => false } = opts;
  const offsetFile = join(opts.dataDir, 'telegram-offset.json');
  const warn = (what: string, err: unknown): void =>
    log(`telegram: ${what}: ${err instanceof Error ? err.message : String(err)}`);

  let frameHandler: (frame: SurfaceFrame) => void = () => {};
  let closeHandler: () => void = () => {};
  const media = createMedia({ api, log, ...opts.media });
  const toCore = (frame: SurfaceFrame): void => frameHandler(frame);

  // ── what core says ──────────────────────────────────────────────────────────────────────
  /** A private chat's id is the user's id, so the owner can be reached before they ever write. */
  const ownerChat: number = allowedUserId;
  const cards = createCards({ api, chatId: ownerChat, toCore, desktopActive, log });
  let reply: Reply | null = null;
  /** True from the owner's Telegram message until its turn ends: confirms in it are theirs to answer here. */
  let ownTurn = false;
  let text = '';
  /** What this turn's actions did, for a turn that ends on them with nothing said. */
  let receipts: string[] = [];
  /** The owner's latest message, which an outage marks. */
  let lastOwnerMessage: number | null = null;
  /** True once this outage has been marked: one reaction per outage, cleared when she is ready. */
  let reacted = false;
  let latest: Mood | null = null;
  let lastShown: Mood | null = null;

  /** A single reaction, once per outage, and nothing else: Telegram has no body to show her state. */
  function markAsleep(): void {
    if (reacted || lastOwnerMessage === null) return;
    reacted = true;
    const message_id = lastOwnerMessage;
    const react = (emoji: string) =>
      api.setMessageReaction({ chat_id: ownerChat, message_id, reaction: [{ type: 'emoji', emoji }] });
    void react(ASLEEP_REACTION).catch(() => react(ASLEEP_REACTION_FALLBACK)).catch((err) => warn('could not react', err));
  }

  function onEvent(event: WireEvent): void {
    switch (event.type) {
      case 'user':
        // Only turns this surface started are followed.
        ownTurn = event.from === SURFACE_ID;
        reply = ownTurn ? createReply({ api, chatId: ownerChat, log }) : null;
        text = '';
        receipts = [];
        return;
      case 'action':
        if (event.ok) receipts.push(receiptFor(event.tool, true, event.detail).label);
        return;
      case 'emotion':
        latest = { emotion: event.emotion, relationship: event.relationship };
        if (event.reaction && ownTurn && lastOwnerMessage !== null) {
          void api.setMessageReaction({
            chat_id: ownerChat,
            message_id: lastOwnerMessage,
            reaction: [{ type: 'emoji', emoji: MANNER_REACTION[event.reaction] }],
          }).catch((err) => warn('could not react', err));
        }
        return;
      case 'start': return reply?.start();
      case 'delta':
        text += event.text;
        return reply?.text(text);
      case 'done': {
        const r = reply;
        reply = null;
        ownTurn = false;
        const foot = r && latest && !sameMood(lastShown, latest) ? moodLine(latest, random) : undefined;
        if (foot) lastShown = latest;
        const said = event.text || text;
        // A turn that ended on settled actions says nothing: the receipts are the reply.
        if (said === '' && receipts.length > 0 && !event.cancelled) void r?.done(`✓ ${receipts.join(', ')}`, foot);
        else void r?.done(said, foot);
        return;
      }
      case 'presence':
        if (event.state === 'ready') reacted = false;
        return;
      case 'state':
      case 'error': {
        // `busy` refuses a new message and leaves the running turn alone.
        if (event.type === 'state' && event.state === 'busy') return;
        if (event.type === 'state' && (event.state === 'asleep' || event.state === 'waking')) {
          // The owner's message went unanswered: a refused one names who sent it, a failed turn is ours if we started it.
          if (event.accepted === false ? event.from === SURFACE_ID : ownTurn) markAsleep();
        }
        const r = reply;
        reply = null;
        ownTurn = false;
        // Nothing is said for her (NAV-156): words she did get out stand, and otherwise nothing.
        void (text === '' ? r?.drop() : r?.done(text));
        return;
      }
      case 'confirm': return cards.confirm(event, ownTurn);
      case 'confirmClosed': return cards.confirmClosed(event.id);
      case 'draft': return cards.draft(event);
      case 'reminder': return cards.reminder(event.text);
      case 'remark': return cards.remark(event.text);
      default: return;
    }
  }

  const surface: Surface = {
    hello: {
      t: 'hello', v: PROTOCOL_VERSION, token: '', surface: { kind: 'telegram', id: SURFACE_ID },
      capabilities: [], lastSeq: 0, epoch: '',
    },
    address: 'telegram',
    send(frame: CoreFrame) {
      if (frame.t === 'event') onEvent(frame.event);
    },
    close: () => { void stop(); },
    onFrame: (h) => { frameHandler = h; },
    onClose: (h) => { closeHandler = h; },
  };

  // ── what the owner says ─────────────────────────────────────────────────────────────────
  const refuse = (senderId: number | undefined, chatId: number | undefined): void => {
    log(`telegram: ignored ${JSON.stringify(redact({ sender: senderId ?? null, chat: chatId ?? null }))}`);
  };

  async function onMessage(m: TelegramMessage): Promise<void> {
    if (m.from?.id !== allowedUserId || m.chat.type !== 'private') return refuse(m.from?.id, m.chat.id);
    lastOwnerMessage = m.message_id;
    if (m.photo?.length) return toCore(await media.photo(m));
    if (m.voice) return toCore(await media.voice(m));
    const body = m.text?.trim() ?? '';
    if (body === '') return;
    if (body === '/start' || body.startsWith('/start ') || body.startsWith('/start@')) {
      await api.sendMessage({ chat_id: m.chat.id, text: LISTENING_TEXT });
      return;
    }
    if (cards.takeEdit(body)) return;
    toCore({ t: 'send', text: body });
  }

  async function onUpdate(u: TelegramUpdate): Promise<void> {
    if (u.message) return onMessage(u.message);
    if (u.callback_query) {
      const q = u.callback_query;
      if (q.from.id !== allowedUserId || q.message?.chat.type !== 'private') return refuse(q.from.id, q.message?.chat.id);
      return cards.press(q);
    }
  }

  // ── the poller ──────────────────────────────────────────────────────────────────────────
  let abort: AbortController | null = null;
  let loop: Promise<void> = Promise.resolve();

  const readOffset = (): number => {
    try {
      const n = (JSON.parse(readFileSync(offsetFile, 'utf8')) as { offset?: unknown }).offset;
      return typeof n === 'number' && Number.isInteger(n) ? n : 0;
    } catch { return 0; }
  };
  const writeOffset = (offset: number): void => {
    try {
      mkdirSync(dirname(offsetFile), { recursive: true });
      const tmp = `${offsetFile}.tmp`;
      writeFileSync(tmp, JSON.stringify({ offset }));
      renameSync(tmp, offsetFile);
    } catch (err) { warn('could not save the update offset', err); }
  };

  async function poll(signal: AbortSignal): Promise<void> {
    let offset = readOffset();
    let backoff = BACKOFF_START_MS;
    while (!signal.aborted) {
      try {
        const updates = await api.getUpdates({ offset, timeout: POLL_SECONDS, signal });
        backoff = BACKOFF_START_MS;
        for (const u of updates) {
          offset = u.update_id + 1;
          try { await onUpdate(u); } catch (err) { warn('could not handle an update', err); }
          writeOffset(offset);
        }
      } catch (err) {
        if (signal.aborted) return;
        warn(`poll failed, retrying in ${backoff / 1000}s`, err);
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, backoff);
          signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
        });
        backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
      }
    }
  }

  async function stop(): Promise<void> {
    abort?.abort();
    abort = null;
    await loop;
    closeHandler();
  }

  return {
    surface,
    start() {
      if (abort) return;
      abort = new AbortController();
      loop = poll(abort.signal);
    },
    stop,
  };
}
