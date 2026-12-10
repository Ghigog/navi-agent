/** How Settings › Navi › More devices names each thing connected to her. */

import type { ConnectedDevice } from './protocol.js';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function deviceLine(d: ConnectedDevice, now = Date.now()): string {
  const here = LOOPBACK.has(d.address);
  const what = d.kind === 'android' ? 'Android phone'
    : d.kind === 'telegram' ? 'Telegram'
      : here ? 'This computer' : 'Another computer';
  const from = here ? '' : ` · ${d.address.replace(/^::ffff:/, '')}`;
  const minutes = Math.max(0, Math.round((now - d.since) / 60_000));
  const since = minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${what}${from} · connected ${since}`;
}
