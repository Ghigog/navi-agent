import { describe, expect, it } from 'vitest';
import { createAppTools, openedText, type AppPort } from '../src/agent/apps.js';
import { DESKTOP_TOOLS } from '../src/core/desktop-tools.js';
import { createMacApps, LIST_RUNNING, TERMINATE } from '../src/main/apps.js';
import { createGate } from '../src/main/gate.js';
import type { RunResult } from '../src/main/voice.js';
import { pickApp } from '../src/shared/apps.js';
import { decide, INITIAL_POLICY, MAX_WRITES_PER_TURN } from '../src/shared/policy.js';
import { receiptFor } from '../src/shared/chat-model.js';

const INSTALLED = ['Google Chrome', 'Chrome Remote Desktop', 'Notes', 'Sticky Notes', 'Spotify', 'Visual Studio Code'];

describe('which app they meant', () => {
  it('takes an exact name over one that contains it', () => {
    expect(pickApp('notes', INSTALLED)).toEqual({ name: 'Notes' });
    expect(pickApp('the Spotify app', INSTALLED)).toEqual({ name: 'Spotify' });
    expect(pickApp('a new Notes window', INSTALLED)).toEqual({ name: 'Notes' });
  });

  it('finds a name by whole words in order', () => {
    expect(pickApp('studio code', INSTALLED)).toEqual({ name: 'Visual Studio Code' });
    expect(pickApp('spot', INSTALLED)).toBeNull();
  });

  it('asks rather than guesses when two fit', () => {
    expect(pickApp('chrome', INSTALLED)).toEqual({ ambiguous: ['Chrome Remote Desktop', 'Google Chrome'] });
  });

  it('finds nothing for nothing', () => {
    expect(pickApp('  ', INSTALLED)).toBeNull();
    expect(pickApp('Photoshop', INSTALLED)).toBeNull();
  });
});

describe('the policy for opening and quitting', () => {
  it('needs no card or allowlist, even for an app she never acts in', () => {
    const d = decide({ name: 'open_app', app: 'com.apple.terminal' }, INITIAL_POLICY);
    expect(d).toMatchObject({ tier: 'write', allowed: true });
  });

  it('stops with the kill switch and at the turn budget', () => {
    expect(decide({ name: 'quit_app' }, { ...INITIAL_POLICY, halted: true }).allowed).toBe(false);
    expect(decide({ name: 'quit_app' }, { ...INITIAL_POLICY, writesThisTurn: MAX_WRITES_PER_TURN }).allowed).toBe(false);
  });
});

function fakePort(): AppPort & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    open: async (said) => { calls.push(`open ${said}`); return { ok: true, name: 'Spotify' }; },
    quit: async (said) => { calls.push(`quit ${said}`); return { ok: false, reason: `Nothing called "${said}" is open.` }; },
  };
}

describe('the tools', () => {
  it('are desktop tools that need the apps capability', () => {
    expect(DESKTOP_TOOLS.filter((t) => t.needs === 'apps').map((t) => t.schema.name)).toEqual(['open_app', 'quit_app']);
  });

  it('open through the gate, which spends the turn budget without asking', async () => {
    let asked = 0;
    const gate = createGate({ allowedApps: () => [], confirm: async () => { asked++; return true; }, now: () => 0 });
    const port = fakePort();
    const [open] = createAppTools({ port, gate });
    for (let i = 0; i < MAX_WRITES_PER_TURN; i++) expect((await open!.run({ name: 'spotify' })).content).toBe('Spotify is open.');
    const sixth = await open!.run({ name: 'spotify' });
    expect(sixth.isError).toBe(true);
    expect(port.calls).toHaveLength(MAX_WRITES_PER_TURN);
    expect(asked).toBe(0);
    expect(gate.log().map((e) => e.verdict)).toContain('refused');
  });

  it('do nothing while she is stopped', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    gate.halt();
    const port = fakePort();
    const [, quit] = createAppTools({ port, gate });
    expect((await quit!.run({ name: 'Safari' })).isError).toBe(true);
    expect(port.calls).toEqual([]);
  });

  it('settle a plain open, and leave "already open" for her to say', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    const port: AppPort = {
      open: async (said) => (said === 'spotify' ? { ok: true, name: 'Spotify', was: 'already-open' } : { ok: true, name: 'Terminal', was: 'new-window' }),
      quit: async () => ({ ok: true, name: 'Safari' }),
    };
    const [open, quit] = createAppTools({ port, gate });
    expect((await open!.run({ name: 'terminal' })).settled).toBe(true);
    expect((await open!.run({ name: 'spotify' })).settled).toBeUndefined();
    expect((await quit!.run({ name: 'safari' })).settled).toBe(true);
  });

  it('pass a failure back as hers to say', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    const [, quit] = createAppTools({ port: fakePort(), gate });
    expect(await quit!.run({ name: 'Safari' })).toEqual({ content: 'Nothing called "Safari" is open.', isError: true });
    expect((await quit!.run({})).isError).toBe(true);
    expect(quit!.changes?.({ name: 'Safari' })).toBe(true);
  });

  it('never let her claim a window that was not made', () => {
    expect(openedText({ name: 'Terminal', was: 'new-window' })).toBe('A new Terminal window is open.');
    expect(openedText({ name: 'Spotify', was: 'already-open' })).toMatch(/already open.*No new window/);
    expect(openedText({ name: 'Notes' })).toBe('Notes is open.');
  });

  it('leave a receipt', () => {
    expect(receiptFor('open_app', true).label).toBe('opened an app');
    expect(receiptFor('quit_app', false)).toEqual({ label: 'quit an app', struck: true });
  });
});

describe('the Mac half', () => {
  const dirs: Record<string, string[]> = {
    '/Applications': ['Google Chrome.app', 'Spotify.app', '.DS_Store'],
    '/System/Applications': ['Notes.app'],
    '/System/Applications/Utilities': ['Terminal.app'],
  };
  function mac(answers: (cmd: string, args: readonly string[]) => RunResult) {
    const ran: Array<[string, readonly string[]]> = [];
    const port = createMacApps({
      runner: { run: async (cmd, args) => { ran.push([cmd, args]); return answers(cmd, args); } },
      list: async (dir) => dirs[dir] ?? [],
      selfPid: 1,
      platform: 'darwin',
      home: '/Users/me',
    });
    return { port, ran };
  }
  const ok = (stdout = ''): RunResult => ({ code: 0, stdout, stderr: '' });

  it('opens the installed app by its path', async () => {
    const { port, ran } = mac(() => ok('[]'));
    expect(await port.open('chrome')).toEqual({ ok: true, name: 'Google Chrome' });
    expect(ran.filter(([cmd]) => cmd === 'open')).toEqual([['open', ['-a', '/Applications/Google Chrome.app']]]);
  });

  it('says when the app was only brought to the front', async () => {
    const running = JSON.stringify([{ name: 'Spotify', pid: 40 }]);
    const { port } = mac((_cmd, args) => (args.includes(LIST_RUNNING) ? ok(running) : ok()));
    expect(await port.open('spotify')).toEqual({ ok: true, name: 'Spotify', was: 'already-open' });
  });

  it('still opens when the open apps cannot be listed', async () => {
    const { port } = mac((cmd) => (cmd === 'osascript' ? { code: 1, stdout: '', stderr: 'no' } : ok()));
    expect(await port.open('notes')).toEqual({ ok: true, name: 'Notes' });
  });

  it('opens a terminal as a new window on their home folder, even when one is open', async () => {
    const { port, ran } = mac(() => ok());
    expect(await port.open('a terminal window')).toEqual({ ok: true, name: 'Terminal', was: 'new-window' });
    expect(ran).toEqual([['open', ['-a', '/System/Applications/Utilities/Terminal.app', '/Users/me']]]);
  });

  it('falls back to LaunchServices, and says when nothing has that name', async () => {
    const { port, ran } = mac(() => ({ code: 1, stdout: '', stderr: 'Unable to find application named \'Zed\'' }));
    expect(await port.open('Zed')).toEqual({ ok: false, reason: 'No app called "Zed" is installed.' });
    expect(ran).toEqual([['open', ['-a', 'Zed']]]);
  });

  it('quits every instance of the app by pid, never her own', async () => {
    const running = JSON.stringify([{ name: 'Spotify', pid: 40 }, { name: 'Navi', pid: 1 }, { name: 'Spotify', pid: 41 }]);
    const { port, ran } = mac((_cmd, args) => (args.includes(LIST_RUNNING) ? ok(running) : ok('ok')));
    expect(await port.quit('spotify')).toEqual({ ok: true, name: 'Spotify' });
    expect(ran.filter(([, a]) => a.includes(TERMINATE)).map(([, a]) => a.at(-1))).toEqual(['40', '41']);
    expect(await port.quit('navi')).toEqual({ ok: false, reason: 'Nothing called "navi" is open.' });
  });

  it('says when the app would not quit', async () => {
    const running = JSON.stringify([{ name: 'Notes', pid: 7 }]);
    const { port } = mac((_cmd, args) => (args.includes(LIST_RUNNING) ? ok(running) : ok('refused')));
    expect(await port.quit('Notes')).toEqual({ ok: false, reason: 'Notes would not quit.' });
  });

  it('only works on a Mac', async () => {
    const port = createMacApps({ runner: { run: async () => ok() }, platform: 'linux' });
    expect((await port.open('Notes')).ok).toBe(false);
  });
});
