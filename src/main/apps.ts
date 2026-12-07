/**
 * The Mac half of opening and quitting apps (`agent/apps.ts`). Electron-free: it takes a `Runner`
 * and a directory lister, so a test drives it with fakes.
 *
 * Opening is `open -a` on the app found by name among the installed ones, falling back to
 * LaunchServices' own lookup for one installed somewhere else. `open -a` on an app that is already
 * running only brings it to the front, so she is told when that is all that happened. A terminal is
 * opened on their home folder instead, which makes a new window every time: "open a terminal"
 * means a fresh shell, not the window that is already busy. Quitting asks AppKit
 * (`NSRunningApplication.terminate`, through osascript's JavaScript bridge) for the app's own
 * quit, the same as ⌘Q: nothing is killed, and an app with unsaved work asks first. No Apple
 * Event goes to the app, so there is no Automation prompt per app.
 */

import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AppOutcome, AppPort } from '../agent/apps.js';
import { pickApp } from '../shared/apps.js';
import type { Runner } from './voice.js';

/** Where apps live. One level deep, plus Utilities, which is where macOS keeps half of its own. */
export const APP_DIRS: readonly string[] = [
  '/Applications',
  '/Applications/Utilities',
  '/System/Applications',
  '/System/Applications/Utilities',
  join(homedir(), 'Applications'),
];

/** The regular (Dock) apps running now, as JSON. Menu bar helpers and agents are left out. */
export const LIST_RUNNING = `function run() {
  ObjC.import('AppKit');
  const apps = $.NSWorkspace.sharedWorkspace.runningApplications;
  const out = [];
  for (let i = 0; i < apps.count; i++) {
    const a = apps.objectAtIndex(i);
    if (a.activationPolicy !== 0) continue;
    out.push({ name: ObjC.unwrap(a.localizedName), pid: a.processIdentifier });
  }
  return JSON.stringify(out);
}`;

/** The app's own quit, by pid. Answers ok, gone or refused. */
export const TERMINATE = `function run(argv) {
  ObjC.import('AppKit');
  const a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(argv[0]));
  if (a.isNil()) return 'gone';
  return a.terminate ? 'ok' : 'refused';
}`;

export interface MacAppsDeps {
  runner: Runner;
  /** Directory entries, or none when the directory is missing. */
  list?(dir: string): Promise<string[]>;
  /** Navi's own pid, which she never quits from here. */
  selfPid?: number;
  platform?: NodeJS.Platform;
  /** The folder a new terminal window starts in. Default their home folder. */
  home?: string;
}

interface Running { name: string; pid: number }

/** Apps that open a new window when handed a folder. */
export const TERMINALS: readonly string[] = ['Terminal', 'iTerm', 'iTerm2'];

const ambiguous = (names: string[]): string => `More than one app fits: ${names.join(', ')}. Ask them which.`;

export function createMacApps(deps: MacAppsDeps): AppPort {
  const list = deps.list ?? ((dir: string) => readdir(dir).catch(() => [] as string[]));
  const selfPid = deps.selfPid ?? process.pid;
  const mac = (deps.platform ?? process.platform) === 'darwin';
  const home = deps.home ?? homedir();
  const notMac: AppOutcome = { ok: false, reason: 'Opening and quitting apps only works on a Mac.' };

  async function installed(): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    for (const dir of APP_DIRS) {
      for (const entry of await list(dir)) {
        if (!entry.endsWith('.app')) continue;
        const name = entry.slice(0, -4);
        if (!found.has(name)) found.set(name, join(dir, entry));
      }
    }
    return found;
  }

  async function running(): Promise<Running[]> {
    const r = await deps.runner.run('osascript', ['-l', 'JavaScript', '-e', LIST_RUNNING]);
    if (r.code !== 0) throw new Error(`could not list the open apps: ${r.stderr.trim() || `exit ${r.code}`}`);
    const parsed: unknown = JSON.parse(r.stdout.trim() || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((a): a is Running =>
      a !== null && typeof a === 'object' && typeof a.name === 'string' && typeof a.pid === 'number' && a.pid !== selfPid);
  }

  return {
    async open(said) {
      if (!mac) return notMac;
      const apps = await installed();
      const pick = pickApp(said, [...apps.keys()]);
      if (pick && 'ambiguous' in pick) return { ok: false, reason: ambiguous(pick.ambiguous) };
      if (pick) {
        const path = apps.get(pick.name)!;
        const fail = (r: { stderr: string }): AppOutcome => ({ ok: false, reason: `${pick.name} would not open: ${r.stderr.trim()}` });
        if (TERMINALS.includes(pick.name)) {
          const r = await deps.runner.run('open', ['-a', path, home]);
          return r.code === 0 ? { ok: true, name: pick.name, was: 'new-window' } : fail(r);
        }
        // Whether it was already open decides what she can honestly say. Not knowing is not a failure.
        const already = await running().then((open) => open.some((a) => a.name === pick.name), () => false);
        const r = await deps.runner.run('open', ['-a', path]);
        if (r.code !== 0) return fail(r);
        return already ? { ok: true, name: pick.name, was: 'already-open' } : { ok: true, name: pick.name };
      }
      // Not in the usual places: LaunchServices may still know it by that name.
      const r = await deps.runner.run('open', ['-a', said]);
      return r.code === 0 ? { ok: true, name: said } : { ok: false, reason: `No app called "${said}" is installed.` };
    },

    async quit(said) {
      if (!mac) return notMac;
      const open = await running();
      const pick = pickApp(said, open.map((a) => a.name));
      if (pick && 'ambiguous' in pick) return { ok: false, reason: ambiguous(pick.ambiguous) };
      if (!pick) return { ok: false, reason: `Nothing called "${said}" is open.` };
      // Two windows of one app are one app; quitting it quits every instance by that name.
      const pids = open.filter((a) => a.name === pick.name).map((a) => a.pid);
      for (const pid of pids) {
        const r = await deps.runner.run('osascript', ['-l', 'JavaScript', '-e', TERMINATE, String(pid)]);
        if (r.code !== 0 || r.stdout.trim() === 'refused') return { ok: false, reason: `${pick.name} would not quit${r.stderr.trim() ? `: ${r.stderr.trim()}` : ''}.` };
      }
      return { ok: true, name: pick.name };
    },
  };
}
