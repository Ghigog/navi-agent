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

/** Makes `win` hold still through desktop switches. True when the bit was set. */
export function holdStill(win: BrowserWindow): boolean {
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
    console.log(`stationary: window ${win.id} behaviour ${before} -> ${after}${held ? '' : ' (not kept)'}`);
    return held;
  } catch (err) {
    console.warn(`stationary: could not set (${err instanceof Error ? err.message : String(err)})`);
    return false;
  }
}
