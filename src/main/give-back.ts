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

/** The pid of the last app other than Navi that had the keyboard. */
let previous: number | null = null;
let watching: ReturnType<typeof setInterval> | null = null;

/** The frontmost app's pid, or null. */
function frontPid(o: ObjC): number | null {
  const front = o.msg0(o.msg0(o.cls('NSWorkspace'), 'sharedWorkspace'), 'frontmostApplication');
  if (front === 0n) return null;
  const pid = Number(o.msg0(front, 'processIdentifier') & 0xffffffffn);
  return pid > 0 ? pid : null;
}

/** Notes the frontmost app, unless it is Navi herself. */
function note(o: ObjC): void {
  try {
    const pid = frontPid(o);
    if (pid !== null && pid !== process.pid) previous = pid;
  } catch (err) {
    console.warn(`focus: could not read the frontmost app (${err instanceof Error ? err.message : String(err)})`);
  }
}

/**
 * Notes which app has the keyboard, just before Navi takes it, and from then on keeps noting it
 * every second: Navi can already have the keyboard when the pill opens (from launch, or a pill
 * opened again before it was given back), and then the app to give it back to is the one before.
 */
export function rememberFrontmost(): void {
  const o = load();
  if (o === null) return;
  note(o);
  watching ??= setInterval(() => note(o), 1000);
}

/** Activates the app remembered by `rememberFrontmost`, if Navi still has the keyboard. */
export function giveKeyboardBack(): void {
  const o = load();
  if (o === null) return;
  try {
    const front = frontPid(o);
    if (front !== process.pid) {
      console.log(`focus: nothing to give back (frontmost is pid ${front ?? 'none'}, not Navi)`);
      return;
    }
    if (previous === null) {
      console.log('focus: Navi has the keyboard but no app to give it back to');
      return;
    }
    const running = o.msg1(o.cls('NSRunningApplication'), 'runningApplicationWithProcessIdentifier:', BigInt(previous));
    if (running === 0n) {
      console.log(`focus: pid ${previous} is gone, the keyboard stays`);
      return;
    }
    // NSApplicationActivateIgnoringOtherApps: still honoured when the caller is the active app.
    const ok = (o.msg1(running, 'activateWithOptions:', 2n) & 0xffn) !== 0n;
    console.log(`focus: gave the keyboard back to pid ${previous}${ok ? '' : ' (macOS refused)'}`);
  } catch (err) {
    console.warn(`focus: could not give the keyboard back (${err instanceof Error ? err.message : String(err)})`);
  }
}
