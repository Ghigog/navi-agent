import { describe, expect, it } from 'vitest';
import { createAppTools, openedText, pickItem, setText, targetsOf, type AppOutcome, type AppPort } from '../src/agent/apps.js';
import { DESKTOP_TOOLS } from '../src/core/desktop-tools.js';
import { bringAppForward, buttonSpot, chooseWindow, createMacApps, IS_REGULAR, LIST_RUNNING, TERMINATE, type AppWindow, type Desk } from '../src/main/apps.js';
import { createGate } from '../src/main/gate.js';
import type { RunResult } from '../src/main/voice.js';
import { normaliseApp, pickApp, similarApps } from '../src/shared/apps.js';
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

  it('hears a name however it was spaced or hyphenated', () => {
    const open = ['Tailscale', 'Telegram', 'Finder'];
    expect(pickApp('tail scale', open)).toEqual({ name: 'Tailscale' });
    expect(pickApp('tail-scale', open)).toEqual({ name: 'Tailscale' });
    expect(pickApp('the Tail Scale app', open)).toEqual({ name: 'Tailscale' });
    expect(pickApp('note s', INSTALLED)).toEqual({ name: 'Notes' });
  });

  it('names open apps that look like what was said, and none that do not', () => {
    const open = ['Tailscale', 'Telegram', 'Finder', 'Spotify'];
    expect(similarApps('tale scale', open)).toEqual(['Tailscale']);
    expect(similarApps('spotfy', open)).toEqual(['Spotify']);
    expect(similarApps('Photoshop', open)).toEqual([]);
    expect(similarApps('a', open)).toEqual([]);
  });

  it('reads past an invisible mark in a running name, as WhatsApp has', () => {
    expect(normaliseApp('\u200eWhatsApp')).toBe(normaliseApp('WhatsApp'));
    expect(pickApp('whatsapp', ['\u200eWhatsApp', 'Notes'])).toEqual({ name: '\u200eWhatsApp' });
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

  it('stops at the turn budget', () => {
    expect(decide({ name: 'close_app' }, { ...INITIAL_POLICY, writesThisTurn: MAX_WRITES_PER_TURN }).allowed).toBe(false);
  });
});

function fakePort(): AppPort & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    open: async (said) => { calls.push(`open ${said}`); return { ok: true, name: 'Spotify' }; },
    quit: async (said) => { calls.push(`quit ${said}`); return { ok: false, reason: `Nothing called "${said}" is open.` }; },
    window: async (said, action) => { calls.push(`${action} ${said}`); return { ok: true, name: 'Godot' }; },
  };
}

describe('a window closed on an app that runs on', () => {
  it('is told as what happened, with no instruction in it', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    const port: AppPort = { ...fakePort(), window: async () => ({ ok: true, name: 'Discord', count: 1, running: true }) };
    const close = createAppTools({ port, gate }).find((t) => t.schema.name === 'close_window')!;
    const { content } = await close.run({ name: 'discord' });
    expect(content).toContain('Discord is still running, with no window open.');
    expect(content).not.toMatch(/close_app/);
  });

  it('never quits every app from an `all` the tool does not have', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    const quits: string[] = [];
    const port: AppPort = { ...fakePort(), openApps: async () => ['Notes', 'Safari'], quit: async (said) => { quits.push(said); return { ok: true, name: said }; } };
    const close = createAppTools({ port, gate }).find((t) => t.schema.name === 'close_app')!;
    const out = await close.run({ all: true });
    expect(out.isError).toBe(true);
    expect(quits).toEqual([]);
  });

  it('does not end her turn, so she sees it before she answers', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    const runsOn: AppPort = { ...fakePort(), window: async () => ({ ok: true, name: 'Discord', count: 1, running: true }) };
    const gone: AppPort = { ...fakePort(), window: async () => ({ ok: true, name: 'Notes', count: 1 }) };
    const close = (port: AppPort) => createAppTools({ port, gate }).find((t) => t.schema.name === 'close_window')!;
    expect((await close(runsOn).run({ name: 'discord' })).settled).toBeUndefined();
    expect((await close(gone).run({ name: 'notes' })).settled).toBe(true);
  });

  it('does not end her turn on bringing a window forward: typing or pasting there comes next (10 Dec 2026)', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    const port: AppPort = { ...fakePort(), window: async () => ({ ok: true, name: 'Claude', count: 1 }) };
    const out = await createAppTools({ port, gate }).find((t) => t.schema.name === 'switch_to_window')!.run({ name: 'claude' });
    expect(out.isError).toBeFalsy();
    expect(out.settled).toBeUndefined();
  });
});

describe('the tools', () => {
  it('are desktop tools that need the apps capability', () => {
    expect(DESKTOP_TOOLS.filter((t) => t.needs === 'apps').map((t) => t.schema.name)).toEqual(['open_app', 'close_app', 'minimize_window', 'maximize_window', 'close_window', 'switch_to_window', 'list_open_apps', 'find_files', 'open_folder', 'copy_to_clipboard', 'paste']);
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

  it('still work after the stop key: nothing stays stopped', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    gate.stop();
    const port = fakePort();
    const [open] = createAppTools({ port, gate });
    expect((await open!.run({ name: 'spotify' })).content).toBe('Spotify is open.');
    expect(port.calls).toEqual(['open spotify']);
  });

  it('settle a plain open, and leave "already open" for her to say', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    const port: AppPort = {
      open: async (said) => (said === 'spotify' ? { ok: true, name: 'Spotify', was: 'already-open' } : { ok: true, name: 'Terminal', was: 'new-window' }),
      quit: async () => ({ ok: true, name: 'Safari' }),
      window: async () => ({ ok: true, name: 'Godot' }),
    };
    const [open, quit] = createAppTools({ port, gate });
    // Unsettled, she opened a second Terminal window in most runs (12 December 2026).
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
    expect(receiptFor('close_app', false)).toEqual({ label: 'closed an app', struck: true });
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

describe('a set of apps in one call', () => {
  const OPEN = ['Finder', 'Terminal', 'Telegram', 'Google Chrome'];
  function desk(results: Record<string, AppOutcome> = {}): AppPort & { calls: string[] } {
    const calls: string[] = [];
    const answer = (verb: string, said: string, extra = ''): AppOutcome => {
      calls.push(`${verb} ${said}${extra}`);
      return results[said] ?? { ok: true, name: said, count: 2 };
    };
    return {
      calls,
      open: async (said) => answer('open', said),
      quit: async (said) => answer('quit', said),
      window: async (said, action, _approach, _title, all) => answer(action, said, all ? ' all' : ''),
      openApps: async () => [...OPEN],
    };
  }
  const stand = (port: AppPort) => {
    const real = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    const gate = { attempts: 0, attempt(action: Parameters<typeof real.attempt>[0]) { this.attempts++; return real.attempt(action); } };
    const tools = createAppTools({ port, gate });
    return { gate, run: (name: string, args: Record<string, unknown>) => tools.find((t) => t.schema.name === name)!.run(args) };
  };

  it('reads her argument as one app, several, or every open one', () => {
    expect(targetsOf('Spotify')).toEqual(['Spotify']);
    expect(targetsOf('Terminal, Notes')).toEqual(['Terminal', 'Notes']);
    expect(targetsOf('all')).toBe('all');
    expect(targetsOf(' Everything ')).toBe('all');
    // An app with "all" in its name is an app.
    expect(targetsOf('All-in-One Messenger')).toEqual(['All-in-One Messenger']);
  });

  it('closes every window of every open app for "all", as one write of the turn', async () => {
    const port = desk();
    const { gate, run } = stand(port);
    const out = await run('close_window', { name: 'all' });
    expect(port.calls).toEqual(['close Finder all', 'close Terminal all', 'close Telegram all', 'close Google Chrome all']);
    expect(out).toEqual({
      content: 'Asked to close: Finder (2 windows), Terminal (2 windows), Telegram (2 windows), Google Chrome (2 windows). If one has unsaved work it will ask them first.',
      settled: true,
    });
    // Four apps, one decision: the budget of five writes a turn is not spent on a single request.
    expect(gate.attempts).toBe(1);
  });

  it('reads "all" with no name as every app, which is how the small model says it', async () => {
    const port = desk();
    await stand(port).run('minimize_window', { all: true });
    expect(port.calls).toEqual(['minimize Finder all', 'minimize Terminal all', 'minimize Telegram all', 'minimize Google Chrome all']);
    // Without "all", a missing name is still a mistake she is told about.
    expect(await stand(desk()).run('close_window', {})).toMatchObject({ isError: true });
  });

  it('minimizes the ones she lists, which is how "everything except Chrome" is said', async () => {
    const port = desk();
    const out = await stand(port).run('minimize_window', { name: 'Finder, Terminal, Telegram' });
    expect(port.calls).toEqual(['minimize Finder all', 'minimize Terminal all', 'minimize Telegram all']);
    expect(out.content).toBe('Minimized: Finder (2 windows), Terminal (2 windows), Telegram (2 windows).');
  });

  it('tells her which worked and which did not, and leaves that for her to say', async () => {
    const port = desk({ Telegram: { ok: false, reason: 'The Telegram window would not close: it is busy.' } });
    const out = await stand(port).run('close_window', { name: 'Terminal, Telegram' });
    expect(out.content).toBe('Asked to close: Terminal (2 windows). If one has unsaved work it will ask them first. Could not close: Telegram (The Telegram window would not close: it is busy).');
    expect(out.isError).toBeUndefined();
    expect(out.settled).toBeUndefined();
  });

  it('does not count an app with no window as a failure of "all"', async () => {
    const port = desk({ Finder: { ok: false, idle: true, reason: 'Finder is open but has no window to close.' } });
    const out = await stand(port).run('close_window', { name: 'all' });
    expect(out.content).not.toMatch(/Could not/);
    expect(out.settled).toBe(true);
  });

  it('fails when nothing in the set worked, or there was nothing to do', async () => {
    const none = desk(Object.fromEntries(OPEN.map((n) => [n, { ok: false, idle: true, reason: 'no window' } as AppOutcome])));
    expect(await stand(none).run('minimize_window', { name: 'all' })).toEqual({ content: 'there was nothing to minimize: no app had a window for it', isError: true });
    const broken = desk({ Terminal: { ok: false, reason: 'no helper' }, Notes: { ok: false, reason: 'Nothing called "Notes" is open.' } });
    expect(await stand(broken).run('close_window', { name: 'Terminal, Notes' })).toMatchObject({ isError: true });
  });

  it('quits all but the Finder, opens several, and never opens "all"', async () => {
    const port = desk();
    const { run } = stand(port);
    expect((await run('close_app', { name: 'all' })).content).toBe('Asked to quit: Terminal, Telegram, Google Chrome. If one has unsaved work it will ask them first.');
    expect((await run('open_app', { name: 'Notes, Spotify' })).content).toBe('Opened: Notes, Spotify.');
    expect(await run('open_app', { name: 'all' })).toEqual({ content: 'say which apps to open', isError: true });
    expect(await run('maximize_window', { name: 'Terminal, Notes' })).toMatchObject({ isError: true });
  });

  it('says so when the open apps cannot be listed', async () => {
    const port: AppPort = { ...desk(), openApps: async () => [] };
    expect(await stand(port).run('close_window', { name: 'all' })).toMatchObject({ isError: true });
    expect(await stand(port).run('list_open_apps', {})).toEqual({ content: 'the open apps could not be listed', isError: true });
  });

  it('lists the open apps when she asks, without the gate', async () => {
    const port = desk();
    const s = stand(port);
    expect(await s.run('list_open_apps', {})).toEqual({ content: 'Open on their Mac: Finder, Terminal, Telegram, Google Chrome.' });
    expect(s.gate.attempts).toBe(0);
    expect(decide({ name: 'list_open_apps' }, { ...INITIAL_POLICY, writesThisTurn: MAX_WRITES_PER_TURN }).allowed).toBe(true);
  });

  it('words a set result by what was done', () => {
    expect(setText('minimize', [{ name: 'Notes', count: 1 }], [])).toBe('Minimized: Notes (1 window).');
    expect(setText('quit', [], [{ name: 'Notes', reason: 'Notes would not quit.' }])).toBe('Could not quit: Notes (Notes would not quit).');
  });
});

describe('arranging windows', () => {
  const win = (over: Partial<AppWindow>): AppWindow => ({
    id: 'el_1', title: 'main.tscn - MassivePoker - Godot Engine', frame: { x: 0, y: 30, width: 1440, height: 797 },
    minimized: false, fullScreen: false, main: true,
    closeButton: { x: 8, y: 36, width: 16, height: 16 },
    minimizeButton: { x: 31, y: 36, width: 16, height: 16 },
    zoomButton: { x: 54, y: 36, width: 16, height: 16 },
    ...over,
  });

  it('the three tools go through the gate without a card and are settled', async () => {
    let asked = 0;
    const gate = createGate({ allowedApps: () => [], confirm: async () => { asked++; return true; }, now: () => 0 });
    const port = fakePort();
    const tools = createAppTools({ port, gate });
    const byName = (n: string) => tools.find((t) => t.schema.name === n)!;
    expect(await byName('minimize_window').run({ name: 'godot' })).toEqual({ content: 'The Godot window is minimized.', settled: true });
    expect((await byName('maximize_window').run({ name: 'godot' })).content).toBe('The Godot window is full screen.');
    expect((await byName('close_window').run({ name: 'godot' })).content).toMatch(/asked to close/);
    expect(port.calls).toEqual(['minimize godot', 'maximize godot', 'close godot']);
    expect(asked).toBe(0);
  });

  it('picks the window by title, else the main one showing', () => {
    const a = win({ id: 'a', title: 'Project', main: false });
    const b = win({ id: 'b', title: 'Game', main: true, minimized: true });
    const c = win({ id: 'c', title: 'Docs', main: false });
    expect(chooseWindow([a, b, c])).toBe(a);
    expect(chooseWindow([a, b, c], 'game')).toBe(b);
    expect(chooseWindow([a], 'nope')).toEqual({ titles: ['Project'] });
    expect(chooseWindow([])).toBeNull();
  });

  it('flies to the button she presses, never above the screen', () => {
    expect(buttonSpot(win({}), 'minimize')).toEqual({ x: 39, y: 44 });
    expect(buttonSpot(win({}), 'close')).toEqual({ x: 16, y: 44 });
    const full = win({ frame: { x: 0, y: 0, width: 1440, height: 900 }, fullScreen: true, zoomButton: { x: 54, y: -24, width: 16, height: 16 } });
    expect(buttonSpot(full, 'maximize')).toEqual({ x: 62, y: 6 });
    expect(buttonSpot(win({ closeButton: null }), 'close')).toEqual({ x: 720, y: 42 });
  });

  function deskFor(windows: AppWindow[]) {
    const done: string[] = [];
    const desk: Desk = {
      dockItems: async () => [
        { title: 'Godot', frame: { x: 100, y: 860, width: 40, height: 40 } },
        { title: 'Applications', frame: { x: 600, y: 860, width: 40, height: 40 } },
      ],
      appWindows: async (pid, reach) => { done.push(`windows ${pid} ${reach}`); return windows; },
      windowAction: async (id, action) => { done.push(`${action} ${id}`); },
    };
    return { desk, done };
  }
  const running = JSON.stringify([{ name: 'Godot', pid: 36530 }]);

  it('flies to the minimize button, then minimizes, reaching other desktops', async () => {
    const { desk, done } = deskFor([win({})]);
    const port = createMacApps({ runner: { run: async () => ({ code: 0, stdout: running, stderr: '' }) }, desk, selfPid: 1, platform: 'darwin' });
    const flights: Array<{ x: number; y: number }> = [];
    const out = await port.window('godot', 'minimize', async (p) => { flights.push(p); done.push('flew'); });
    expect(out).toEqual({ ok: true, name: 'Godot', count: 1 });
    expect(flights).toEqual([{ x: 39, y: 44 }]);
    expect(done).toEqual(['windows 36530 true', 'flew', 'minimize el_1']);
  });

  it('switching brings that window forward, un-minimizing it, and picks it by title', async () => {
    const { desk, done } = deskFor([win({ id: 'a', title: 'Notes' }), win({ id: 'b', title: 'Shopping', minimized: true })]);
    const port = createMacApps({ runner: { run: async () => ({ code: 0, stdout: running, stderr: '' }) }, desk, selfPid: 1, platform: 'darwin' });
    expect(await port.window('godot', 'front', undefined, 'shopping')).toEqual({ ok: true, name: 'Godot', count: 1 });
    expect(done).toContain('restore b');
  });

  it('maximize is full screen; already there is said, not done', async () => {
    const { desk, done } = deskFor([win({ fullScreen: true })]);
    const port = createMacApps({ runner: { run: async () => ({ code: 0, stdout: running, stderr: '' }) }, desk, selfPid: 1, platform: 'darwin' });
    expect(await port.window('godot', 'maximize')).toEqual({ ok: false, reason: 'The Godot window is already full screen.' });
    expect(done).toEqual(['windows 36530 true']);
    const again = deskFor([win({})]);
    const port2 = createMacApps({ runner: { run: async () => ({ code: 0, stdout: running, stderr: '' }) }, desk: again.desk, selfPid: 1, platform: 'darwin' });
    await port2.window('godot', 'maximize');
    expect(again.done).toContain('fullscreen el_1');
  });

  it('minimizes every window when asked for all, flying to each, skipping ones already down', async () => {
    const two = [win({ id: 'a' }), win({ id: 'b', minimizeButton: { x: 500, y: 300, width: 16, height: 16 } }), win({ id: 'c', minimized: true })];
    const { desk, done } = deskFor(two);
    const port = createMacApps({ runner: { run: async () => ({ code: 0, stdout: running, stderr: '' }) }, desk, selfPid: 1, platform: 'darwin' });
    const flights: Array<{ x: number; y: number }> = [];
    expect(await port.window('godot', 'minimize', async (p) => { flights.push(p); }, undefined, true)).toEqual({ ok: true, name: 'Godot', count: 2 });
    expect(done.filter((d) => d.startsWith('minimize'))).toEqual(['minimize a', 'minimize b']);
    expect(flights).toEqual([{ x: 39, y: 44 }, { x: 508, y: 308 }]);
  });

  it('tells her how many it did', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    let got: unknown;
    const port: AppPort = { ...fakePort(), window: async (_s, _a, _ap, _t, all) => { got = all; return { ok: true, name: 'Terminal', count: 3 }; } };
    const min = createAppTools({ port, gate }).find((t) => t.schema.name === 'minimize_window')!;
    expect((await min.run({ name: 'terminal', all: true })).content).toBe('All 3 Terminal windows are minimized.');
    expect(got).toBe(true);
  });

  it('waits for what she is saying before it acts', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    const order: string[] = [];
    const port: AppPort = { ...fakePort(), window: async () => { order.push('acted'); return { ok: true, name: 'Terminal', count: 1 }; } };
    const min = createAppTools({ port, gate, before: async () => { await new Promise((r) => setTimeout(r, 5)); order.push('heard'); } })
      .find((t) => t.schema.name === 'minimize_window')!;
    await min.run({ name: 'terminal' });
    expect(order).toEqual(['heard', 'acted']);
  });

  it('says when the app has no window, or is not open', async () => {
    const { desk } = deskFor([]);
    const port = createMacApps({ runner: { run: async () => ({ code: 0, stdout: running, stderr: '' }) }, desk, selfPid: 1, platform: 'darwin' });
    expect(await port.window('godot', 'close')).toEqual({ ok: false, reason: 'Godot is open but has no window to close.' });
    expect((await port.window('blender', 'close')).ok).toBe(false);
  });

  it('flies to the Dock icon before opening, or to Applications when it is not there', async () => {
    const { desk } = deskFor([]);
    const flights: Array<{ x: number; y: number }> = [];
    const port = createMacApps({
      runner: { run: async () => ({ code: 0, stdout: '[]', stderr: '' }) },
      list: async (dir) => (dir === '/Applications' ? ['Godot.app', 'Spotify.app'] : []),
      desk, selfPid: 1, platform: 'darwin',
    });
    await port.open('godot', async (p) => { flights.push(p); });
    await port.open('spotify', async (p) => { flights.push(p); });
    expect(flights).toEqual([{ x: 120, y: 880 }, { x: 620, y: 880 }]);
  });
});

describe('the list of open apps', () => {
  it('compares the bridge\'s string enums as numbers', () => {
    expect(LIST_RUNNING).toContain('Number(a.activationPolicy) !== 0');
    expect(LIST_RUNNING).toContain('pid: Number(a.processIdentifier)');
  });
});

describe('taking one of several (Courage and Power)', () => {
  it('takes none unless Courage is High, the closest at Power High, any at Power Low', async () => {
    const { closestFirst, takeOne } = await import('../src/shared/apps.js');
    const ranked = closestFirst('code', ['Xcode', 'Visual Studio Code', 'Code']);
    expect(ranked[0]).toBe('Code');
    expect(takeOne(ranked, undefined)).toBeNull();
    expect(takeOne(ranked, { courage: false, power: true })).toBeNull();
    expect(takeOne(ranked, { courage: true, power: true })).toBe('Code');
    expect(takeOne(ranked, { courage: true, power: false }, () => 0.99)).toBe(ranked[2]);
  });
});

describe('bringing an app forward before a click', () => {
  const runner = (regular: string) => {
    const ran: Array<[string, readonly string[]]> = [];
    return {
      ran,
      runner: { run: async (cmd: string, args: readonly string[]) => { ran.push([cmd, args]); return { code: 0, stdout: args.includes(IS_REGULAR) ? regular : '', stderr: '' }; } },
    };
  };

  it('activates a regular app', async () => {
    const { ran, runner: r } = runner('yes\n');
    await bringAppForward(r, 'com.tinyspeck.slackmacgap');
    expect(ran.at(-1)).toEqual(['open', ['-b', 'com.tinyspeck.slackmacgap']]);
  });

  it('leaves the Dock and menu bar apps alone, which would open a window of their own', async () => {
    const { ran, runner: r } = runner('no\n');
    await bringAppForward(r, 'io.tailscale.ipn.macsys');
    expect(ran.some(([cmd]) => cmd === 'open')).toBe(false);
  });
});

describe('opening a chat inside the app', () => {
  const items = [
    { id: 'e1', label: 'window title "WhatsApp"' },
    { id: 'e2', label: 'text field "Search"' },
    { id: 'e3', label: 'cell "Sam"' },
    { id: 'e4', label: 'cell "Mum"' },
    { id: 'e5', label: 'cell "Mumford fans"' },
    { id: 'e6', label: 'cell "Paul Growcoot"' },
  ];

  it('picks the one item that shows the name, exact before whole words', () => {
    expect(pickItem(items, 'mum')).toEqual({ id: 'e4' });
    expect(pickItem(items, 'Paul growcoot')).toEqual({ id: 'e6' });
    expect(pickItem(items, 'growcoot')).toEqual({ id: 'e6' });
  });

  it('does not guess between two, nor click a title, a field or nothing', () => {
    expect(pickItem([...items, { id: 'e7', label: 'text "Mum"' }], 'Mum')).toEqual({ several: ['e4', 'e7'] });
    expect(pickItem(items, 'WhatsApp')).toBeNull();
    expect(pickItem(items, 'Search')).toBeNull();
    expect(pickItem(items, 'Dad')).toBeNull();
    expect(pickItem([{ id: 'e1', label: 'cell "Mum"', secure: true }], 'Mum')).toBeNull();
  });

  it('opens the app, then is told what the click did', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    const asked: string[] = [];
    const [open] = createAppTools({
      port: fakePort(),
      gate,
      openChat: async (app, words) => { asked.push(`${app}: ${words}`); return { content: 'Clicked e4, the cell "Mum".', settled: true }; },
    });
    const out = await open!.run({ name: 'Spotify', chat: 'Mum' });
    expect(asked).toEqual(['Spotify: Mum']);
    expect(out).toEqual({ content: 'Spotify is open. Clicked e4, the cell "Mum".', settled: true });
  });

  it('is a miss when the chat asked for did not open, though the app did (16 Dec 2026)', async () => {
    const gate = createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 });
    const [open] = createAppTools({ port: fakePort(), gate, openChat: async () => { throw new Error('the helper is not running'); } });
    const out = await open!.run({ name: 'Spotify', chat: 'Mum' });
    expect(out.isError).toBe(true);
    expect(out.settled).toBeUndefined();
    expect(out.content).toBe('Spotify is open. the helper is not running');
  });
});
