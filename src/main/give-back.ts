/**
 * The keyboard handed back to the app you were in, once you have said what you had to say.
 *
 * Opening the pill takes the keyboard from whatever you were using (it has to: you type into it).
 * Sending is the end of that: her reply comes in her bubble without it (Nico, 12 Dec 2026). Hiding
 * a window does not give it back on a Mac, which leaves the keyboard with Navi and no window of
 * hers to type in, so the app that had it is remembered when she takes it and activated again.
 *
 * Called through the Objective-C runtime with koffi, as overlay-space.ts and stationary.ts are.
 */

type ObjC = {
  msg0(self: bigint, sel: string): bigint;
  msg1(self: bigint, sel: string, arg: bigint): bigint;
  cls(name: string): bigint;
};

let objc: ObjC | null | undefined;

function load(): ObjC | null {
  if (objc !== undefined) return objc;
  objc = null;
  if (process.platform !== 'darwin') return objc;
  try {
    const koffi = require('koffi') as typeof import('koffi');
    const lib = koffi.load('/usr/lib/libobjc.A.dylib');
    const send0 = lib.func('uint64_t objc_msgSend(uint64_t self, uint64_t op)');
    const send1 = lib.func('uint64_t objc_msgSend(uint64_t self, uint64_t op, uint64_t arg)');
    const sel = lib.func('uint64_t sel_registerName(const char *name)');
    const getClass = lib.func('uint64_t objc_getClass(const char *name)');
    objc = {
      msg0: (self, name) => BigInt(send0(self, BigInt(sel(name)))),
      msg1: (self, name, arg) => BigInt(send1(self, BigInt(sel(name)), arg)),
      cls: (name) => BigInt(getClass(name)),
    };
  } catch (err) {
    console.warn(`focus: cannot hand the keyboard back (${err instanceof Error ? err.message : String(err)})`);
  }
  return objc;
}

/** The pid of the app that had the keyboard before Navi took it. */
let previous: number | null = null;

/** Whether Navi is the active app. */
function active(o: ObjC): boolean {
  return (o.msg0(o.msg0(o.cls('NSApplication'), 'sharedApplication'), 'isActive') & 0xffn) !== 0n;
}

/** Notes which app has the keyboard, just before Navi takes it. Her own activation changes nothing. */
export function rememberFrontmost(): void {
  const o = load();
  if (o === null) return;
  try {
    const front = o.msg0(o.msg0(o.cls('NSWorkspace'), 'sharedWorkspace'), 'frontmostApplication');
    if (front === 0n) return;
    const pid = Number(o.msg0(front, 'processIdentifier') & 0xffffffffn);
    if (pid > 0 && pid !== process.pid) previous = pid;
  } catch (err) {
    console.warn(`focus: could not read the frontmost app (${err instanceof Error ? err.message : String(err)})`);
  }
}

/** Activates the app remembered by `rememberFrontmost`, if Navi still has the keyboard. */
export function giveKeyboardBack(): void {
  const o = load();
  if (o === null || previous === null) return;
  try {
    if (!active(o)) return;
    const running = o.msg1(o.cls('NSRunningApplication'), 'runningApplicationWithProcessIdentifier:', BigInt(previous));
    if (running === 0n) return;
    // NSApplicationActivateIgnoringOtherApps: still honoured when the caller is the active app.
    const ok = (o.msg1(running, 'activateWithOptions:', 2n) & 0xffn) !== 0n;
    console.log(`focus: gave the keyboard back to pid ${previous}${ok ? '' : ' (macOS refused)'}`);
  } catch (err) {
    console.warn(`focus: could not give the keyboard back (${err instanceof Error ? err.message : String(err)})`);
  }
}
