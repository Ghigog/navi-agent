import { describe, expect, it } from 'vitest';
import { createMacApps } from '../src/main/apps.js';
import { recentLines } from '../src/main/conversation.js';

describe('what is open, for her to see (8 December 2026)', () => {
  it('lists the running apps once each, leaving herself out', async () => {
    const running = JSON.stringify([
      { name: 'Finder', pid: 10 }, { name: 'Terminal', pid: 11 }, { name: 'Terminal', pid: 12 }, { name: 'Electron', pid: 1 },
    ]);
    const port = createMacApps({ runner: { run: async () => ({ code: 0, stdout: running, stderr: '' }) }, selfPid: 1, platform: 'darwin' });
    await expect(port.openApps!()).resolves.toEqual(['Finder', 'Terminal']);
  });

  it('is nothing off a Mac', async () => {
    const port = createMacApps({ runner: { run: async () => ({ code: 0, stdout: '[]', stderr: '' }) }, platform: 'linux' });
    await expect(port.openApps!()).resolves.toEqual([]);
  });
});

describe('the lines the read sees before a message', () => {
  it('is the last few things said, labelled, oldest first, without tool traffic', () => {
    const lines = recentLines([
      { role: 'user', content: 'one' },
      { role: 'assistant', content: 'two' },
      { role: 'user', content: 'close all my windows' },
      { role: 'tool', content: 'DONE.', tool_call_id: 'x' },
      { role: 'assistant', content: 'Which app?' },
      { role: 'user', content: 'all of it' },
    ]);
    expect(lines).toEqual(['Navi: two', 'User: close all my windows', 'Navi: Which app?', 'User: all of it']);
    expect(recentLines([])).toEqual([]);
  });
});
