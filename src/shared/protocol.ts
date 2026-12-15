/**
 * The wire protocol of docs/adr/0002-core-and-surfaces.md § 3: one typed definition of every
 * frame, shared by core and every surface, plus the validation of whatever arrives off the wire.
 *
 * Pure: no Electron, no sockets, no clock. `ChatEvent` stays where it is (the renderer imports it
 * from there) and is only referenced here.
 */

import type { RoomLevel } from './room.js';
import type { ChatEvent } from '../main/conversation.js';
export type { ChatEvent };
import type { ActivityEvent } from './activity.js';
import type { Sound } from './babble.js';

export const PROTOCOL_VERSION = 2;
/** Core supports the current version and the one before it (ADR § 3). */
export const MIN_PROTOCOL_VERSION = PROTOCOL_VERSION - 1;

/** The first version whose surfaces know the `state` event (NAV-156). */
export const STATE_EVENT_VERSION = 2;

export const CLOSE_BAD_FRAME = 4000;
export const CLOSE_AUTH = 4001;
export const CLOSE_UNSUPPORTED_VERSION = 4002;

export type CloseCode = typeof CLOSE_BAD_FRAME | typeof CLOSE_AUTH | typeof CLOSE_UNSUPPORTED_VERSION;
export interface Close {
  code: CloseCode;
  reason: string;
}

/** One env or header entry as a surface sees it: the value is always blank, `hasValue` says whether one is stored. */
export interface McpSecretView { key: string; value: ''; hasValue: boolean }

/** An MCP server as surfaces see it: its config with every secret blanked, plus live status. */
export interface McpServerView {
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args: string[];
  url?: string;
  enabled: boolean;
  env: McpSecretView[];
  headers: McpSecretView[];
  state: 'connecting' | 'connected' | 'failed' | 'off';
  tools: number;
  /** `connecting`, `connected (3 tools)`, `failed: reason` or `off`. */
  text: string;
}

/** `listening` is the desktop's local mic state, never core's; two members are new (ADR § 3). */
export type WireEvent =
  | Exclude<ChatEvent, { type: 'listening' }>
  | { type: 'user'; text: string; from: string }
  | { type: 'confirmClosed'; id: number; by: string }
  | { type: 'mcp'; servers: McpServerView[] }
  /** Something Navi wrote for the owner to send onward (to whom, if she said). */
  | { type: 'draft'; id: number; text: string; to?: string }
  /** An unprompted remark. */
  | { type: 'remark'; text: string }
  /** She has come close and wants their attention, before she says anything (emotions.md §13). */
  | { type: 'near' }
  /** How she holds herself toward their hand for now (emotions.md §14). Sent to the desktop only. */
  | { type: 'stance'; stance: 'away' | 'still' | 'closer' | 'push' | 'hit' }
  /** A sound she chose to make, wordless (`shared/babble.ts`). Sent to the desktop only, which plays it. */
  | { type: 'sound'; sound: Sound; loud: boolean; long: boolean }
  /**
   * A local model is being loaded and primed (`warming`), or that has settled, well or not
   * (`ready`), or is out of memory (`unloaded`): she looks asleep until it loads again.
   */
  | { type: 'presence'; state: 'warming' | 'ready' | 'unloaded' }
  /** How much room the Mac leaves her (`shared/room.ts`): short of full, she looks drowsy. */
  | { type: 'room'; level: RoomLevel };

/**
 * An event as a surface of protocol version `v` is sent it. One too old for `state` gets the
 * `error` it does know, with an empty message: it ends the turn there and shows nothing.
 */
export function eventFor(event: WireEvent, v: number): WireEvent {
  return event.type === 'state' && v < STATE_EVENT_VERSION ? { type: 'error', message: '' } : event;
}

export type SurfaceKind = 'desktop' | 'telegram' | 'android';

/** `devices:list`: a surface connected to core right now, for Settings' More devices. */
export interface ConnectedDevice {
  kind: SurfaceKind;
  id: string;
  /** Where it connects from: 127.0.0.1 for this computer, a Tailscale address for another. */
  address: string;
  /** When it connected, ms since the epoch. */
  since: number;
}
const KINDS: readonly string[] = ['desktop', 'telegram', 'android'];

/** What the surface saw when the user sent a message (e.g. the cursor sample). Opaque to the protocol. */
export type SendContext = Record<string, unknown>;

// ── surface → core ──────────────────────────────────────────────────────────────────────────

export interface HelloFrame {
  t: 'hello';
  v: number;
  token: string;
  surface: { id: string; kind: SurfaceKind };
  capabilities: string[];
  lastSeq: number;
  epoch: string;
}
/** An image sent with a message: its MIME type (`image/...`) and base64 data. */
export interface SendImage { mime: string; data: string }
export const MAX_SEND_IMAGES = 4;
export interface SendFrame { t: 'send'; text: string; context?: SendContext; images?: SendImage[] }
export interface CancelFrame { t: 'cancel'; turn?: number; halt?: boolean }
export interface AnswerFrame { t: 'answer'; id: number; yes: boolean }
/** The owner's answer to a draft: send it, send it edited (`text` required), or throw it away. */
export interface DraftAnswerFrame { t: 'draft_answer'; id: number; action: 'send' | 'edit' | 'discard'; text?: string }
export interface FeedbackFrame { t: 'feedback'; turn: number; up: boolean }
/** Which bubble button was pressed: Thanks, Not now, Stop bringing this up. */
export type RemarkAction = 'ack' | 'dismiss' | 'mute';
export interface RemarkActionFrame { t: 'remark_action'; action: RemarkAction; id?: string }
export interface ResultFrame { t: 'result'; callId: string; ok: boolean; data?: unknown; reason?: string }
export interface AckFrame { t: 'ack'; seq: number }
export interface PresenceFrame { t: 'presence'; foreground: boolean }
export interface ActivityFrame { t: 'activity'; event: ActivityEvent }
export interface CapsFrame { t: 'caps'; capabilities: string[] }
export interface ClearLogsFrame { t: 'clear_logs' }
/** Ask core for what it holds (memory, notes, emotion, the last prompt); answered by one `reply` with the same id. */
export interface QueryFrame { t: 'query'; id: number; name: string; args?: unknown }

/**
 * The args of the `wake` query: the surface's machine woke from sleep (`resume`), its chat was
 * opened (`chat`) or she was poked (`poke`), which an awake core acts on only after a long idle, or
 * the owner asked for it (`user`, "Wake her"). While she is asleep every one of them checks at
 * once (NAV-156). Answered with an empty `reply`; the outcome arrives as events. A query rather
 * than a frame, so a core that predates it refuses it instead of closing the link.
 */
export interface WakeArgs { reason: 'resume' | 'chat' | 'poke' | 'user' }

export type SurfaceFrame =
  | HelloFrame | SendFrame | CancelFrame | AnswerFrame | DraftAnswerFrame | FeedbackFrame | RemarkActionFrame | ResultFrame
  | AckFrame | PresenceFrame | ActivityFrame | CapsFrame | ClearLogsFrame | QueryFrame;

// ── core → surface ──────────────────────────────────────────────────────────────────────────

export interface HelloOkFrame {
  t: 'hello_ok';
  v: number;
  core: string;
  epoch: string;
  head: number;
  resume: 'replay' | 'snapshot';
}
export interface EventFrame { t: 'event'; seq: number; at: number; turn: number; event: WireEvent }
export interface CallFrame {
  t: 'call';
  callId: string;
  tool: string;
  args: unknown;
  needs: string;
  context?: SendContext;
  deadlineMs: number;
}
export interface PingFrame { t: 'ping' }
export interface ReplyFrame { t: 'reply'; id: number; ok: boolean; data?: unknown; reason?: string }

/**
 * An unprompted remark for one surface. A standalone frame, not part of the seq'd event stream:
 * it reaches exactly one surface, so no other surface sees a seq gap.
 */
export interface RemarkFrame { t: 'remark'; id: string; text: string; choices: { id: RemarkAction; label: string }[] }

export type CoreFrame = HelloOkFrame | EventFrame | CallFrame | PingFrame | ReplyFrame | RemarkFrame;

export function encode(frame: CoreFrame): string {
  return JSON.stringify(frame);
}

// ── validation ──────────────────────────────────────────────────────────────────────────────

/** The supported range as a sentence, for the 4002 reason. */
export function supportedRange(): string {
  return MIN_PROTOCOL_VERSION === PROTOCOL_VERSION
    ? `${PROTOCOL_VERSION}`
    : `${MIN_PROTOCOL_VERSION} to ${PROTOCOL_VERSION}`;
}

/** Null when `v` is a version core speaks; otherwise the 4002 close. */
export function checkVersion(v: number): Close | null {
  if (Number.isInteger(v) && v >= MIN_PROTOCOL_VERSION && v <= PROTOCOL_VERSION) return null;
  return {
    code: CLOSE_UNSUPPORTED_VERSION,
    reason: `Unsupported protocol version ${v}. Core supports versions ${supportedRange()}; this app needs updating.`,
  };
}

const bad = (reason: string): Close => ({ code: CLOSE_BAD_FRAME, reason });

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => x !== null && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown): x is string => typeof x === 'string';
const int = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);
const bool = (x: unknown): x is boolean => typeof x === 'boolean';

/** Capabilities are a set of names: anything that is not a non-empty string is dropped. */
function capabilities(x: unknown): string[] | null {
  if (!Array.isArray(x)) return null;
  return [...new Set(x.filter((c): c is string => str(c) && c !== ''))];
}

/** Keep image entries with an `image/` mime and non-empty data, at most MAX_SEND_IMAGES; the rest are dropped. */
function sendImages(x: unknown): SendImage[] {
  if (!Array.isArray(x)) return [];
  const out: SendImage[] = [];
  for (const i of x) {
    if (out.length === MAX_SEND_IMAGES) break;
    if (isObj(i) && str(i.mime) && i.mime.startsWith('image/') && str(i.data) && i.data !== '') out.push({ mime: i.mime, data: i.data });
  }
  return out;
}

function activityEvent(x: unknown): ActivityEvent | null {
  if (!isObj(x) || !isObj(x.app)) return null;
  const { bundleId, name } = x.app;
  if (!str(bundleId) || !str(name) || typeof x.at !== 'number' || !Number.isFinite(x.at)) return null;
  return { app: { bundleId, name }, at: x.at };
}

/**
 * Parse one frame a surface sent. A value off the wire is a value someone typed: every field is
 * checked against its declared type, optional fields of the wrong type are dropped (as
 * `applyUpdate` drops them), required ones fail the frame. Unknown extra fields are ignored.
 * `hello`'s version is not judged here; see `checkVersion`.
 */
export function parseSurfaceFrame(raw: string): SurfaceFrame | Close {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return bad('That was not valid JSON.');
  }
  if (!isObj(value)) return bad('A frame must be a JSON object.');
  const f = value;
  const need = (what: string): Close => bad(`A ${String(f.t)} frame needs ${what}.`);

  switch (f.t) {
    case 'hello': {
      const caps = capabilities(f.capabilities);
      if (!int(f.v)) return need('an integer v');
      if (!str(f.token)) return need('a token');
      if (!isObj(f.surface) || !str(f.surface.id) || f.surface.id === '') return need('a surface id');
      if (!str(f.surface.kind) || !KINDS.includes(f.surface.kind)) return need('a surface kind of desktop, telegram or android');
      if (!caps) return need('a capabilities list');
      if (!int(f.lastSeq) || f.lastSeq < 0) return need('a lastSeq of 0 or more');
      if (!str(f.epoch)) return need('an epoch');
      return {
        t: 'hello', v: f.v, token: f.token,
        surface: { id: f.surface.id, kind: f.surface.kind as SurfaceKind },
        capabilities: caps, lastSeq: f.lastSeq, epoch: f.epoch,
      };
    }
    case 'send': {
      if (!str(f.text)) return need('text as a string');
      const frame: SendFrame = { t: 'send', text: f.text };
      if (isObj(f.context)) frame.context = f.context;
      const images = sendImages(f.images);
      if (images.length > 0) frame.images = images;
      return frame;
    }
    case 'cancel': {
      const frame: CancelFrame = { t: 'cancel' };
      if (int(f.turn)) frame.turn = f.turn;
      if (bool(f.halt)) frame.halt = f.halt;
      return frame;
    }
    case 'answer':
      if (!int(f.id)) return need('an integer id');
      if (!bool(f.yes)) return need('yes as true or false');
      return { t: 'answer', id: f.id, yes: f.yes };
    case 'draft_answer': {
      if (!int(f.id)) return need('an integer id');
      if (f.action !== 'send' && f.action !== 'edit' && f.action !== 'discard') return need('action as send, edit or discard');
      if (f.action !== 'edit') return { t: 'draft_answer', id: f.id, action: f.action };
      if (!str(f.text)) return need('text when the action is edit');
      return { t: 'draft_answer', id: f.id, action: 'edit', text: f.text };
    }
    case 'feedback':
      if (!int(f.turn)) return need('an integer turn');
      if (!bool(f.up)) return need('up as true or false');
      return { t: 'feedback', turn: f.turn, up: f.up };
    case 'remark_action':
      if (f.action !== 'ack' && f.action !== 'dismiss' && f.action !== 'mute') return need('action as ack, dismiss or mute');
      return str(f.id) ? { t: 'remark_action', action: f.action, id: f.id } : { t: 'remark_action', action: f.action };
    case 'result': {
      if (!str(f.callId)) return need('a callId');
      if (!bool(f.ok)) return need('ok as true or false');
      const frame: ResultFrame = { t: 'result', callId: f.callId, ok: f.ok };
      if ('data' in f) frame.data = f.data;
      if (str(f.reason)) frame.reason = f.reason;
      return frame;
    }
    case 'ack':
      if (!int(f.seq) || f.seq < 0) return need('a seq of 0 or more');
      return { t: 'ack', seq: f.seq };
    case 'presence':
      if (!bool(f.foreground)) return need('foreground as true or false');
      return { t: 'presence', foreground: f.foreground };
    case 'activity': {
      const event = activityEvent(f.event);
      return event ? { t: 'activity', event } : need('an event with an app and a time');
    }
    case 'caps': {
      const caps = capabilities(f.capabilities);
      return caps ? { t: 'caps', capabilities: caps } : need('a capabilities list');
    }
    case 'clear_logs':
      return { t: 'clear_logs' };
    case 'query': {
      if (!int(f.id)) return need('an integer id');
      if (!str(f.name) || f.name === '') return need('a name');
      const frame: QueryFrame = { t: 'query', id: f.id, name: f.name };
      if ('args' in f) frame.args = f.args;
      return frame;
    }
    default:
      return bad('That frame type is not one I know.');
  }
}

export const isClose = (x: SurfaceFrame | Close): x is Close => 'code' in x;
