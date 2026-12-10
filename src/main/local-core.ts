/**
 * Pick the core this app talks to (EPIC-4-T3). No Electron: plain Node, everything injected.
 *
 * If the configured core answers, use it. If not, run a local one on loopback. That deliberately
 * overrides ADR 0002 §8's no-failover rule at the owner's request; the local core keeps its own
 * mood and memory, nothing is synced back.
 */

import { randomBytes } from 'node:crypto';
import { redact } from '../shared/redact.js';

export interface CoreAddress {
  url: string;
  token: string;
}

export interface ResolvedCore extends CoreAddress {
  mode: 'remote' | 'local';
  /** Remote: does nothing. Local: SIGTERM, resolves once the process has exited. */
  stop(): Promise<void>;
}

/** The slice of a ChildProcess this module uses. */
export interface CoreProcess {
  stderr: { on(event: 'data', cb: (chunk: Buffer | string) => void): unknown } | null;
  on(event: 'exit', cb: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  kill(signal: NodeJS.Signals): boolean;
}

export type SpawnCore = (
  command: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv; stdio: ['ignore', 'ignore', 'pipe'] },
) => CoreProcess;

export interface ResolveCoreOptions {
  configured: CoreAddress;
  probe: (address: CoreAddress) => Promise<boolean>;
  spawn: SpawnCore;
  /** dist/core/main.js */
  entry: string;
  /** Passed as NAVI_DATA_DIR; omit to leave core's own default from src/core/paths.ts. */
  dataDir?: string;
  /** Passed as NAVI_LOG_DIR, so core's log sits beside this app's. */
  logDir?: string;
  port: number;
  execPath?: string;
  /** How long to wait for the local core to answer. */
  startupTimeoutMs?: number;
  pollMs?: number;
  /** How long to keep retrying while the port is still held by a core that is shutting down. */
  portWaitMs?: number;
  portRetryMs?: number;
  /** Added to the spawned env, under the NAVI_CORE_* settings. */
  env?: NodeJS.ProcessEnv;
  /**
   * Your phone may reach this core: it also listens on Tailscale (NAVI_CORE_ALSO_HOST), and uses
   * this saved token instead of one made up per launch, so the phone's copy keeps working.
   */
  phone?: { token: string };
}

const STDERR_TAIL = 2000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function resolveCore(opts: ResolveCoreOptions): Promise<ResolvedCore> {
  const { configured, probe, spawn, entry, port } = opts;
  if (await probe(configured)) {
    return { mode: 'remote', ...configured, stop: async () => {} };
  }

  const token = opts.phone?.token || randomBytes(32).toString('hex');
  const url = `ws://127.0.0.1:${port}`;
  const env: NodeJS.ProcessEnv = {
    ...(opts.env ?? process.env),
    ELECTRON_RUN_AS_NODE: '1',
    NAVI_CORE_HOST: '127.0.0.1',
    NAVI_CORE_PORT: String(port),
    NAVI_CORE_TOKEN: token,
    // So she stops when this app dies without stopping her (core/main.ts).
    NAVI_CORE_PARENT: String(process.pid),
  };
  if (opts.phone) env.NAVI_CORE_ALSO_HOST = 'tailscale';
  else delete env.NAVI_CORE_ALSO_HOST;
  if (opts.dataDir) env.NAVI_DATA_DIR = opts.dataDir;
  if (opts.logDir) env.NAVI_LOG_DIR = opts.logDir;

  // A core from the run before can still hold the port: stopped with Ctrl-C, it spends up to ten
  // seconds saving the session before it lets go. Started straight after, the new one cannot
  // bind, exits, and she sat "asleep" with nothing wrong. So that one failure is waited out.
  const portFreeBy = Date.now() + (opts.portWaitMs ?? 15_000);
  const pollMs = opts.pollMs ?? 100;
  const address = { url, token };

  while (true) {
    const child = spawn(opts.execPath ?? process.execPath, [entry], { env, stdio: ['ignore', 'ignore', 'pipe'] });

    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL);
    });
    let exited = false;
    let exitText = '';
    const exit = new Promise<void>((resolve) => {
      child.on('exit', (code, signal) => {
        exited = true;
        exitText = signal ? `signal ${signal}` : `code ${code}`;
        resolve();
      });
    });
    const stop = async () => {
      if (exited) return;
      child.kill('SIGTERM');
      await exit;
    };

    const deadline = Date.now() + (opts.startupTimeoutMs ?? 10_000);
    let portTaken = false;
    while (!portTaken) {
      if (exited) {
        if (/EADDRINUSE/.test(stderr) && Date.now() < portFreeBy) {
          portTaken = true;
          break;
        }
        throw new Error(`local core exited (${exitText}): ${describeStderr(stderr, token)}`);
      }
      if (await probe(address)) return { mode: 'local', ...address, stop };
      if (Date.now() >= deadline) {
        await stop();
        throw new Error(`local core did not answer on ${url}: ${describeStderr(stderr, token)}`);
      }
      await sleep(pollMs);
    }
    await sleep(opts.portRetryMs ?? 500);
  }
}

function describeStderr(stderr: string, token: string): string {
  // redact() matches whole values, so mask word by word.
  const masked = stderr
    .split(token)
    .join('<token>')
    .split(/(\s+)/)
    .map((w) => redact(w) as string)
    .join('');
  return masked.trim() || '(no stderr)';
}
