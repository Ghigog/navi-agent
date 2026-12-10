/**
 * Her windows live in a space of their own, above every desktop, so a three-finger swipe slides
 * the desktops under her instead of taking her away with them (owner, 10 Dec 2026).
 *
 * Why this and not a public setting: a window that shows on every desktop and over full-screen
 * apps is taken off one desktop and put on the next only once the slide has finished, so she was
 * gone for the whole swipe. `NSWindowCollectionBehaviorStationary` (stationary.ts) turned out to
 * be about Mission Control, and with it set on every window through every switch she still
 * vanished. macOS has no public way to keep a window on the glass through a swipe.
 *
 * This uses SkyLight, macOS's private window-server framework, as notch apps do: one space is
 * made, set to an absolute level above the desktops, shown, and her windows are added to it. It is
 * private, so a macOS update may change it; anything going wrong leaves the windows where they
 * were (she blinks again, nothing else) and the log says so.
 *
 * Called through the Objective-C runtime and SkyLight with koffi, the same way as stationary.ts.
 */

import type { BrowserWindow } from 'electron';

/** Above every desktop, full-screen ones included. */
const LEVEL = 2147483647;

type Sky = {
  cid: number;
  create(cid: number, flag: number, options: bigint): bigint;
  setLevel(cid: number, space: bigint, level: number): void;
  show(cid: number, spaces: bigint): void;
  add(cid: number, windows: bigint, spaces: bigint): void;
  spacesOf(cid: number, mask: number, windows: bigint): bigint;
  remove(cid: number, windows: bigint, spaces: bigint): void;
  msg0(self: bigint, sel: string): bigint;
  msg1(self: bigint, sel: string, arg: bigint): bigint;
  cls(name: string): bigint;
};

let sky: Sky | null | undefined;
let space: bigint | null = null;

function load(): Sky | null {
  if (sky !== undefined) return sky;
  sky = null;
  if (process.platform !== 'darwin') return sky;
  try {
    const koffi = require('koffi') as typeof import('koffi');
    const objc = koffi.load('/usr/lib/libobjc.A.dylib');
    const send0 = objc.func('uint64_t objc_msgSend(uint64_t self, uint64_t op)');
    const send1 = objc.func('uint64_t objc_msgSend(uint64_t self, uint64_t op, uint64_t arg)');
    const sel = objc.func('uint64_t sel_registerName(const char *name)');
    const getClass = objc.func('uint64_t objc_getClass(const char *name)');
    const lib = koffi.load('/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight');
    const main = lib.func('int SLSMainConnectionID()');
    const create = lib.func('uint64_t SLSSpaceCreate(int cid, int flag, uint64_t options)');
    const setLevel = lib.func('void SLSSpaceSetAbsoluteLevel(int cid, uint64_t space, int level)');
    const show = lib.func('void SLSShowSpaces(int cid, uint64_t spaces)');
    const add = lib.func('void SLSAddWindowsToSpaces(int cid, uint64_t windows, uint64_t spaces)');
    const spacesOf = lib.func('uint64_t SLSCopySpacesForWindows(int cid, int mask, uint64_t windows)');
    const remove = lib.func('void SLSRemoveWindowsFromSpaces(int cid, uint64_t windows, uint64_t spaces)');
    sky = {
      cid: Number(main()),
      create: (cid, flag, options) => BigInt(create(cid, flag, options)),
      setLevel: (cid, s, level) => { setLevel(cid, s, level); },
      show: (cid, spaces) => { show(cid, spaces); },
      add: (cid, windows, spaces) => { add(cid, windows, spaces); },
      spacesOf: (cid, mask, windows) => BigInt(spacesOf(cid, mask, windows)),
      remove: (cid, windows, spaces) => { remove(cid, windows, spaces); },
      msg0: (self, name) => BigInt(send0(self, BigInt(sel(name)))),
      msg1: (self, name, arg) => BigInt(send1(self, BigInt(sel(name)), arg)),
      cls: (name) => BigInt(getClass(name)),
    };
  } catch (err) {
    console.warn(`space: not available (${err instanceof Error ? err.message : String(err)})`);
  }
  return sky;
}

/** An NSArray holding one NSNumber: what SkyLight takes for a list of ids. */
function oneNumber(s: Sky, n: bigint): bigint {
  const number = s.msg1(s.cls('NSNumber'), 'numberWithLongLong:', n);
  return s.msg1(s.cls('NSArray'), 'arrayWithObject:', number);
}

/** The space, made and shown the first time. Null when it cannot be. */
function overlaySpace(s: Sky): bigint | null {
  if (space !== null) return space;
  const made = s.create(s.cid, 1, 0n);
  if (made === 0n) return null;
  s.setLevel(s.cid, made, LEVEL);
  s.show(s.cid, oneNumber(s, made));
  space = made;
  console.log(`space: made her space ${made} at level ${LEVEL}`);
  return space;
}

/** Window numbers in her space, by BrowserWindow id. */
const members = new Map<number, bigint>();

/** The ids in an NSArray of NSNumbers. */
function idsIn(s: Sky, array: bigint): bigint[] {
  if (array === 0n) return [];
  const n = Number(s.msg0(array, 'count'));
  const out: bigint[] = [];
  for (let i = 0; i < n; i++) out.push(s.msg0(s.msg1(array, 'objectAtIndex:', BigInt(i)), 'longLongValue'));
  s.msg0(array, 'release');
  return out;
}

/**
 * Takes `win` off every space but hers. A window that is also on the desktops' own spaces leaves
 * with them during a swipe (owner's Mac, 10 Dec 2026: joined, still vanished), and macOS puts a
 * window shown on every desktop back on each new one, so this is done again after every switch.
 * Returns the spaces it was taken off.
 */
export function keepInOverlaySpace(win: BrowserWindow): bigint[] {
  const s = load();
  const number = members.get(win.id);
  if (s === null || space === null || number === undefined || win.isDestroyed()) return [];
  try {
    const windows = oneNumber(s, number);
    // 0x7: the user's, full-screen and system spaces the window is on.
    const others = idsIn(s, s.spacesOf(s.cid, 0x7, windows)).filter((id) => id !== space);
    if (others.length === 0) return [];
    const list = s.msg0(s.cls('NSMutableArray'), 'array');
    for (const id of others) s.msg1(list, 'addObject:', s.msg1(s.cls('NSNumber'), 'numberWithLongLong:', id));
    s.remove(s.cid, windows, list);
    return others;
  } catch (err) {
    console.warn(`space: window ${win.id} could not leave the desktops' spaces (${err instanceof Error ? err.message : String(err)})`);
    return [];
  }
}

/** Puts `win` in her space above the desktops, and only there. True when it was added. */
export function joinOverlaySpace(win: BrowserWindow): boolean {
  const s = load();
  if (s === null || win.isDestroyed()) return false;
  try {
    const target = overlaySpace(s);
    if (target === null) {
      console.warn('space: could not be made');
      return false;
    }
    const view = win.getNativeWindowHandle().readBigUInt64LE(0);
    const nsWindow = s.msg0(view, 'window');
    if (nsWindow === 0n) return false;
    const number = s.msg0(nsWindow, 'windowNumber');
    // A window that has never been on screen has no number yet; it joins when it is first shown.
    if (number === 0n || number > 0x7fffffffn) return false;
    s.add(s.cid, oneNumber(s, number), oneNumber(s, target));
    members.set(win.id, number);
    win.once('closed', () => members.delete(win.id));
    const left = keepInOverlaySpace(win);
    console.log(`space: window ${win.id} (number ${number}) joined her space${left.length > 0 ? ` and left ${left.join(', ')}` : ''}`);
    return true;
  } catch (err) {
    console.warn(`space: window ${win.id} could not join (${err instanceof Error ? err.message : String(err)})`);
    return false;
  }
}
