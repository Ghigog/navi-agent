/**
 * The desktop's side of the core socket (docs/adr/0002-core-and-surfaces.md §§ 3 and 5): hello with
 * the token and the resume point, events in, acks out, calls handed to the desktop's tools, and a
 * quiet reconnect when the link drops. Electron-free; uses the global `WebSocket`.
 */

import {
  CLOSE_AUTH, CLOSE_UNSUPPORTED_VERSION, PROTOCOL_VERSION,
  type ActivityFrame, type CallFrame, type CoreFrame, type EventFrame, type RemarkAction, type RemarkFrame, type SendContext, type SurfaceFrame,
} from '../shared/protocol.js';

export type LinkState = 'connecting' | 'live' | 'reconnecting';

/** Where the link got to, so a new connection resumes instead of replaying everything. */
export interface ResumePoint { lastSeq: number; epoch: string }
export interface ResumeStore {
  load(): ResumePoint | null | Promise<ResumePoint | null>;
  save(point: ResumePoint): void;
}

export interface CoreLinkOptions {
  url: string;
  token: string;
  capabilities: string[];
  onEvent: (frame: EventFrame) => void;
  onCall: (call: CallFrame) => void;
  /** An unprompted remark from core's presence loop; shown, never queued or replayed. */
  onRemark?: (frame: RemarkFrame) => void;
  /** `reason` is set when core closed the link for a reason the user can act on (4001, 4002). */
  onState: (state: LinkState, reason?: string) => void;
  store: ResumeStore;
  surfaceId?: string;
  random?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

export interface CoreLink {
  send(text: string, context?: SendContext): void;
  cancel(halt?: boolean): void;
  answer(id: number, yes: boolean): void;
  feedback(turn: number, up: boolean): void;
  remarkAction(action: RemarkAction, id: string): void;
  /** The foreground app changed; core's presence loop decides whether that is worth a remark. */
  activity(event: ActivityFrame['event']): void;
  /** Forget the logs core keeps for presence (Settings → delete data). */
  clearLogs(): void;
  result(callId: string, outcome: { ok: boolean; data?: unknown; reason?: string }): void;
  caps(list: string[]): void;
  /** Ask core for what it holds. Rejects when the link is not live, core refuses, or the link drops first. */
  query<T = unknown>(name: string, args?: unknown): Promise<T>;
  close(): void;
}

const QUERY_TIMEOUT_MS = 10_000;
const FIRST_DELAY_MS = 1000;
const MAX_DELAY_MS = 30_000;
export const SURFACE_ID = 'desktop';

/** 1 s doubling to 30 s, shaved by up to a fifth so a fleet of surfaces does not retry in step. */
export function backoffDelay(attempt: number, random: () => number): number {
  const base = Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** attempt);
  return Math.round(base * (1 - 0.2 * random()));
}

function parseCoreFrame(data: unknown): CoreFrame | null {
  if (typeof data !== 'string') return null;
  try {
    const f = JSON.parse(data) as { t?: unknown };
    return f && typeof f === 'object' && typeof f.t === 'string' ? (f as CoreFrame) : null;
  } catch {
    return null;
  }
}

const hello = (token: string, id: string, capabilities: string[], point: ResumePoint): SurfaceFrame => ({
  t: 'hello', v: PROTOCOL_VERSION, token, surface: { id, kind: 'desktop' }, capabilities,
  lastSeq: point.lastSeq, epoch: point.epoch,
});

export function createCoreLink(opts: CoreLinkOptions): CoreLink {
  const random = opts.random ?? Math.random;
  const setTimer = opts.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimeout ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const id = opts.surfaceId ?? SURFACE_ID;

  let ws: WebSocket | null = null;
  let live = false;
  let closed = false;
  let attempt = 0;
  let timer: unknown = null;
  let everLive = false;
  let point: ResumePoint = { lastSeq: 0, epoch: '' };
  let capabilities = [...opts.capabilities];
  let queryId = 0;
  const queries = new Map<number, { resolve(data: unknown): void; reject(err: Error): void }>();
  const failQueries = (message: string): void => {
    for (const q of [...queries.values()]) q.reject(new Error(message));
    queries.clear();
  };

  const transmit = (frame: SurfaceFrame): void => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
  };
  const sendLive = (frame: SurfaceFrame): void => { if (live) transmit(frame); };

  function scheduleReconnect(reason?: string): void {
    if (closed) return;
    opts.onState('reconnecting', reason);
    // Core refusing us (wrong token, wrong version) will not change by asking quicker: wait the long delay.
    const delay = reason ? MAX_DELAY_MS : backoffDelay(attempt, random);
    attempt += 1;
    timer = setTimer(() => { timer = null; void connect(); }, delay);
  }

  async function connect(): Promise<void> {
    if (closed) return;
    if (!everLive && attempt === 0) opts.onState('connecting');
    if (attempt === 0 && point.epoch === '' && point.lastSeq === 0) {
      try { point = (await opts.store.load()) ?? point; } catch { /* start from nothing */ }
      if (closed) return;
    }
    let socket: WebSocket;
    try {
      socket = new WebSocket(opts.url);
    } catch {
      scheduleReconnect();
      return;
    }
    ws = socket;
    let reason: string | undefined;
    socket.onopen = () => transmit(hello(opts.token, id, capabilities, point));
    socket.onmessage = (m) => {
      if (ws !== socket) return;
      const frame = parseCoreFrame(m.data);
      if (frame) handle(frame);
    };
    socket.onerror = () => { /* the close that follows does the work */ };
    socket.onclose = (e) => {
      if (ws !== socket) return;
      ws = null;
      live = false;
      failQueries('Core is not connected.');
      if (e.code === CLOSE_AUTH || e.code === CLOSE_UNSUPPORTED_VERSION) reason = e.reason || `Core closed the link (${e.code}).`;
      scheduleReconnect(reason);
    };
  }

  function handle(frame: CoreFrame): void {
    switch (frame.t) {
      case 'hello_ok':
        if (frame.epoch !== point.epoch || frame.resume === 'snapshot') {
          point = { lastSeq: 0, epoch: frame.epoch };
          opts.store.save(point);
        }
        live = true;
        everLive = true;
        attempt = 0;
        opts.onState('live');
        break;
      case 'event':
        if (!live || frame.seq <= point.lastSeq) break;
        try { opts.onEvent(frame); } finally {
          point = { ...point, lastSeq: frame.seq };
          opts.store.save(point);
          transmit({ t: 'ack', seq: frame.seq });
        }
        break;
      case 'call':
        if (live) opts.onCall(frame);
        break;
      case 'remark':
        if (live) opts.onRemark?.(frame);
        break;
      case 'reply': {
        const q = queries.get(frame.id);
        if (!q) break;
        queries.delete(frame.id);
        if (frame.ok) q.resolve(frame.data);
        else q.reject(new Error(frame.reason ?? 'Core could not answer.'));
        break;
      }
      case 'ping':
        break;
    }
  }

  void connect();

  return {
    send: (text, context) => sendLive(context ? { t: 'send', text, context } : { t: 'send', text }),
    cancel: (halt) => sendLive(halt ? { t: 'cancel', halt } : { t: 'cancel' }),
    answer: (aid, yes) => sendLive({ t: 'answer', id: aid, yes }),
    feedback: (turn, up) => sendLive({ t: 'feedback', turn, up }),
    remarkAction: (action, rid) => sendLive({ t: 'remark_action', action, id: rid }),
    activity: (event) => sendLive({ t: 'activity', event }),
    clearLogs: () => sendLive({ t: 'clear_logs' }),
    result: (callId, o) => {
      const frame: SurfaceFrame = { t: 'result', callId, ok: o.ok };
      if ('data' in o) frame.data = o.data;
      if (o.reason !== undefined) frame.reason = o.reason;
      sendLive(frame);
    },
    caps: (list) => { capabilities = [...list]; sendLive({ t: 'caps', capabilities }); },
    query: <T>(name: string, args?: unknown) => new Promise<T>((resolve, reject) => {
      if (!live) return reject(new Error('Core is not connected.'));
      const id = queryId++;
      const timer = setTimer(() => {
        queries.delete(id);
        reject(new Error('Core did not answer in time.'));
      }, QUERY_TIMEOUT_MS);
      queries.set(id, {
        resolve: (data) => { clearTimer(timer); resolve(data as T); },
        reject: (err) => { clearTimer(timer); reject(err); },
      });
      transmit(args === undefined ? { t: 'query', id, name } : { t: 'query', id, name, args });
    }),
    close: () => {
      closed = true;
      live = false;
      failQueries('Core is not connected.');
      if (timer !== null) clearTimer(timer);
      const s = ws;
      ws = null;
      s?.close();
    },
  };
}

/** True when core at `url` accepts our hello; false on refusal, timeout or connection error. Never throws. */
export function probe(url: string, token: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let ws: WebSocket | null = null;
    let done = false;
    const finish = (ok: boolean): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws?.close(); } catch { /* already gone */ }
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      ws = new WebSocket(url);
      ws.onopen = () => ws?.send(JSON.stringify(hello(token, 'desktop-probe', [], { lastSeq: 0, epoch: '' })));
      ws.onmessage = (m) => finish(parseCoreFrame(m.data)?.t === 'hello_ok');
      ws.onerror = () => finish(false);
      ws.onclose = () => finish(false);
    } catch {
      finish(false);
    }
  });
}
