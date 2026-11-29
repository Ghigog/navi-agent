/**
 * Where navi-core listens (ADR 0002 § 4, narrowed by the owner): 127.0.0.1 unless NAVI_CORE_HOST
 * says otherwise. The setting is an address, or `tailscale` for the first IPv4 of tailscale0.
 * A wildcard address is refused, and a Tailscale interface that is down is waited for, never
 * replaced by a wider bind.
 *
 * Plain Node: no Electron.
 */

import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 7420;
export const TAILSCALE_INTERFACE = 'tailscale0';
export const TAILSCALE_RETRY_MS = 5000;

type Interfaces = ReturnType<typeof networkInterfaces>;

/** Every spelling of "all interfaces" that net.listen would accept as a wildcard. */
function isWildcard(address: string): boolean {
  return /^0+(\.0+){3}$/.test(address) || (address.includes(':') && /^[0:]+$/.test(address));
}

/** The first IPv4 of tailscale0, or null while the interface is down or has none. */
export function tailscaleAddress(interfaces: Interfaces = networkInterfaces()): string | null {
  const found = interfaces[TAILSCALE_INTERFACE]?.find((i) => i.family === 'IPv4');
  return found ? found.address : null;
}

export interface BindOptions {
  interfaces?: () => Interfaces;
  retryMs?: number;
  log?: (line: string) => void;
  /** Stops the wait for tailscale0. */
  signal?: AbortSignal;
}

/**
 * The address to bind. Rejects, after one log line, when the setting is a wildcard or not an
 * address; for `tailscale` it resolves once the interface has an IPv4, retrying every `retryMs`.
 */
export async function resolveBindHost(setting: string | undefined, opts: BindOptions = {}): Promise<string> {
  const { interfaces = networkInterfaces, retryMs = TAILSCALE_RETRY_MS, log = () => {}, signal } = opts;
  const host = (setting ?? '').trim().replace(/^\[(.*)\]$/, '$1') || DEFAULT_HOST;

  if (host === 'tailscale') {
    let warned = false;
    for (;;) {
      const address = tailscaleAddress(interfaces());
      if (address) return address;
      if (!warned) log(`navi-core: ${TAILSCALE_INTERFACE} has no IPv4 yet; retrying every ${retryMs / 1000} s`);
      warned = true;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(done, retryMs);
        function done() {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }
        function onAbort() {
          clearTimeout(timer);
          reject(new Error('Stopped while waiting for the Tailscale interface.'));
        }
        if (signal?.aborted) return onAbort();
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  }

  if (isWildcard(host)) {
    log(`navi-core: refusing to bind ${host}; set NAVI_CORE_HOST to one address or to tailscale`);
    throw new Error(`Refusing to bind the wildcard address ${host}.`);
  }
  if (isIP(host) === 0) {
    log('navi-core: refusing NAVI_CORE_HOST: it must be an IP address or tailscale');
    throw new Error('NAVI_CORE_HOST must be an IP address or tailscale.');
  }
  return host;
}

/** NAVI_CORE_PORT, default 7420; 0 (an ephemeral port) is allowed for tests. */
export function resolvePort(setting: string | undefined): number {
  if (setting === undefined || setting.trim() === '') return DEFAULT_PORT;
  const port = Number(setting);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`NAVI_CORE_PORT must be 0 to 65535, got "${setting}".`);
  return port;
}
