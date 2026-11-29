/** The desktop's core link against a fake core on a loopback port; backoff runs on fake timers. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer, type WebSocket as ServerSocket } from 'ws';
import { backoffDelay, createCoreLink, probe, type CoreLink, type LinkState, type ResumePoint } from '../src/main/core-link.js';

const TOKEN = 'tok';
let wss: WebSocketServer;
let peers: ServerSocket[];
let received: Record<string, unknown>[];
let link: CoreLink | undefined;

const url = () => `ws://127.0.0.1:${(wss.address() as { port: number }).port}`;
const until = async (cond: () => boolean) => { for (let i = 0; i < 400 && !cond(); i++) await new Promise((r) => setImmediate(r)); expect(cond()).toBe(true); };
const okFrame = (epoch = 'e1', resume = 'replay') => JSON.stringify({ t: 'hello_ok', v: 1, core: 'c', epoch, head: 0, resume });
const ACTIVITY = { app: { name: 'Mail', bundleId: 'com.apple.mail' }, at: 5 };
const eventFrame = (seq: number) => JSON.stringify({ t: 'event', seq, at: 0, turn: 1, event: { type: 'user', text: `m${seq}`, from: 'x' } });

beforeEach(async () => {
  peers = []; received = [];
  wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  wss.on('connection', (s) => {
    peers.push(s);
    s.on('message', (d) => received.push(JSON.parse(String(d))));
  });
  await new Promise((r) => wss.once('listening', r));
});
afterEach(async () => {
  link?.close(); link = undefined;
  vi.useRealTimers();
  for (const c of wss.clients) c.terminate();
  await new Promise((r) => wss.close(r));
});

function make(store: { point: ResumePoint | null }, extra: Record<string, unknown> = {}) {
  const events: number[] = [];
  const states: [LinkState, string | undefined][] = [];
  const calls: string[] = [];
  link = createCoreLink({
    url: url(), token: TOKEN, capabilities: ['capture'],
    onEvent: (f) => events.push(f.seq), onCall: (c) => calls.push(c.callId),
    onState: (s, r) => states.push([s, r]),
    store: { load: () => store.point, save: (p) => { store.point = p; } },
    random: () => 0,
    ...extra,
  });
  return { events, states, calls };
}

describe('core link', () => {
  it('resolves a query with core\'s reply, rejects a failed one, and rejects when not live', async () => {
    make({ point: null });
    await expect(link!.query('memory:get')).rejects.toThrow('not connected');
    await until(() => peers.length === 1);
    peers[0]!.send(okFrame());
    await until(() => received.length >= 1);
    await new Promise((r) => setTimeout(r, 20));

    const ok = link!.query('memory:recall', 'x');
    await until(() => received.some((f) => f.t === 'query'));
    const q = received.find((f) => f.t === 'query')!;
    expect(q).toMatchObject({ name: 'memory:recall', args: 'x' });
    peers[0]!.send(JSON.stringify({ t: 'reply', id: q.id, ok: true, data: ['a'] }));
    await expect(ok).resolves.toEqual(['a']);

    const bad = link!.query('nope');
    await until(() => received.filter((f) => f.t === 'query').length === 2);
    peers[0]!.send(JSON.stringify({ t: 'reply', id: received.filter((f) => f.t === 'query')[1]!.id, ok: false, reason: 'unknown' }));
    await expect(bad).rejects.toThrow('unknown');
  });

  it('opens with hello carrying token and lastSeq, then acks events in order', async () => {
    const store = { point: { lastSeq: 5, epoch: 'e1' } as ResumePoint | null };
    const { events, states } = make(store);
    await until(() => received.length === 1);
    expect(received[0]).toMatchObject({ t: 'hello', token: TOKEN, lastSeq: 5, epoch: 'e1', capabilities: ['capture'], surface: { kind: 'desktop' } });
    peers[0]!.send(okFrame()); peers[0]!.send(eventFrame(6)); peers[0]!.send(eventFrame(7)); peers[0]!.send(eventFrame(7));
    await until(() => received.filter((f) => f.t === 'ack').length === 2);
    expect(events).toEqual([6, 7]);
    expect(received.filter((f) => f.t === 'ack')).toEqual([{ t: 'ack', seq: 6 }, { t: 'ack', seq: 7 }]);
    expect(states.map((s) => s[0])).toEqual(['connecting', 'live']);
    expect(store.point).toEqual({ lastSeq: 7, epoch: 'e1' });
  });

  it('hands calls out and sends commands and results once live', async () => {
    const { calls } = make({ point: null });
    await until(() => peers.length === 1);
    link?.send('dropped, not live yet');
    peers[0]!.send(okFrame());
    peers[0]!.send(JSON.stringify({ t: 'call', callId: 'c1', tool: 'capture', args: {}, needs: 'capture', deadlineMs: 1000 }));
    await until(() => calls.length === 1);
    link?.send('hi', { x: 1 }); link?.cancel(true); link?.answer(2, true); link?.feedback(3, false); link?.remarkAction('mute', 'r1'); link?.activity(ACTIVITY); link?.clearLogs();
    link?.result('c1', { ok: false, reason: 'no' }); link?.caps(['a']);
    await until(() => received.length === 10);
    expect(received.slice(1)).toEqual([
      { t: 'send', text: 'hi', context: { x: 1 } }, { t: 'cancel', halt: true }, { t: 'answer', id: 2, yes: true },
      { t: 'feedback', turn: 3, up: false }, { t: 'remark_action', action: 'mute', id: 'r1' }, { t: 'activity', event: ACTIVITY }, { t: 'clear_logs' },
      { t: 'result', callId: 'c1', ok: false, reason: 'no' }, { t: 'caps', capabilities: ['a'] },
    ]);
  });

  it('hands a remark frame to onRemark once live, with its choices', async () => {
    const remarks: string[] = [];
    make({ point: null }, { onRemark: (f: { id: string; choices: unknown[] }) => remarks.push(`${f.id}:${f.choices.length}`) });
    await until(() => peers.length === 1);
    const remark = JSON.stringify({ t: 'remark', id: 'r1', text: 'Hi', choices: [{ id: 'ack', label: 'Thanks' }] });
    peers[0]!.send(remark); // not live yet: dropped
    peers[0]!.send(okFrame()); peers[0]!.send(remark);
    await until(() => remarks.length === 1);
    expect(remarks).toEqual(['r1:1']);
  });

  it('forgets lastSeq when the epoch changes', async () => {
    const store = { point: { lastSeq: 41, epoch: 'old' } as ResumePoint | null };
    const { events } = make(store);
    await until(() => peers.length === 1);
    peers[0]!.send(okFrame('new', 'snapshot')); peers[0]!.send(eventFrame(1));
    await until(() => events.length === 1);
    expect(store.point).toEqual({ lastSeq: 1, epoch: 'new' });
  });

  it('reconnects with growing, capped delays and resumes from lastSeq', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const delays: number[] = [];
    const store = { point: null as ResumePoint | null };
    const { states } = make(store, {
      setTimeout: (fn: () => void, ms: number) => { delays.push(ms); return setTimeout(fn, ms); },
    });
    await until(() => peers.length === 1);
    peers[0]!.send(okFrame()); peers[0]!.send(eventFrame(41));
    await until(() => store.point?.lastSeq === 41);
    for (let n = 2; n <= 3; n++) {
      await until(() => received.filter((f) => f.t === 'hello').length === n - 1);
      peers[n - 2]!.terminate();
      await until(() => states.at(-1)?.[0] === 'reconnecting' && delays.length === n - 1);
      await vi.advanceTimersByTimeAsync(delays.at(-1) ?? 0);
      await until(() => peers.length === n);
    }
    await until(() => received.filter((f) => f.t === 'hello').length === 3);
    expect(states.at(-1)![0]).toBe('reconnecting');
    expect(delays.slice(0, 2)).toEqual([1000, 2000]);
    expect(received.filter((f) => f.t === 'hello').map((f) => f.lastSeq)).toEqual([0, 41, 41]);
  });

  it('caps the backoff at 30 s', () => {
    expect([0, 1, 4, 5, 6, 20].map((n) => backoffDelay(n, () => 0))).toEqual([1000, 2000, 16000, 30000, 30000, 30000]);
    expect(backoffDelay(20, () => 1)).toBeLessThan(30000);
  });

  it('reports a refused token with its reason and waits the long delay', async () => {
    const delays: number[] = [];
    const { states } = make({ point: null }, { setTimeout: (_fn: () => void, ms: number) => { delays.push(ms); return 0; } });
    await until(() => peers.length === 1);
    peers[0]!.close(4001, 'bad token');
    await until(() => states.length === 2);
    expect(states[1]).toEqual(['reconnecting', 'bad token']);
    expect(delays).toEqual([30000]);
  });
});

describe('probe', () => {
  it('is true when core answers hello_ok', async () => {
    wss.on('connection', (s) => s.on('message', () => s.send(okFrame())));
    expect(await probe(url(), TOKEN, 1000)).toBe(true);
  });
  it('is false when core refuses', async () => {
    wss.on('connection', (s) => s.on('message', () => s.close(4001, 'no')));
    expect(await probe(url(), TOKEN, 1000)).toBe(false);
  });
  it('is false within the timeout when nothing listens', async () => {
    const dead = url();
    for (const c of wss.clients) c.terminate();
    await new Promise((r) => wss.close(r));
    const t0 = Date.now();
    expect(await probe(dead, TOKEN, 1000)).toBe(false);
    expect(Date.now() - t0).toBeLessThanOrEqual(1100);
    wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise((r) => wss.once('listening', r));
  });
  it('is false on timeout when core never answers', async () => {
    expect(await probe(url(), TOKEN, 100)).toBe(false);
  });
});
