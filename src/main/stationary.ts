/**
 * Her windows hold still while macOS slides from one desktop to the next.
 *
 * A window on every desktop (`setVisibleOnAllWorkspaces`) is still taken off the old desktop
 * and put on the new one, so during a three-finger swipe she blinked out and back (owner,
 * 10 Dec 2026). AppKit's `NSWindowCollectionBehaviorStationary` keeps a window fixed on the
 * glass through the slide, as the menu bar is. Electron has no setting for it, so this sets the
 * bit on the NSWindow itself through the Objective-C runtime (koffi). Electron changes only its
 * own bits afterwards, so the one set here stays.
 *
 * Anything going wrong (another OS, koffi missing) leaves the window as it was: she still
 * follows, she only blinks.
 */

import type { BrowserWindow } from 'electron';
import { keepInOverlaySpace } from './overlay-space.js';

/** NSWindowCollectionBehaviorManaged, 1 << 2. */
export const MANAGED = 4n;
/** NSWindowCollectionBehaviorTransient, 1 << 3. */
export const TRANSIENT = 8n;
/** NSWindowCollectionBehaviorStationary, 1 << 4. */
export const STATIONARY = 16n;

/**
 * The collection behaviour with Stationary in place of Managed or Transient. AppKit treats the
 * three as one choice: with Managed still set (Electron sets it), macOS kept sliding her with the
 * desktop (owner's Mac, 10 Dec 2026: 261 -> 277, still blinking). Every other bit is kept.
 */
export function withStationary(behavior: bigint): bigint {
  return (behavior & ~(MANAGED | TRANSIENT)) | STATIONARY;
}

type Runtime = { send0: (self: bigint, sel: bigint) => bigint; send1: (self: bigint, sel: bigint, arg: bigint) => void; sel: (name: string) => bigint };

let runtime: Runtime | null | undefined;

function load(): Runtime | null {
  if (runtime !== undefined) return runtime;
  runtime = null;
  if (process.platform !== 'darwin') return runtime;
  try {
    // Loaded here, not imported, so a missing native module costs only the stillness.
    const koffi = require('koffi') as typeof import('koffi');
    const objc = koffi.load('/usr/lib/libobjc.A.dylib');
    const send0 = objc.func('uint64_t objc_msgSend(uint64_t self, uint64_t op)');
    const send1 = objc.func('void objc_msgSend(uint64_t self, uint64_t op, uint64_t arg)');
    const sel = objc.func('uint64_t sel_registerName(const char *name)');
    runtime = {
      send0: (self, op) => BigInt(send0(self, op)),
      send1: (self, op, arg) => { send1(self, op, arg); },
      sel: (name) => BigInt(sel(name)),
    };
  } catch (err) {
    console.warn(`stationary: not available (${err instanceof Error ? err.message : String(err)})`);
  }
  return runtime;
}

/** The window's collection behaviour as AppKit has it now, or null where it cannot be read. */
export function behaviourOf(win: BrowserWindow): bigint | null {
  const rt = load();
  if (rt === null || win.isDestroyed()) return null;
  try {
    const nsWindow = rt.send0(win.getNativeWindowHandle().readBigUInt64LE(0), rt.sel('window'));
    return nsWindow === 0n ? null : rt.send0(nsWindow, rt.sel('collectionBehavior'));
  } catch {
    return null;
  }
}

/**
 * Makes `win` hold still through desktop switches, and keeps it so: her windows call
 * `setVisibleOnAllWorkspaces` again as she moves, and whatever Electron does to the behaviour
 * there, Stationary is put back after it. The first time it had to be, the log says so (the bit
 * was set at launch and she still blinked, owner's Mac, 10 Dec 2026).
 */
export function holdStill(win: BrowserWindow): boolean {
  const held = setStationary(win);
  if (!held || (win as { stationaryKept?: true }).stationaryKept) return held;
  (win as { stationaryKept?: true }).stationaryKept = true;
  const original = win.setVisibleOnAllWorkspaces.bind(win);
  let told = false;
  win.setVisibleOnAllWorkspaces = (...args: Parameters<BrowserWindow['setVisibleOnAllWorkspaces']>) => {
    original(...args);
    // Moving her calls this, and it may put her back on the desktop's own space.
    keepInOverlaySpace(win);
    const now = behaviourOf(win);
    if (now === null || (now & STATIONARY) !== 0n) return;
    if (!told) console.log(`stationary: window ${win.id} lost it after setVisibleOnAllWorkspaces (behaviour ${now}), setting it again`);
    told = true;
    setStationary(win, true);
  };
  return held;
}

function setStationary(win: BrowserWindow, quiet = false): boolean {
  const rt = load();
  if (rt === null || win.isDestroyed()) return false;
  try {
    const view = win.getNativeWindowHandle().readBigUInt64LE(0);
    const nsWindow = rt.send0(view, rt.sel('window'));
    if (nsWindow === 0n) return false;
    const before = rt.send0(nsWindow, rt.sel('collectionBehavior'));
    rt.send1(nsWindow, rt.sel('setCollectionBehavior:'), withStationary(before));
    const after = rt.send0(nsWindow, rt.sel('collectionBehavior'));
    const held = (after & STATIONARY) !== 0n;
    if (!quiet || !held) console.log(`stationary: window ${win.id} behaviour ${before} -> ${after}${held ? '' : ' (not kept)'}`);
    return held;
  } catch (err) {
    console.warn(`stationary: could not set (${err instanceof Error ? err.message : String(err)})`);
    return false;
  }
}
