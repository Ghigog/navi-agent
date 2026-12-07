/**
 * Shortcut checks. "Shift+*" is the case that started it: Electron reads "*" as Shift+8, so it
 * registers fine and then eats every asterisk typed anywhere.
 */

import { describe, expect, it } from 'vitest';
import { acceleratorFromKey, hotkeyProblem, normalize } from '../src/shared/hotkey.js';
import { DEFAULTS } from '../src/shared/settings.js';

describe('hotkeyProblem', () => {
  it('accepts the defaults', () => {
    expect(hotkeyProblem(DEFAULTS.hotkey)).toBeNull();
    expect(hotkeyProblem(DEFAULTS.killHotkey)).toBeNull();
    expect(hotkeyProblem(DEFAULTS.voiceHotkey)).toBeNull();
    expect(hotkeyProblem('Control+Option+Space')).toBeNull();
    expect(hotkeyProblem('F13')).toBeNull();
  });

  it('rejects a shifted symbol, naming the key it really is', () => {
    expect(hotkeyProblem('Shift+*')).toMatch(/Shift\+8/);
    expect(hotkeyProblem('Command+?')).toMatch(/Shift\+\//);
  });

  it('rejects a key you also type', () => {
    expect(hotkeyProblem('Shift+8')).toMatch(/every time you type/);
    expect(hotkeyProblem('N')).toMatch(/every time you type/);
  });

  it('rejects things it cannot read', () => {
    expect(hotkeyProblem('')).not.toBeNull();
    expect(hotkeyProblem('Command++')).toMatch(/Plus/);
    expect(hotkeyProblem('Hyper+N')).toMatch(/modifier/);
    expect(hotkeyProblem('Command+Shift')).toMatch(/no key/);
    expect(hotkeyProblem('Command+Banana')).toMatch(/not a key/);
  });

  it('rejects a key another of hers already uses, however it is spelled', () => {
    expect(hotkeyProblem('Cmd+Shift+n', ['Shift+Command+N'])).toMatch(/already uses/);
    expect(normalize('Cmd+Shift+n')).toBe(normalize('Shift+Command+N'));
  });
});

describe('acceleratorFromKey', () => {
  const press = (code: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}) =>
    acceleratorFromKey({ code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

  it('records the physical key, not the character', () => {
    expect(press('Digit8', { shiftKey: true })).toBe('Shift+8');
    expect(press('KeyN', { shiftKey: true, metaKey: true })).toBe('Shift+Command+N');
    expect(press('Space', { ctrlKey: true, altKey: true })).toBe('Control+Option+Space');
  });

  it('waits while only modifiers are held', () => {
    expect(press('ShiftLeft', { shiftKey: true })).toBeNull();
    expect(press('MetaLeft', { metaKey: true })).toBeNull();
  });

  it('records only what it can check', () => {
    for (const code of ['KeyA', 'Digit0', 'F5', 'Slash', 'NumpadMultiply', 'ArrowUp']) {
      const a = press(code, { metaKey: true });
      expect(a).not.toBeNull();
      expect(hotkeyProblem(a as string)).toBeNull();
    }
  });
});
