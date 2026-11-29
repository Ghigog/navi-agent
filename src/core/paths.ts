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
