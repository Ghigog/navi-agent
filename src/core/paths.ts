/**
 * Where navi-core keeps its files (ADR 0002 § 2). No Electron: this is plain Node.
 */

import { homedir } from 'node:os';
import { join } from 'node:path';

export interface PathEnv {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
}

/** NAVI_DATA_DIR when set, else the per-platform navi-core default. */
export function dataDir({ env = process.env, platform = process.platform, home = homedir() }: PathEnv = {}): string {
  const explicit = env.NAVI_DATA_DIR;
  if (explicit) return explicit;
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'navi-core');
  const xdg = env.XDG_DATA_HOME;
  return join(xdg || join(home, '.local', 'share'), 'navi-core');
}

/**
 * Where her log files go. NAVI_LOG_DIR when set (the desktop sets it for the core it starts);
 * else beside an explicit NAVI_DATA_DIR, so a test or a server keeps its log with its data; else
 * ~/Library/Logs/Navi on a Mac, where Console.app finds it, and `<data dir>/logs` elsewhere.
 */
export function logDir({ env = process.env, platform = process.platform, home = homedir() }: PathEnv = {}): string {
  if (env.NAVI_LOG_DIR) return env.NAVI_LOG_DIR;
  if (!env.NAVI_DATA_DIR && platform === 'darwin') return join(home, 'Library', 'Logs', 'Navi');
  return join(dataDir({ env, platform, home }), 'logs');
}

/** Her conversation, tool calls and core's errors. */
export const CORE_LOG = 'navi.log';
/** What the desktop app prints. */
export const DESKTOP_LOG = 'desktop.log';
/** Fatigue's raw values alone: each request's cost, each minute's strain, each day's totals. */
export const USAGE_LOG = 'usage.log';
