/** resolveCore with a fake probe and a fake spawn (EPIC-4-T3). */

import { describe, expect, it, vi } from 'vitest';
import { resolveCore, type CoreProcess, type SpawnCore } from '../src/main/local-core.js';

const configured = { url: 'ws://nuc:7777', token: 'nuc-token' };

function fakeChild() {
  let onExit: (code: number | null, signal: NodeJS.Signals | null) => void = () => {};
  let onErr: (c: string) => void = () => {};
  const child: CoreProcess = {
    stderr: { on: (_e, cb) => void (onErr = cb as (c: string) => void) },
    on: (_e, cb) => void (onExit = cb),
    kill: vi.fn((sig: NodeJS.Signals) => {
      queueMicrotask(() => onExit(null, sig));
      return true;
    }),
  };
  return { child, exit: (code: number) => onExit(code, null), err: (s: string) => onErr(s) };
}

const base = { entry: '/app/dist/core/main.js', port: 4555, pollMs: 1, execPath: '/electron' };

describe('resolveCore', () => {
  it('uses a reachable configured core without spawning', async () => {
    const spawn = vi.fn();
    const core = await resolveCore({ ...base, configured, probe: async () => true, spawn });
    expect(spawn).not.toHaveBeenCalled();
    expect(core).toMatchObject({ mode: 'remote', ...configured });
  });

  it('spawns a loopback core with a fresh token and waits for its probe', async () => {
    const { child } = fakeChild();
    const spawn = vi.fn<SpawnCore>(() => child);
    let local = 0;
    const probe = vi.fn(async (a: { url: string }) => (a.url === configured.url ? false : ++local >= 3));
    const core = await resolveCore({ ...base, configured, probe, spawn, dataDir: '/data' });

    expect(core.mode).toBe('local');
    expect(core.url).toBe('ws://127.0.0.1:4555');
    expect(local).toBe(3);
    const [cmd, args, o] = spawn.mock.calls[0]!;
    expect(cmd).toBe('/electron');
    expect(args).toEqual(['/app/dist/core/main.js']);
    expect(o.env).toMatchObject({
      ELECTRON_RUN_AS_NODE: '1',
      NAVI_CORE_HOST: '127.0.0.1',
      NAVI_CORE_PORT: '4555',
      NAVI_DATA_DIR: '/data',
      NAVI_CORE_TOKEN: core.token,
    });
    expect(core.token).toMatch(/^[0-9a-f]{64}$/);
    expect(core.token).not.toBe(configured.token);
  });

  it('with the phone allowed, keeps the saved token and also listens on Tailscale', async () => {
    const { child } = fakeChild();
    const spawn = vi.fn<SpawnCore>(() => child);
    const core = await resolveCore({
      ...base, configured, spawn, probe: async (a) => a.url !== configured.url, phone: { token: 'phone-token' },
    });
    expect(core.token).toBe('phone-token');
    expect(spawn.mock.calls[0]![2].env).toMatchObject({
      NAVI_CORE_HOST: '127.0.0.1', NAVI_CORE_ALSO_HOST: 'tailscale', NAVI_CORE_TOKEN: 'phone-token',
    });
  });

  it('without the phone, never also listens, whatever the environment says', async () => {
    const { child } = fakeChild();
    const spawn = vi.fn<SpawnCore>(() => child);
    await resolveCore({
      ...base, configured, spawn, probe: async (a) => a.url !== configured.url, env: { NAVI_CORE_ALSO_HOST: '10.0.0.1' },
    });
    expect(spawn.mock.calls[0]![2].env.NAVI_CORE_ALSO_HOST).toBeUndefined();
  });

  it('stops only the spawned process', async () => {
    const { child } = fakeChild();
    const local = await resolveCore({
      ...base, configured, spawn: () => child, probe: async (a) => a.url !== configured.url,
    });
    const remote = await resolveCore({ ...base, configured, spawn: vi.fn(), probe: async () => true });

    await remote.stop();
    expect(child.kill).not.toHaveBeenCalled();
    await local.stop();
    expect(child.kill).toHaveBeenCalledWith('SIGTERM');
  });

  it('rejects with a redacted stderr tail when core exits early', async () => {
    const f = fakeChild();
    const spawn: SpawnCore = () => {
      queueMicrotask(() => {
        f.err('boom sk-abc123');
        f.exit(1);
      });
      return f.child;
    };
    await expect(resolveCore({ ...base, configured, spawn, probe: async () => false })).rejects.toThrow(
      /exited \(code 1\).*<redacted/,
    );
  });

  it('gives up and terminates core that never answers', async () => {
    const { child } = fakeChild();
    await expect(
      resolveCore({ ...base, configured, spawn: () => child, probe: async () => false, startupTimeoutMs: 20 }),
    ).rejects.toThrow(/did not answer/);
    expect(child.kill).toHaveBeenCalledWith('SIGTERM');
  });

  it('waits out a port still held by the core before it, and starts again', async () => {
    const children = [fakeChild(), fakeChild()];
    let spawned = 0;
    let up = false;
    const spawn: SpawnCore = () => {
      const c = children[spawned++]!;
      if (spawned === 1) queueMicrotask(() => { c.err('Error: listen EADDRINUSE: address already in use 127.0.0.1:4555'); c.exit(1); });
      else up = true;
      return c.child;
    };
    const probe = async (a: { url: string }) => a.url !== configured.url && up;
    const core = await resolveCore({ ...base, configured, probe, spawn, portRetryMs: 1 });
    expect(core.mode).toBe('local');
    expect(spawned).toBe(2);
  });

  it('does not retry a core that died for any other reason', async () => {
    const c = fakeChild();
    const spawn: SpawnCore = () => {
      queueMicrotask(() => { c.err('SyntaxError: nope'); c.exit(1); });
      return c.child;
    };
    await expect(resolveCore({ ...base, configured, probe: async () => false, spawn, portRetryMs: 1 })).rejects.toThrow(/local core exited/);
  });
});
