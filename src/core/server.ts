/**
 * navi-core's socket (ADR 0002 §§ 3 and 4): plain ws://, JSON text frames, a token-checked hello
 * first. This file owns the handshake only; what an accepted surface can say afterwards is the
 * caller's, through `onSurface`.
 *
 * Plain Node: no Electron.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import pkg from '../../package.json';
import {
  checkVersion, CLOSE_AUTH, CLOSE_BAD_FRAME, encode, isClose, parseSurfaceFrame, PROTOCOL_VERSION,
  type CoreFrame, type HelloFrame, type HelloOkFrame, type SurfaceFrame,
} from '../shared/protocol.js';
import { resolveBindHost, type BindOptions } from './bind.js';

export const HELLO_TIMEOUT_MS = 5000;
export const AUTH_FAIL_DELAY_MS = 500;
export const AUTH_FAIL_LIMIT = 5;
export const AUTH_FAIL_WINDOW_MS = 60_000;
const MAX_FRAME_BYTES = 1024 * 1024;

/** What core tells a surface it just accepted: the rest of `hello_ok`. */
export type Resume = Pick<HelloOkFrame, 'epoch' | 'head' | 'resume'>;

/** One accepted surface. Frames after hello arrive through `onFrame`, already parsed. */
export interface Surface {
  hello: HelloFrame;
  address: string;
  send(frame: CoreFrame): void;
  close(code?: number, reason?: string): void;
  onFrame(handler: (frame: SurfaceFrame) => void): void;
  onClose(handler: () => void): void;
}

export interface CoreServerOptions {
  /** An IP address, or `tailscale`. Default 127.0.0.1. */
  host?: string;
  /**
   * A second address on the same port, same token: the Mac's own core is reached on loopback by
   * this computer and on Tailscale by the phone. Waited for in the background (Tailscale may come
   * up later); a failure here is logged and never stops core.
   */
  alsoHost?: string;
  /** 0 picks an ephemeral port. */
  port: number;
  token: string;
  /** Called once per accepted hello; returns what `hello_ok` carries. Must not be async. */
  onSurface: (surface: Surface) => Resume;
  log?: (line: string) => void;
  version?: string;
  helloTimeoutMs?: number;
  authFailDelayMs?: number;
  now?: () => number;
  bind?: BindOptions;
}

export interface CoreServer {
  host: string;
  port: number;
  /** Where the second listener ended up: its address, or null when there is none or it failed. */
  also: Promise<string | null>;
  close(): Promise<void>;
}

const digest = (s: string) => createHash('sha256').update(s).digest();
/** SHA-256 both sides, then compare the fixed-length digests: a length difference leaks nothing. */
export const tokenMatches = (given: string, expected: string): boolean =>
  timingSafeEqual(digest(given), digest(expected));

export async function createCoreServer(opts: CoreServerOptions): Promise<CoreServer> {
  const {
    port, token, onSurface, log = () => {}, version = pkg.version, helloTimeoutMs = HELLO_TIMEOUT_MS,
    authFailDelayMs = AUTH_FAIL_DELAY_MS, now = Date.now,
  } = opts;
  if (token === '') throw new Error('NAVI_CORE_TOKEN is empty; core will not start without a token.');

  const stop = new AbortController();
  const host = await resolveBindHost(opts.host, { log, signal: stop.signal, ...opts.bind });

  const failures = new Map<string, number[]>();
  const recentFailures = (address: string): number[] => {
    const cutoff = now() - AUTH_FAIL_WINDOW_MS;
    const recent = (failures.get(address) ?? []).filter((t) => t > cutoff);
    if (recent.length > 0) failures.set(address, recent);
    else failures.delete(address);
    return recent;
  };

  const wss = new WebSocketServer({ host, port, maxPayload: MAX_FRAME_BYTES });
  await new Promise<void>((resolve, reject) => {
    wss.once('listening', resolve);
    wss.once('error', reject);
  });
  wss.on('error', (err) => log(`navi-core: socket error: ${err.message}`));
  const boundPort = (wss.address() as { port: number }).port;
  log(`navi-core: listening on ${host}:${boundPort}`);

  const onConnection = (ws: WebSocket, req: IncomingMessage): void => {
    const address = req.socket.remoteAddress ?? 'unknown';
    const refuse = (reason: string, code: number, closeReason: string, delayMs = 0) => {
      log(`navi-core: refused ${address}: ${reason}`);
      closed = true;
      if (delayMs > 0) setTimeout(() => ws.close(code, closeReason), delayMs);
      else ws.close(code, closeReason);
    };
    let closed = false;
    let accepted: ((frame: SurfaceFrame) => void) | null = null;
    let onClose: (() => void) | null = null;

    if (recentFailures(address).length >= AUTH_FAIL_LIMIT) {
      refuse('rate-limited', CLOSE_AUTH, 'Too many failed attempts. Try again in a minute.');
      return;
    }

    const helloTimer = setTimeout(
      () => refuse('no hello in time', CLOSE_BAD_FRAME, 'The first frame must be hello, within 5 seconds.'),
      helloTimeoutMs,
    );

    ws.on('close', () => {
      clearTimeout(helloTimer);
      closed = true;
      onClose?.();
    });
    ws.on('error', () => ws.terminate());

    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (closed) return;
      if (isBinary) {
        if (accepted) ws.close(CLOSE_BAD_FRAME, 'Frames are JSON text.');
        else { clearTimeout(helloTimer); refuse('bad first frame', CLOSE_BAD_FRAME, 'Frames are JSON text.'); }
        return;
      }
      const frame = parseSurfaceFrame(data.toString());

      if (accepted) {
        if (isClose(frame)) ws.close(frame.code, frame.reason.slice(0, 120));
        else if (frame.t === 'hello') ws.close(CLOSE_BAD_FRAME, 'Already said hello.');
        else accepted(frame);
        return;
      }

      clearTimeout(helloTimer);
      if (isClose(frame) || frame.t !== 'hello') {
        refuse('bad first frame', CLOSE_BAD_FRAME, 'The first frame must be hello.');
        return;
      }

      if (frame.token === '' || !tokenMatches(frame.token, token)) {
        const recent = recentFailures(address);
        recent.push(now());
        failures.set(address, recent);
        refuse(frame.token === '' ? 'missing token' : 'wrong token', CLOSE_AUTH, 'Token not accepted.', authFailDelayMs);
        return;
      }

      const bad = checkVersion(frame.v);
      if (bad) {
        refuse('bad version', bad.code, bad.reason.slice(0, 120));
        return;
      }

      const handlers = { frame: (_: SurfaceFrame) => {} };
      accepted = (f) => handlers.frame(f);
      const surface: Surface = {
        hello: frame,
        address,
        send: (f) => { if (ws.readyState === ws.OPEN) ws.send(encode(f)); },
        close: (code, reason) => ws.close(code, reason),
        onFrame: (h) => { handlers.frame = h; },
        onClose: (h) => { onClose = h; },
      };
      const resume = onSurface(surface);
      surface.send({ t: 'hello_ok', v: Math.min(frame.v, PROTOCOL_VERSION), core: version, ...resume });
    });
  };
  wss.on('connection', onConnection);

  let extra: WebSocketServer | null = null;
  const also = opts.alsoHost === undefined || opts.alsoHost.trim() === ''
    ? Promise.resolve(null)
    : resolveBindHost(opts.alsoHost, { log, signal: stop.signal, ...opts.bind }).then(async (alsoHost) => {
      if (stop.signal.aborted || alsoHost === host) return null;
      const second = new WebSocketServer({ host: alsoHost, port: boundPort, maxPayload: MAX_FRAME_BYTES });
      await new Promise<void>((resolve, reject) => {
        second.once('listening', resolve);
        second.once('error', reject);
      });
      if (stop.signal.aborted) { second.close(); return null; }
      extra = second;
      second.on('error', (err) => log(`navi-core: socket error: ${err.message}`));
      second.on('connection', onConnection);
      log(`navi-core: also listening on ${alsoHost}:${boundPort}`);
      return alsoHost;
    }).catch((err: unknown) => {
      if (!stop.signal.aborted) log(`navi-core: could not also listen on ${opts.alsoHost}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    });

  const shut = (server: WebSocketServer) =>
    new Promise<void>((resolve) => {
      for (const c of server.clients as Set<WebSocket>) c.terminate();
      server.close(() => resolve());
    });

  return {
    host,
    port: boundPort,
    also,
    close: async () => {
      stop.abort();
      await Promise.all([shut(wss), ...(extra ? [shut(extra)] : [])]);
    },
  };
}
