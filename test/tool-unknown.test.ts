/**
 * A made-up tool name (10 Dec 2026: gemma4:e2b asked for `close_app`): she is told what exists,
 * and the tools whose names share a part with hers come with what they do.
 */

import { describe, expect, it } from 'vitest';
import { ToolRegistry } from '../src/agent/tools.js';

const tool = (name: string, description: string) => ({
  schema: { name, description, parameters: { type: 'object' as const, properties: {} } },
  run: async () => ({ content: 'ok' }),
});

describe('an unknown tool name', () => {
  const registry = new ToolRegistry();
  registry.register(tool('quit_app', 'Quit an app on their Mac. More words.'));
  registry.register(tool('close_window', "Close an app's window."));
  registry.register(tool('look', 'Look at the screen.'));

  it('names the tools like it, with what each does, and still lists them all', async () => {
    const out = await registry.run('close_app', {});
    expect(out.isError).toBe(true);
    expect(out.content).toContain('No tool named "close_app" exists');
    expect(out.content).toContain('quit_app: Quit an app on their Mac.');
    expect(out.content).toContain("close_window: Close an app's window.");
    expect(out.content).not.toContain('More words');
    expect(out.content).not.toContain('look: ');
    expect(out.content).toContain('All tools: quit_app, close_window, look.');
  });

  it('is the plain list when nothing is like it', async () => {
    expect((await registry.run('summon_a_pony', {})).content).not.toContain('a name like it');
  });
});
