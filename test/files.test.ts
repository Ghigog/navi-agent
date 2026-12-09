import { describe, expect, it } from 'vitest';
import { createAppTools, type AppPort } from '../src/agent/apps.js';
import { createFileTools, foundText, type FilesPort } from '../src/agent/files.js';
import { createGate } from '../src/main/gate.js';
import { createMacFiles, isNoise, isProgram, rank, spotlightQuery } from '../src/main/files.js';
import type { RunResult } from '../src/main/voice.js';
import { decide, INITIAL_POLICY } from '../src/shared/policy.js';
import type { AppInfo } from '../src/shared/ui-protocol.js';

const NOTES: AppInfo = { bundleId: 'com.apple.Notes', name: 'Notes' };
const TERMINAL: AppInfo = { bundleId: 'com.1password.1password', name: '1Password' };

describe('the policy for files and the clipboard', () => {
  it('finding is a read', () => {
    expect(decide({ name: 'find_files' }, INITIAL_POLICY)).toMatchObject({ tier: 'read', allowed: true });
  });

  it('opening, copying and switching need no card or allowlist', () => {
    for (const name of ['open_folder', 'copy_to_clipboard', 'switch_to_window']) {
      expect(decide({ name }, INITIAL_POLICY)).toMatchObject({ tier: 'write', allowed: true });
    }
  });

  it('a paste needs no card in an ordinary app, and is refused in a denied app or a password field', () => {
    expect(decide({ name: 'paste', app: NOTES.bundleId }, INITIAL_POLICY)).toMatchObject({ allowed: true });
    expect(decide({ name: 'paste', app: TERMINAL.bundleId }, INITIAL_POLICY)).toMatchObject({ tier: 'forbidden', allowed: false, confirmable: false });
    expect(decide({ name: 'paste', app: NOTES.bundleId, secureField: true }, INITIAL_POLICY)).toMatchObject({ tier: 'forbidden', allowed: false });
  });
});

function fakeFiles(focus: { app: AppInfo | null; secure: boolean } = { app: NOTES, secure: false }): FilesPort & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    find: async (name, kind) => { calls.push(`find ${name} ${kind}`); return [{ path: '/Users/me/Taxes', folder: true }]; },
    open: async (path) => { calls.push(`open ${path}`); return { ok: true, path, folder: true }; },
    copy: async (text) => { calls.push(`copy ${JSON.stringify(text)}`); },
    paste: async () => { calls.push('paste'); },
    focus: async () => focus,
  };
}
const gate = () => createGate({ allowedApps: () => [], confirm: async () => { throw new Error('no card expected'); }, now: () => 0 });

describe('the file tools', () => {
  it('find, open, copy and paste without a card', async () => {
    const port = fakeFiles();
    const [find, open, copy, paste] = createFileTools({ port, gate: gate() });
    expect((await find!.run({ name: 'taxes', kind: 'folder' })).content).toContain('/Users/me/Taxes/');
    expect((await open!.run({ path: '/Users/me/Taxes' })).content).toBe('/Users/me/Taxes is open in Finder.');
    // Not settled: she is asked again, so a paste can follow the copy in the same turn.
    expect((await copy!.run({ text: '/Users/me/Taxes\n' })).settled).toBeUndefined();
    expect((await paste!.run({})).content).toBe('Pasted into Notes.');
    // The trailing line break is dropped, so a paste never presses Return.
    expect(port.calls).toEqual(['find taxes folder', 'open /Users/me/Taxes', 'copy "/Users/me/Taxes"', 'paste']);
  });

  it('pastes into a named app by bringing it forward first, then checking what is in front', async () => {
    const order: string[] = [];
    const port = fakeFiles();
    const focus = port.focus;
    port.focus = async () => { order.push('focus'); return focus(); };
    const [, , , paste] = createFileTools({ port, gate: gate(), front: async (app) => { order.push(`front ${app}`); return { ok: true, name: 'Notes' }; } });
    expect((await paste!.run({ app: 'notes' })).content).toBe('Pasted into Notes.');
    expect(order).toEqual(['front notes', 'focus']);
    expect(port.calls).toEqual(['paste']);
  });

  it('copies and pastes into another app in one call', async () => {
    const port = fakeFiles();
    const fronted: string[] = [];
    const [, , copy] = createFileTools({ port, gate: gate(), front: async (name: string) => { fronted.push(name); return { ok: true as const, name }; } } as never);
    const out = await copy!.run({ text: 'Are we still on for Friday?', paste_into: 'Claude' });
    expect(out.isError).toBeUndefined();
    expect(fronted).toEqual(['Claude']);
    expect(port.calls).toEqual(['copy "Are we still on for Friday?"', 'paste']);
  });

  it('never pastes into a password manager or a password field', async () => {
    for (const focus of [{ app: TERMINAL, secure: false }, { app: NOTES, secure: true }]) {
      const port = fakeFiles(focus);
      const [, , , paste] = createFileTools({ port, gate: gate() });
      expect((await paste!.run({})).isError).toBe(true);
      expect(port.calls).toEqual([]);
    }
  });

  it('stop with the kill switch', async () => {
    const g = gate();
    g.halt();
    const port = fakeFiles();
    const [find, , copy] = createFileTools({ port, gate: g });
    expect((await find!.run({ name: 'taxes' })).isError).toBe(true);
    expect((await copy!.run({ text: 'x' })).isError).toBe(true);
    expect(port.calls).toEqual([]);
  });

  it('says plainly when nothing was found', () => {
    expect(foundText('taxes', 'folder', [])).toBe('No folder in their home folder has "taxes" in its name.');
  });
});

describe('switching to a window', () => {
  it('brings one window forward and refuses a set', async () => {
    const calls: string[] = [];
    const port: AppPort = {
      open: async () => ({ ok: true, name: 'x' }),
      quit: async () => ({ ok: true, name: 'x' }),
      window: async (said, action, _a, title) => { calls.push(`${action} ${said} ${title ?? ''}`.trim()); return { ok: true, name: 'Notes', count: 1 }; },
    };
    const tools = createAppTools({ port, gate: gate() });
    const sw = tools.find((t) => t.schema.name === 'switch_to_window')!;
    expect((await sw.run({ name: 'notes', title: 'Shopping' })).content).toBe('The Notes window is in front now.');
    expect((await sw.run({ name: 'Notes, Safari' })).isError).toBe(true);
    expect(calls).toEqual(['front notes Shopping']);
  });
});

describe('the Mac half', () => {
  it('asks Spotlight for every word of the name, folders only when asked', () => {
    expect(spotlightQuery('tax 2025', 'folder')).toBe('kMDItemFSName == "*tax*"cd && kMDItemFSName == "*2025*"cd && kMDItemContentType == "public.folder"');
    expect(spotlightQuery('a"b*', 'any')).toBe('kMDItemFSName == "*a\\"b\\**"cd');
  });

  it('leaves out hidden, Library, dependency and bundle paths', () => {
    const home = '/Users/me';
    expect(isNoise('/Users/me/Library/Caches/taxes', home)).toBe(true);
    expect(isNoise('/Users/me/.Trash/taxes', home)).toBe(true);
    expect(isNoise('/Users/me/code/x/node_modules/taxes', home)).toBe(true);
    expect(isNoise('/Users/me/Apps/Taxes.app/Contents', home)).toBe(true);
    expect(isNoise('/Users/me/Documents/Taxes', home)).toBe(false);
  });

  it('ranks the exact name first, then the shallowest', () => {
    expect(rank(['/Users/me/old/downloads-backup', '/Users/me/a/b/Downloads', '/Users/me/Downloads'], 'downloads'))
      .toEqual(['/Users/me/Downloads', '/Users/me/a/b/Downloads', '/Users/me/old/downloads-backup']);
  });

  it('knows a program from a document', () => {
    expect(isProgram('/Users/me/Downloads/install.command')).toBe(true);
    expect(isProgram('/Applications/Notes.app/')).toBe(true);
    expect(isProgram('/Users/me/notes.txt')).toBe(false);
  });

  const ok = (stdout = ''): RunResult => ({ code: 0, stdout, stderr: '' });
  function mac(stdout: string, folders: Record<string, boolean>) {
    const ran: Array<[string, readonly string[]]> = [];
    const port = createMacFiles({
      runner: { run: async (cmd, args) => { ran.push([cmd, args]); return ok(stdout); } },
      writeClipboard: () => undefined,
      pasteKey: async () => undefined,
      focus: async () => ({ app: null, secure: false }),
      home: '/Users/me',
      platform: 'darwin',
      isFolder: async (p) => folders[p] ?? null,
      list: async () => ['Downloads', 'Desktop', '.ssh'],
    });
    return { port, ran };
  }

  it('finds in their home folder, its top level included, best first', async () => {
    const { port, ran } = mac('/Users/me/Library/Downloads\n/Users/me/old/downloads-backup\n', {
      '/Users/me/Downloads': true, '/Users/me/old/downloads-backup': true,
    });
    expect(await port.find('downloads', 'folder')).toEqual([
      { path: '/Users/me/Downloads', folder: true },
      { path: '/Users/me/old/downloads-backup', folder: true },
    ]);
    expect(ran[0]![0]).toBe('mdfind');
    expect(ran[0]![1].slice(0, 2)).toEqual(['-onlyin', '/Users/me']);
  });

  it('opens a folder, and shows a program rather than running it', async () => {
    const { port, ran } = mac('', { '/Users/me/Downloads': true, '/Users/me/Downloads/x.command': false });
    expect(await port.open('~/Downloads')).toEqual({ ok: true, path: '/Users/me/Downloads', folder: true });
    expect(await port.open('/Users/me/Downloads/x.command')).toMatchObject({ ok: true, revealed: true });
    expect(ran).toEqual([['open', ['/Users/me/Downloads']], ['open', ['-R', '/Users/me/Downloads/x.command']]]);
    expect((await port.open('/nowhere')).ok).toBe(false);
  });

  it('opens by name: the one called that, else the only fit, else asks', async () => {
    const one = mac('/Users/me/Work/Downloads\n', { '/Users/me/Downloads': true, '/Users/me/Work/Downloads': true });
    expect(await one.port.open('my Downloads folder')).toEqual({ ok: true, path: '/Users/me/Downloads', folder: true });
    const two = mac('/Users/me/a/Desktop stuff\n/Users/me/b/Desktop old\n', { '/Users/me/a/Desktop stuff': true, '/Users/me/b/Desktop old': true, '/Users/me/Desktop': true });
    expect(await two.port.open('desktop')).toEqual({ ok: true, path: '/Users/me/Desktop', folder: true });
    const many = mac('/Users/me/a/taxes 2024\n/Users/me/b/taxes 2025\n', { '/Users/me/a/taxes 2024': true, '/Users/me/b/taxes 2025': true });
    expect(await many.port.open('taxes')).toMatchObject({ ok: false, reason: expect.stringContaining('Several fit') });
    expect((await many.port.open('zzqx')).ok).toBe(false);
  });
});
