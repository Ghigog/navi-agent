import { describe, expect, it } from 'vitest';
import { findJumpCommand } from '../src/main/chat-jump.js';
import { commandCombo } from '../src/main/helper.js';

const cmd = (menu: string, title: string, key: string | null = null, modifiers = 0, enabled = true) => ({ menu, title, key, modifiers, enabled });
const COMMANDS = [cmd('File', 'New Message', 'n'), cmd('Go', 'Jump to…', 'k'), cmd('Edit', 'Find…', 'f'), cmd('Go', 'Back', '[')];

describe('the jump command, read from the menus', () => {
  it('takes the command nearest in meaning, with its key', async () => {
    const rank = async (_q: string, t: readonly string[]) => t.map((x) => (x.startsWith('Go > Jump') ? 0.7 : 0.3));
    const found = await findJumpCommand(COMMANDS, rank);
    expect(found?.command.title).toBe('Jump to…');
    expect(found?.combo).toBe('cmd+k');
  });
  it('none when nothing is near enough, or two are tied', async () => {
    expect(await findJumpCommand(COMMANDS, async (_q, t) => t.map(() => 0.2))).toBeNull();
    expect(await findJumpCommand(COMMANDS, async (_q, t) => t.map((x) => (/Jump|Find/.test(x) ? 0.6 : 0.2)))).toBeNull();
  });
  it('never a disabled command', async () => {
    const rank = async (_q: string, t: readonly string[]) => t.map((x) => (x.includes('Jump') ? 0.9 : 0.3));
    expect(await findJumpCommand([cmd('Go', 'Jump to…', 'k', 0, false), cmd('File', 'New', 'n')], rank)).toBeNull();
  });
  it('only commands with a key: Slack, trial 16', async () => {
    const scores: Record<string, number> = { 'Go > Switch to Channel': 0.419, 'Edit > Start Dictation': 0.398, 'Edit > Start Speaking': 0.397, 'Go > Channel Browser': 0.395 };
    const rank = async (_q: string, t: readonly string[]) => t.map((x) => scores[x] ?? 0.1);
    const found = await findJumpCommand([cmd('Go', 'Switch to Channel', 'k'), cmd('Edit', 'Start Dictation'), cmd('Edit', 'Start Speaking'), cmd('Go', 'Channel Browser', 'o', 1)], rank);
    expect(found?.command.title).toBe('Switch to Channel');
    expect(found?.combo).toBe('cmd+k');
  });
  it('reads modifiers into a combo', () => {
    expect(commandCombo({ key: 'f', modifiers: 1 })).toBe('cmd+shift+f');
    expect(commandCombo({ key: 'k', modifiers: 8 })).toBeNull();
    expect(commandCombo({ key: null, modifiers: 0 })).toBeNull();
  });
});
