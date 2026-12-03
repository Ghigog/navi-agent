/**
 * Uninstalling her makes her forget everything: a new copy of the app finds an empty data
 * directory, and reopening the same copy keeps it all.
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bundleOf, forgetOnFreshInstall, INSTALL_FILE } from '../src/main/fresh-install.js';

let root: string;
let dir: string;
let app: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'navi-install-'));
  dir = join(root, 'Application Support', 'Navi');
  app = join(root, 'Applications', 'Navi.app');
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function livedIn(): void {
  mkdirSync(join(dir, 'core', 'sessions'), { recursive: true });
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ onboarded: true, apiKey: 'k' }));
  writeFileSync(join(dir, 'core', 'memory.json'), '{}');
  writeFileSync(join(dir, 'SingletonLock'), '');
}

/** Uninstall (to the Bin) and reinstall (from the .dmg): the same bytes, a new copy on disk. */
function reinstall(): void {
  const copy = join(root, 'dmg', 'Navi.app');
  cpSync(app, copy, { recursive: true });
  rmSync(app, { recursive: true, force: true });
  cpSync(copy, app, { recursive: true });
}

describe('forgetOnFreshInstall', () => {
  it('finds the bundle from the executable inside it', () => {
    expect(bundleOf(join(app, 'Contents', 'MacOS', 'Navi'))).toBe(app);
  });

  it('records the first copy without needing a data directory', () => {
    expect(forgetOnFreshInstall({ dir, bundle: app })).toBe('fresh');
    expect(readdirSync(dir)).toEqual([INSTALL_FILE]);
  });

  it('keeps everything when the same copy is reopened', () => {
    forgetOnFreshInstall({ dir, bundle: app });
    livedIn();
    expect(forgetOnFreshInstall({ dir, bundle: app })).toBe('same');
    expect(existsSync(join(dir, 'settings.json'))).toBe(true);
    expect(existsSync(join(dir, 'core', 'memory.json'))).toBe(true);
  });

  it('forgets everything after an uninstall and reinstall', () => {
    forgetOnFreshInstall({ dir, bundle: app });
    livedIn();
    reinstall();
    expect(forgetOnFreshInstall({ dir, bundle: app })).toBe('fresh');
    expect(readdirSync(dir).sort()).toEqual(['SingletonLock', INSTALL_FILE]);
    expect(forgetOnFreshInstall({ dir, bundle: app })).toBe('same');
  });

  it('forgets a data directory left by a build from before install.json', () => {
    livedIn();
    expect(forgetOnFreshInstall({ dir, bundle: app })).toBe('fresh');
    expect(existsSync(join(dir, 'settings.json'))).toBe(false);
  });

  it('leaves source runs and translocated copies alone', () => {
    livedIn();
    expect(forgetOnFreshInstall({ dir, bundle: null })).toBe('skipped');
    expect(forgetOnFreshInstall({ dir, bundle: '/private/var/folders/x/AppTranslocation/y/d/Navi.app' })).toBe('skipped');
    expect(existsSync(join(dir, 'settings.json'))).toBe(true);
    expect(existsSync(join(dir, INSTALL_FILE))).toBe(false);
  });
});
