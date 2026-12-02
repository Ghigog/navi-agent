/**
 * A redeploy resets her; closing and reopening the same build keeps everything (emotions.md § 10).
 *
 * The stamp of the build that last ran against a data directory is kept in `build-stamp.json`
 * there, in a file of its own rather than inside the emotion state. At start-up, before anything
 * loads emotion or memory, it is compared with the running build's stamp. If they differ, or the
 * file is missing or unreadable, her emotions go back to a new Navi and her memories are emptied,
 * through the same resets Settings uses (`emotion:reset`, `memory:reset`), and the new stamp is
 * written. Settings, connectors, notes, reminders and goals are not hers to forget and are left.
 *
 * A run from source carries `DEV_STAMP` and is skipped entirely: it neither wipes nor writes the
 * stamp, so restarting a dev run never resets her, and the deployed build's stamp stays as it was.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEV_STAMP } from './build-stamp.js';

export const STAMP_FILE = 'build-stamp.json';

export interface RedeployDeps {
  /** The data directory. */
  dir: string;
  /** The running build's stamp. */
  stamp: string;
  /** What `emotion:reset` calls: whatever a new Navi is. */
  emotion: { reset(): unknown };
  /** What `memory:reset` calls: facts, episodes and preferences, then the kept sessions. */
  memory: { reset(): unknown };
  sessions: { reset(): unknown };
  log?: (line: string) => void;
}

export type RedeployResult = 'dev' | 'same' | 'reset';

/** The stamp last written to this data directory, or null when there is none to read. */
export function readStamp(dir: string): string | null {
  try {
    const stored = JSON.parse(readFileSync(join(dir, STAMP_FILE), 'utf8')) as { stamp?: unknown };
    return typeof stored.stamp === 'string' && stored.stamp !== '' ? stored.stamp : null;
  } catch {
    return null;
  }
}

export function resetOnRedeploy({ dir, stamp, emotion, memory, sessions, log = () => {} }: RedeployDeps): RedeployResult {
  if (stamp === DEV_STAMP) return 'dev';
  const last = readStamp(dir);
  if (last === stamp) return 'same';

  log(`navi-core: new build ${stamp} (last ran ${last ?? 'none recorded'}); resetting emotions and memories`);
  emotion.reset();
  sessions.reset();
  memory.reset();
  // Written last: if a reset throws, the next start tries again rather than keeping half of her.
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, STAMP_FILE), JSON.stringify({ stamp }, null, 2), 'utf8');
  return 'reset';
}
