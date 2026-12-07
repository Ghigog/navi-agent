/**
 * Checking a global shortcut before it is registered.
 *
 * `globalShortcut.register` accepts things that make terrible global shortcuts. "Shift+*" is
 * the case that started this: Electron reads "*" as Shift+8, so it registers fine as Shift+8,
 * and from then on every asterisk typed in any app summons her instead of appearing. Nothing
 * fails, so nothing warned. These rules catch that before it is registered, with a reason a
 * person can act on.
 */

import { keyLabel } from './onboarding.js';

const MODIFIERS = new Set([
  'command', 'cmd', 'commandorcontrol', 'cmdorctrl', 'control', 'ctrl',
  'alt', 'option', 'altgr', 'shift', 'super', 'meta',
]);
/** The modifiers that keep a shortcut from being a key you also type. Shift alone does not. */
const STRONG = new Set(['command', 'cmd', 'commandorcontrol', 'cmdorctrl', 'control', 'ctrl', 'alt', 'option', 'altgr', 'super', 'meta']);

/** Characters that are themselves Shift plus another key, on a US layout and most others. */
const SHIFTED: Record<string, string> = {
  '~': '`', '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8',
  '(': '9', ')': '0', '_': '-', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'",
  '<': ',', '>': '.', '?': '/',
};

const NAMED = new Set([
  'plus', 'space', 'tab', 'capslock', 'numlock', 'scrolllock', 'backspace', 'delete', 'insert',
  'return', 'enter', 'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown',
  'escape', 'esc', 'volumeup', 'volumedown', 'volumemute', 'medianexttrack', 'mediaprevioustrack',
  'mediastop', 'mediaplaypause', 'printscreen',
  'num0', 'num1', 'num2', 'num3', 'num4', 'num5', 'num6', 'num7', 'num8', 'num9',
  'numdec', 'numadd', 'numsub', 'nummult', 'numdiv',
]);
const isFunctionKey = (k: string): boolean => /^f([1-9]|1\d|2[0-4])$/.test(k);

/**
 * Why this accelerator should not be registered, or null if it is fine. `others` are the
 * shortcuts already in use by her other keys, so two of them cannot share one.
 */
export function hotkeyProblem(accelerator: string, others: readonly string[] = []): string | null {
  const text = accelerator.trim();
  if (text === '') return 'It is empty.';
  // "+" is the separator, so a literal plus key is written "Plus".
  const parts = text.split('+').map((p) => p.trim());
  if (parts.some((p) => p === '')) return `“${text}” is not a shortcut I can read. Write the plus key as Plus.`;

  const key = parts[parts.length - 1] as string;
  const mods = parts.slice(0, -1).map((p) => p.toLowerCase());
  const unknown = mods.find((m) => !MODIFIERS.has(m));
  if (unknown !== undefined) return `“${unknown}” is not a modifier. Use Command, Control, Option or Shift.`;
  if (MODIFIERS.has(key.toLowerCase())) return 'It has no key, only modifiers.';

  const base = SHIFTED[key];
  if (base !== undefined) {
    return `“${key}” is already Shift+${base}, so it would fire every time you type ${key}. Use a letter or number instead, like Shift+Command+N.`;
  }
  const k = key.toLowerCase();
  const plain = /^[a-z0-9]$/.test(k) || /^[`\-=[\]\\;',./]$/.test(k);
  if (!plain && !NAMED.has(k) && !isFunctionKey(k)) return `“${key}” is not a key I know.`;

  if (!isFunctionKey(k) && !mods.some((m) => STRONG.has(m))) {
    return `Without Command, Control or Option it would fire every time you type ${keyLabel(text)} in any app.`;
  }

  const same = normalize(text);
  if (others.some((o) => normalize(o) === same)) return 'Another of her keys already uses it.';
  return null;
}

/** One spelling per shortcut, so "Cmd+Shift+n" and "Shift+Command+N" are seen as the same. */
export function normalize(accelerator: string): string {
  const alias: Record<string, string> = {
    cmd: 'command', commandorcontrol: 'command', cmdorctrl: 'command', super: 'command', meta: 'command',
    ctrl: 'control', option: 'alt', altgr: 'alt', esc: 'escape', enter: 'return',
  };
  const parts = accelerator.split('+').map((p) => p.trim().toLowerCase()).map((p) => alias[p] ?? p);
  const key = parts.pop() ?? '';
  return [...new Set(parts)].sort().concat(key).join('+');
}

/**
 * A shortcut from a key press in the settings field, layout-independent: it reads the physical
 * key (`code`), so Shift+8 is recorded as Shift+8 whatever that key prints. Null while only
 * modifiers are held.
 */
export function acceleratorFromKey(e: {
  code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean;
}): string | null {
  const code = e.code;
  let key: string | null = null;
  const m = /^(Key([A-Z])|Digit(\d)|Numpad(\d)|(F\d{1,2}))$/.exec(code);
  if (m) key = m[2] ?? m[3] ?? (m[4] !== undefined ? `num${m[4]}` : m[5] ?? null);
  else {
    const named: Record<string, string> = {
      Space: 'Space', Tab: 'Tab', Enter: 'Return', NumpadEnter: 'Return', Escape: 'Escape', Backspace: 'Backspace',
      Delete: 'Delete', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
      Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
      Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';',
      Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`',
      NumpadMultiply: 'nummult', NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec',
    };
    key = named[code] ?? null;
  }
  if (key === null) return null;
  const mods = [e.ctrlKey && 'Control', e.altKey && 'Option', e.shiftKey && 'Shift', e.metaKey && 'Command'].filter(Boolean);
  return [...mods, key].join('+');
}
