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
import type { Approach, AppOutcome, AppPort, WindowAction } from '../agent/apps.js';
import { closestFirst, normaliseApp, pickApp, similarApps, takeOne, type Sure } from '../shared/apps.js';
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
    // The bridge hands enums and pids back as strings ("0"), so compare them as numbers.
    if (Number(a.activationPolicy) !== 0) continue;
    out.push({ name: ObjC.unwrap(a.localizedName), pid: Number(a.processIdentifier) });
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

/** Whether the running app with this bundle id is a regular (Dock) app: "yes", "no" or "gone". */
export const IS_REGULAR = `function run(argv) {
  ObjC.import('AppKit');
  const list = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(argv[0]);
  if (list.count === 0) return 'gone';
  return Number(list.objectAtIndex(0).activationPolicy) === 0 ? 'yes' : 'no';
}`;

/**
 * Makes a running app the active one, as a person's first click on its window does, before she
 * clicks in it. Only a regular app: the Dock, and a menu bar app like Tailscale, would open a
 * window of their own if asked to come forward. `open -b` on a running app activates it.
 */
export async function bringAppForward(runner: Runner, bundleId: string): Promise<void> {
  const regular = await runner.run('osascript', ['-l', 'JavaScript', '-e', IS_REGULAR, bundleId]);
  if (regular.code !== 0 || regular.stdout.trim() !== 'yes') return;
  await runner.run('open', ['-b', bundleId]);
}

/** A window as the helper reports it (`app_windows`): where it is and where its buttons are. */
export interface AppWindow {
  id: string;
  title: string;
  frame: Rect;
  minimized: boolean;
  fullScreen: boolean;
  main: boolean;
  closeButton?: Rect | null | undefined;
  minimizeButton?: Rect | null | undefined;
  zoomButton?: Rect | null | undefined;
}

interface Rect { x: number; y: number; width: number; height: number }

/** The accessibility half, from the native helper. Without it she can open and quit, but not arrange windows. */
export interface Desk {
  dockItems(): Promise<Array<{ title: string; frame: Rect }>>;
  /** `reach` lets the helper bring the app forward to find a window on another Space. */
  appWindows(pid: number, reach: boolean): Promise<AppWindow[]>;
  windowAction(id: string, action: 'minimize' | 'restore' | 'close' | 'fullscreen'): Promise<void>;
}

const centre = (r: Rect): { x: number; y: number } => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/**
 * Which window "the Godot window" is: the one whose title has their words, else the app's main
 * window, else the first one showing, else any. Pure, for the tests.
 */
export function chooseWindow(windows: readonly AppWindow[], title?: string): AppWindow | { titles: string[] } | null {
  if (windows.length === 0) return null;
  if (title) {
    const want = title.toLowerCase();
    const hits = windows.filter((w) => w.title.toLowerCase().includes(want));
    if (hits.length === 0) return { titles: windows.map((w) => w.title).filter((t) => t !== '') };
    return hits[0]!;
  }
  return windows.find((w) => w.main && !w.minimized) ?? windows.find((w) => !w.minimized) ?? windows[0]!;
}

/** The button she flies to for an action; a window without one gets its title bar. Never above the screen's top. */
export function buttonSpot(w: AppWindow, action: WindowAction): { x: number; y: number } {
  const button = action === 'minimize' ? w.minimizeButton : action === 'maximize' ? w.zoomButton : action === 'close' ? w.closeButton : null;
  // A full-screen window's title bar is tucked above the screen until the pointer reaches the top.
  const spot = button ? centre(button) : { x: w.frame.x + w.frame.width / 2, y: w.frame.y + 12 };
  return { x: spot.x, y: Math.max(spot.y, w.frame.y + 6) };
}

export interface MacAppsDeps {
  runner: Runner;
  /** How sure she is right now, for when several apps fit what they said (`takeOne`). */
  sure?(): Sure;
  desk?: Desk;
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

const ambiguous = (names: string[]): string => `More than one app fits: ${names.join(', ')}.`;

/** Nothing open by that name, and the open apps whose names look like it, as she would see them. */
function notOpen(said: string, open: readonly string[]): string {
  const like = similarApps(said, open);
  return like.length === 0 ? `Nothing called "${said}" is open.` : `Nothing called "${said}" is open. Open apps with names like it: ${like.join(', ')}.`;
}

export function createMacApps(deps: MacAppsDeps): AppPort {
  /** Several fit: sure enough, she takes one herself; otherwise she is handed the list. */
  const settle = (said: string, pick: ReturnType<typeof pickApp>): ReturnType<typeof pickApp> => {
    if (!pick || !('ambiguous' in pick)) return pick;
    const one = takeOne(closestFirst(said, pick.ambiguous), deps.sure?.());
    return one === null ? pick : { name: one };
  };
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

  /** The app's Dock icon, else (when opening) the Applications folder in the Dock, for her to fly to. */
  async function dockSpot(name: string | null, orApplications = true): Promise<{ x: number; y: number } | null> {
    const items = await deps.desk?.dockItems().catch(() => []) ?? [];
    const icon = name ? items.find((i) => normaliseApp(i.title) === normaliseApp(name)) : undefined;
    const folder = orApplications ? items.find((i) => i.title === 'Applications') : undefined;
    const at = icon ?? folder;
    return at ? centre(at.frame) : null;
  }

  const go = async (approach: Approach | undefined, spot: Promise<{ x: number; y: number } | null>): Promise<void> => {
    if (!approach) return;
    const at = await spot.catch(() => null);
    if (at) await approach(at);
  };

  /** Flies to the window's button (the Dock, for a minimized one), then does it. */
  async function one(desk: Desk, w: AppWindow, action: WindowAction, approach: Approach | undefined, name: string): Promise<void> {
    await go(approach, w.minimized ? dockSpot(name, false) : Promise.resolve(buttonSpot(w, action)));
    if (w.minimized && action === 'close') await desk.windowAction(w.id, 'restore');
    // "restore" is the helper's un-minimize and raise, which is all bringing a window forward is.
    await desk.windowAction(w.id, action === 'maximize' ? 'fullscreen' : action === 'front' ? 'restore' : action);
  }

  async function running(): Promise<Running[]> {
    const r = await deps.runner.run('osascript', ['-l', 'JavaScript', '-e', LIST_RUNNING]);
    if (r.code !== 0) throw new Error(`could not list the open apps: ${r.stderr.trim() || `exit ${r.code}`}`);
    const parsed: unknown = JSON.parse(r.stdout.trim() || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((a): a is Running =>
      a !== null && typeof a === 'object' && typeof a.name === 'string' && typeof a.pid === 'number' && a.pid !== selfPid);
  }

  /**
   * Is the app still running a moment after its last window closed? Some quit with it (System
   * Settings), many do not (Discord, Slack). False when it cannot be told.
   */
  async function outlives(name: string): Promise<boolean> {
    await new Promise((r) => setTimeout(r, 600));
    return running().then((open) => open.some((a) => a.name === name), () => false);
  }

  return {
    async openApps() {
      if (!mac) return [];
      return [...new Set((await running()).map((a) => a.name))];
    },

    async open(said, approach) {
      if (!mac) return notMac;
      const apps = await installed();
      const pick = settle(said, pickApp(said, [...apps.keys()]));
      if (pick && 'ambiguous' in pick) return { ok: false, reason: ambiguous(pick.ambiguous) };
      await go(approach, dockSpot(pick ? pick.name : null));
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
      if (r.code === 0) return { ok: true, name: said };
      const like = similarApps(said, [...apps.keys()]);
      return { ok: false, reason: `No app called "${said}" is installed.${like.length > 0 ? ` Installed apps with names like it: ${like.join(', ')}.` : ''}` };
    },

    async quit(said, approach) {
      if (!mac) return notMac;
      const open = await running();
      const pick = settle(said, pickApp(said, open.map((a) => a.name)));
      if (pick && 'ambiguous' in pick) return { ok: false, reason: ambiguous(pick.ambiguous) };
      if (!pick) return { ok: false, reason: notOpen(said, open.map((a) => a.name)) };
      await go(approach, dockSpot(pick.name, false));
      // Two windows of one app are one app; quitting it quits every instance by that name.
      const pids = open.filter((a) => a.name === pick.name).map((a) => a.pid);
      for (const pid of pids) {
        const r = await deps.runner.run('osascript', ['-l', 'JavaScript', '-e', TERMINATE, String(pid)]);
        if (r.code !== 0 || r.stdout.trim() === 'refused') return { ok: false, reason: `${pick.name} would not quit${r.stderr.trim() ? `: ${r.stderr.trim()}` : ''}.` };
      }
      return { ok: true, name: pick.name };
    },

    async window(said, action, approach, title, all = false) {
      if (!mac) return notMac;
      const desk = deps.desk;
      if (!desk) return { ok: false, reason: 'Arranging windows needs the accessibility helper, which is not running.' };
      const open = await running();
      const pick = settle(said, pickApp(said, open.map((a) => a.name)));
      if (pick && 'ambiguous' in pick) return { ok: false, reason: ambiguous(pick.ambiguous) };
      if (!pick) return { ok: false, reason: notOpen(said, open.map((a) => a.name)) };
      const name = pick.name;

      try {
        const windows: AppWindow[] = [];
        for (const a of open.filter((o) => o.name === name)) windows.push(...await desk.appWindows(a.pid, true));

        if (all && action !== 'maximize') {
          // Minimizing skips what is already down; closing takes those too.
          const targets = windows.filter((w) => action === 'close' || !w.minimized);
          if (targets.length === 0) {
            return { ok: false, idle: true, reason: windows.length === 0 ? `${name} is open but has no window to ${action}.` : `Every ${name} window is already minimized.` };
          }
          for (const w of targets) await one(desk, w, action, approach, name);
          return { ok: true, name, count: targets.length, ...(action === 'close' && await outlives(name) ? { running: true } : {}) };
        }

        const w = chooseWindow(windows, title);
        if (w === null) return { ok: false, reason: `${name} is open but has no window to ${action}.` };
        if ('titles' in w) return { ok: false, reason: `No ${name} window has "${title}" in its title. Its windows: ${w.titles.join('; ') || '(untitled)'}.` };
        if (action === 'minimize' && w.minimized) return { ok: false, reason: `The ${name} window is already minimized.` };
        if (action === 'maximize' && w.fullScreen && !w.minimized) return { ok: false, reason: `The ${name} window is already full screen.` };
        await one(desk, w, action, approach, name);
        const last = action === 'close' && windows.length === 1;
        return { ok: true, name, count: 1, ...(last && await outlives(name) ? { running: true } : {}) };
      } catch (err) {
        return { ok: false, reason: `The ${name} window would not ${action}: ${err instanceof Error ? err.message : String(err)}` };
      }
    },
  };
}
