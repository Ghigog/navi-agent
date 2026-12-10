/**
 * The core socket's handshake (ADR 0002 §§ 3 and 4) over a real loopback socket on an ephemeral
 * port. The 500 ms delay and the hello timeout are injected short; the rate limit's minute is an
 * injected clock.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { resolveBindHost, resolvePort, tailscaleAddress } from '../src/core/bind.js';
import { createCoreServer, tokenMatches, type CoreServer, type Surface } from '../src/core/server.js';

const TOKEN = 'correct-horse-battery-staple';
const hello = (over: Record<string, unknown> = {}) => ({
  t: 'hello', v: 1, token: TOKEN, surface: { id: 'test', kind: 'desktop' },
  capabilities: [], lastSeq: 0, epoch: 'e1', ...over,
});

let server: CoreServer | undefined;
let sockets: WebSocket[] = [];
afterEach(async () => {
  for (const s of sockets) s.terminate();
  sockets = [];
  await server?.close();
  server = undefined;
});

async function start(extra: Partial<Parameters<typeof createCoreServer>[0]> = {}) {
  const lines: string[] = [];
  const surfaces: Surface[] = [];
  server = await createCoreServer({
    port: 0, token: TOKEN, log: (l) => lines.push(l), authFailDelayMs: 20, helloTimeoutMs: 100,
    onSurface: (s) => { surfaces.push(s); return { epoch: 'e1', head: 7, resume: 'replay' }; },
    ...extra,
  });
  return { lines, surfaces, server };
}

function connect(): { ws: WebSocket; messages: unknown[]; closed: Promise<{ code: number; at: number }>; opened: Promise<void> } {
  const ws = new WebSocket(`ws://127.0.0.1:${server!.port}`);
  sockets.push(ws);
  const messages: unknown[] = [];
  ws.on('message', (d) => messages.push(JSON.parse(d.toString())));
  const opened = new Promise<void>((r) => ws.once('open', () => r()));
  const closed = new Promise<{ code: number; at: number }>((r) => ws.once('close', (code) => r({ code, at: Date.now() })));
  return { ws, messages, closed, opened };
}

async function attempt(frame: unknown) {
  const c = connect();
  await c.opened;
  const sent = Date.now();
  c.ws.send(JSON.stringify(frame));
  const { code, at } = await c.closed;
  return { code, waited: at - sent };
}

describe('createCoreServer', () => {
  // 127.0.0.2 is loopback on Linux (CI) but not on a Mac.
  it.skipIf(process.platform !== 'linux')('also listens on a second address, same port and token', async () => {
    const { lines, server } = await start({ alsoHost: '127.0.0.2' });
    expect(await server.also).toBe('127.0.0.2');
    expect(lines).toContain(`navi-core: also listening on 127.0.0.2:${server.port}`);
    const ws = new WebSocket(`ws://127.0.0.2:${server.port}`);
    sockets.push(ws);
    const reply = new Promise<unknown>((r) => ws.once('message', (d) => r(JSON.parse(d.toString()))));
    await new Promise<void>((r) => ws.once('open', () => r()));
    ws.send(JSON.stringify(hello()));
    expect(await reply).toMatchObject({ t: 'hello_ok' });
  });

  it('logs a second address it cannot take and keeps the first', async () => {
    const { lines, server } = await start({ alsoHost: '192.0.2.1' });
    expect(await server.also).toBeNull();
    expect(lines.some((l) => l.startsWith('navi-core: could not also listen on 192.0.2.1'))).toBe(true);
    const c = connect();
    await c.opened;
  });

  it('listens on 127.0.0.1 by default and logs one line with the address and port', async () => {
    const { lines, server } = await start();
    expect(server.host).toBe('127.0.0.1');
    expect(lines).toEqual([`navi-core: listening on 127.0.0.1:${server.port}`]);
  });

  it('answers a correct hello with hello_ok and stays connected', async () => {
    const { surfaces } = await start({ version: '9.9.9' });
    const c = connect();
    await c.opened;
    c.ws.send(JSON.stringify(hello()));
    await new Promise((r) => setTimeout(r, 60));
    expect(c.messages).toEqual([{ t: 'hello_ok', v: 1, core: '9.9.9', epoch: 'e1', head: 7, resume: 'replay' }]);
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
    expect(surfaces[0]?.hello.surface.id).toBe('test');
  });

  it('hands frames after hello to the surface, parsed', async () => {
    const { surfaces } = await start();
    const c = connect();
    await c.opened;
    c.ws.send(JSON.stringify(hello()));
    await new Promise((r) => setTimeout(r, 40));
    const got = new Promise((r) => surfaces[0]!.onFrame(r));
    c.ws.send(JSON.stringify({ t: 'send', text: 'hi' }));
    expect(await got).toEqual({ t: 'send', text: 'hi' });
  });

  it('closes 4001 after the delay on a wrong token, logging the reason but not the token', async () => {
    const { lines } = await start();
    const { code, waited } = await attempt(hello({ token: 'not-it-at-all' }));
    expect(code).toBe(4001);
    expect(waited).toBeGreaterThanOrEqual(15);
    const refused = lines.filter((l) => l.includes('refused'));
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatch(/127\.0\.0\.1.*wrong token/);
    expect(lines.join('\n')).not.toContain('not-it-at-all');
    expect(lines.join('\n')).not.toContain(TOKEN);
  });

  it('closes 4001 on a missing token', async () => {
    const { lines } = await start();
    expect((await attempt(hello({ token: '' }))).code).toBe(4001);
    expect(lines.some((l) => l.includes('missing token'))).toBe(true);
  });

  it('closes 4000 on a send before hello, with one log line', async () => {
    const { lines } = await start();
    expect((await attempt({ t: 'send', text: 'hi' })).code).toBe(4000);
    expect(lines.filter((l) => l.includes('refused'))).toHaveLength(1);
  });

  it('closes 4000 when no hello comes in time', async () => {
    await start();
    const c = connect();
    expect((await c.closed).code).toBe(4000);
  });

  it('closes 4002 on an unsupported version, with a correct token', async () => {
    const { lines } = await start();
    expect((await attempt(hello({ v: 99 }))).code).toBe(4002);
    expect(lines.some((l) => l.includes('bad version'))).toBe(true);
  });

  it('refuses an address after 5 failures in a minute, even with the right token, until the minute is up', async () => {
    let t = 1_000_000;
    const { lines } = await start({ now: () => t });
    for (let i = 0; i < 5; i++) expect((await attempt(hello({ token: 'nope' }))).code).toBe(4001);

    const refused = await attempt(hello());
    expect(refused.code).toBe(4001);
    expect(refused.waited).toBeLessThan(15);
    expect(lines.some((l) => l.includes('rate-limited'))).toBe(true);

    t += 61_000;
    const c = connect();
    await c.opened;
    c.ws.send(JSON.stringify(hello()));
    await new Promise((r) => setTimeout(r, 60));
    expect(c.messages).toHaveLength(1);
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('will not start without a token, or on a wildcard address', async () => {
    await expect(createCoreServer({ port: 0, token: '', onSurface: () => ({ epoch: '', head: 0, resume: 'replay' }) })).rejects.toThrow(/token/);
    const lines: string[] = [];
    await expect(createCoreServer({ host: '0.0.0.0', port: 0, token: TOKEN, log: (l) => lines.push(l), onSurface: () => ({ epoch: '', head: 0, resume: 'replay' }) })).rejects.toThrow(/wildcard/);
    expect(lines).toHaveLength(1);
  });
});

describe('tokenMatches', () => {
  it('compares tokens of any length', () => {
    expect(tokenMatches('abc', 'abc')).toBe(true);
    expect(tokenMatches('abc', 'abcd')).toBe(false);
    expect(tokenMatches('', 'abc')).toBe(false);
  });
});

describe('resolveBindHost', () => {
  const iface = (name: string, address: string, family = 'IPv4') =>
    ({ [name]: [{ address, family, internal: false, netmask: '', mac: '', cidr: null }] }) as never;

  it('defaults to loopback and accepts an explicit address', async () => {
    expect(await resolveBindHost(undefined)).toBe('127.0.0.1');
    expect(await resolveBindHost('100.64.0.5')).toBe('100.64.0.5');
  });

  it.each(['0.0.0.0', '::', '[::]', '0:0:0:0:0:0:0:0'])('refuses %s with a log line', async (h) => {
    const lines: string[] = [];
    await expect(resolveBindHost(h, { log: (l) => lines.push(l) })).rejects.toThrow();
    expect(lines).toHaveLength(1);
  });

  it('takes the first IPv4 of tailscale0', () => {
    expect(tailscaleAddress({ tailscale0: [
      { address: 'fd7a::1', family: 'IPv6' }, { address: '100.1.2.3', family: 'IPv4' }, { address: '100.9.9.9', family: 'IPv4' },
    ] } as never)).toBe('100.1.2.3');
  });

  it('finds Tailscale on a Mac, where it is a utun interface, and nothing else', () => {
    expect(tailscaleAddress({
      lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
      en0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }],
      utun4: [{ address: '100.101.102.103', family: 'IPv4', internal: false }],
    } as never)).toBe('100.101.102.103');
    expect(tailscaleAddress({
      en0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }],
      utun2: [{ address: '100.200.1.1', family: 'IPv4', internal: false }],
    } as never)).toBeNull();
  });

  it('waits for tailscale0 to come up and never falls back', async () => {
    let calls = 0;
    const lines: string[] = [];
    const host = await resolveBindHost('tailscale', {
      interfaces: () => (++calls < 3 ? ({} as never) : iface('tailscale0', '100.1.2.3')),
      retryMs: 5, log: (l) => lines.push(l),
    });
    expect(host).toBe('100.1.2.3');
    expect(calls).toBe(3);
    expect(lines).toHaveLength(1);
  });

  it('stops waiting when aborted', async () => {
    const ctl = new AbortController();
    const p = resolveBindHost('tailscale', { interfaces: () => ({}) as never, retryMs: 1000, signal: ctl.signal });
    ctl.abort();
    await expect(p).rejects.toThrow(/Stopped/);
  });
});

describe('resolvePort', () => {
  it('defaults to 7420 and rejects nonsense', () => {
    expect(resolvePort(undefined)).toBe(7420);
    expect(resolvePort('8000')).toBe(8000);
    expect(() => resolvePort('abc')).toThrow();
  });
});
