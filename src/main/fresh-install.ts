/**
 * Uninstalling her makes her forget everything.
 *
 * On a Mac, uninstalling is dragging Navi.app to the Bin. Nothing of hers runs then, and her data
 * directory (`~/Library/Application Support/Navi`) stays behind, so a reinstall used to find her
 * settings, memories and `onboarded: true` and skip first run. Instead, the copy of the app she
 * last ran from is recorded in `install.json` there, by its inode and birth time. A new copy
 * (dragged from the .dmg again, whether after an uninstall or over the old one) has a new inode,
 * so she starts as a new Navi: everything in the data directory is removed before anything loads
 * it, and the new copy is recorded. Reopening the same copy finds the same identity and keeps all.
 *
 * Only a packaged Mac build checks. A run from source, or a copy macOS runs from a randomised
 * translocation path (one never moved out of the Downloads folder or the .dmg), is skipped
 * entirely: neither wiped nor recorded.
 */

import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const INSTALL_FILE = 'install.json';

export interface InstallIdentity {
  ino: number;
  born: number;
}

/** The .app bundle an executable at `Navi.app/Contents/MacOS/Navi` belongs to. */
export function bundleOf(execPath: string): string {
  return resolve(execPath, '..', '..', '..');
}

export function identityOf(bundle: string): InstallIdentity {
  const s = statSync(bundle);
  return { ino: s.ino, born: Math.round(s.birthtimeMs) };
}

function readIdentity(dir: string): InstallIdentity | null {
  try {
    const v = JSON.parse(readFileSync(join(dir, INSTALL_FILE), 'utf8')) as Partial<InstallIdentity>;
    return typeof v.ino === 'number' && typeof v.born === 'number' ? { ino: v.ino, born: v.born } : null;
  } catch {
    return null;
  }
}

/** Chromium's own lock on the directory, held by this very process: not hers, and not ours to take. */
const KEEP = /^Singleton/;

export type FreshInstallResult = 'skipped' | 'same' | 'fresh';

export function forgetOnFreshInstall({ dir, bundle, log = () => {} }: {
  /** The data directory (Electron's `userData`). */
  dir: string;
  /** The .app bundle running now, or null when not a packaged Mac build. */
  bundle: string | null;
  log?: (line: string) => void;
}): FreshInstallResult {
  if (bundle === null || bundle.includes('/AppTranslocation/')) return 'skipped';
  let now: InstallIdentity;
  try {
    now = identityOf(bundle);
  } catch {
    return 'skipped';
  }
  const last = readIdentity(dir);
  if (last && last.ino === now.ino && last.born === now.born) return 'same';

  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    // No data directory yet: a first install with nothing to forget.
  }
  if (entries.some((name) => !KEEP.test(name))) log(`navi: new copy of the app at ${bundle}; forgetting everything`);
  for (const name of entries) {
    if (!KEEP.test(name)) rmSync(join(dir, name), { recursive: true, force: true });
  }
  // Written last: if removing fails partway, the next start tries again.
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, INSTALL_FILE), JSON.stringify(now, null, 2), 'utf8');
  return 'fresh';
}
