/**
 * The Mac half of `agent/files.ts`. Electron-free: the runner, the file system calls, the clipboard
 * and the keystroke are passed in, so a test drives it with fakes.
 *
 * Finding is Spotlight (`mdfind -onlyin` their home folder) on the item's name, each word anywhere
 * in it, ignoring case and accents, plus the home folder's own top level, which is where most
 * "my downloads" asks end and which Spotlight sometimes leaves out. Hidden folders, `~/Library`,
 * `node_modules` and the insides of app bundles are left out: they are not what anyone means.
 *
 * Opening takes a path, or a name it finds the same way (the only match, or the one called exactly
 * that). It is `open`, which is what a double-click does: a folder in Finder, a document in its usual
 * app. A program (an app, a script, an installer) is shown in Finder instead of run, so a path read
 * off a web page can never start one.
 */

import { takeOne, type Sure } from '../shared/apps.js';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, normalize } from 'node:path';
import type { FilesPort, FindKind, Found, Opened } from '../agent/files.js';
import { MAX_FOUND } from '../agent/files.js';
import type { AppInfo } from '../shared/ui-protocol.js';
import type { Runner } from './voice.js';

/** What `open` would run rather than show. These are revealed in Finder instead. */
export const PROGRAM_EXTENSIONS: readonly string[] = [
  '.app', '.command', '.sh', '.zsh', '.bash', '.tool', '.terminal', '.pkg', '.mpkg', '.workflow',
  '.scpt', '.scptd', '.applescript', '.jar', '.action', '.prefpane', '.webloc', '.inetloc', '.fileloc',
];

export const isProgram = (path: string): boolean => {
  const lower = path.toLowerCase().replace(/\/+$/, '');
  return PROGRAM_EXTENSIONS.some((e) => lower.endsWith(e));
};

/** A word as it goes inside an mdfind string: quotes, backslashes and wildcards taken literally. */
const quoted = (word: string): string => word.replace(/[\\"*?]/g, (c) => `\\${c}`);

/** The Spotlight query for a name, every word somewhere in it. */
export function spotlightQuery(name: string, kind: FindKind): string {
  const words = name.split(/\s+/).filter((w) => w !== '');
  const parts = words.map((w) => `kMDItemFSName == "*${quoted(w)}*"cd`);
  if (kind === 'folder') parts.push('kMDItemContentType == "public.folder"');
  if (kind === 'file') parts.push('kMDItemContentType != "public.folder"');
  return parts.join(' && ');
}

/** Whether a path is somewhere nobody means: hidden, Library, dependencies, inside a bundle. */
export function isNoise(path: string, home: string): boolean {
  const rel = path.startsWith(`${home}/`) ? path.slice(home.length + 1) : path;
  const segments = rel.split('/');
  if (segments[0] === 'Library') return true;
  if (segments.some((s) => s.startsWith('.') || s === 'node_modules')) return true;
  // Inside an app or package bundle, not the bundle itself.
  return segments.slice(0, -1).some((s) => /\.(app|bundle|framework|pkg|photoslibrary)$/i.test(s));
}

/**
 * Best first: the name exactly what they said, then starting with it, then the shallowest, then the
 * shortest. "downloads" is ~/Downloads before ~/Projects/old/downloads-backup.
 */
export function rank(paths: readonly string[], name: string): string[] {
  const want = name.trim().toLowerCase();
  const score = (p: string): number => {
    const base = basename(p).toLowerCase().replace(/\.[^.]+$/, '');
    const full = basename(p).toLowerCase();
    return base === want || full === want ? 0 : full.startsWith(want) ? 1 : 2;
  };
  return [...new Set(paths)].sort((a, b) =>
    score(a) - score(b) || a.split('/').length - b.split('/').length || a.length - b.length || a.localeCompare(b));
}

/** Whether a name has every word they said, ignoring case. */
const hasWords = (entry: string, name: string): boolean => {
  const lower = entry.toLowerCase();
  return name.toLowerCase().split(/\s+/).filter((w) => w !== '').every((w) => lower.includes(w));
};

export interface MacFilesDeps {
  /** How sure she is right now, for when several files fit what they said (`takeOne`). */
  sure?(): Sure;
  runner: Runner;
  /** Electron's `clipboard.writeText`. */
  writeClipboard(text: string): void;
  /** ⌘V, through the helper. */
  pasteKey(): Promise<void>;
  /** What has keyboard focus, through the helper. */
  focus(): Promise<{ app: AppInfo | null; secure: boolean }>;
  home?: string;
  platform?: NodeJS.Platform;
  isFolder?(path: string): Promise<boolean | null>;
  list?(dir: string): Promise<string[]>;
}

export function createMacFiles(deps: MacFilesDeps): FilesPort {
  const home = deps.home ?? homedir();
  const mac = (deps.platform ?? process.platform) === 'darwin';
  const isFolder = deps.isFolder ?? ((p: string) => stat(p).then((s) => s.isDirectory(), () => null));
  const list = deps.list ?? ((dir: string) => readdir(dir).catch(() => [] as string[]));

  /** "~/Downloads" and "~" are their home; anything else must already be a full path. */
  const resolve = (said: string): string | null => {
    const p = said === '~' ? home : said.startsWith('~/') ? join(home, said.slice(2)) : said;
    return isAbsolute(p) ? normalize(p) : null;
  };

  /** A name as she may say it: "my Documents folder" is Documents. */
  const bare = (said: string): string => said.trim().replace(/^(my|the)\s+/i, '').replace(/\s+(folder|directory|file)$/i, '').trim();

  const port: FilesPort = {
    async find(name, kind) {
      if (!mac) throw new Error('Finding files only works on a Mac.');
      const r = await deps.runner.run('mdfind', ['-onlyin', home, spotlightQuery(name, kind)]);
      if (r.code !== 0) throw new Error(`Spotlight did not answer: ${r.stderr.trim() || `exit ${r.code}`}`);
      const top = (await list(home)).filter((e) => !e.startsWith('.') && hasWords(e, name)).map((e) => join(home, e));
      const paths = rank([...top, ...r.stdout.split('\n').map((l) => l.trim()).filter((l) => l !== '')]
        .filter((p) => !isNoise(p, home)), name);

      const found: Found[] = [];
      for (const path of paths) {
        if (found.length >= MAX_FOUND) break;
        const folder = await isFolder(path);
        if (folder === null) continue;
        if (kind === 'folder' && !folder) continue;
        if (kind === 'file' && folder) continue;
        found.push({ path, folder });
      }
      return found;
    },

    async open(said): Promise<Opened> {
      if (!mac) return { ok: false, reason: 'Opening files only works on a Mac.' };
      let path = resolve(said);
      if (path === null) {
        // A name: the one thing in their home folder called that, else the only one that fits.
        const name = bare(said);
        const found = name === '' ? [] : await port.find(name, 'any');
        if (found.length === 0) return { ok: false, reason: `Nothing in their home folder is called "${name || said}".` };
        const exact = found.filter((f) => basename(f.path).toLowerCase() === name.toLowerCase());
        // Several called exactly that: the shallowest, when it is the only one that shallow ("my
        // Downloads" is ~/Downloads, not ~/Work/Downloads).
        const depth = (f: Found): number => f.path.split('/').length;
        const shallowest = exact.length > 1 && depth(exact[0]!) < depth(exact[1]!) ? exact[0]! : null;
        const pick = exact.length === 1 ? exact[0]! : shallowest ?? (exact.length === 0 && found.length === 1 ? found[0]! : null);
        // Several fit: sure enough, she takes one herself (`takeOne`); otherwise she is handed the list.
        const chosen = pick ?? takeOne(found, deps.sure?.());
        if (chosen === null) return { ok: false, reason: `Several fit: ${found.map((f) => f.path).join(', ')}` };
        path = chosen.path;
      }
      const folder = await isFolder(path);
      if (folder === null) return { ok: false, reason: `Nothing is at ${path}.` };
      if (isProgram(path)) {
        const r = await deps.runner.run('open', ['-R', path]);
        return r.code === 0 ? { ok: true, path, folder, revealed: true } : { ok: false, reason: `It would not open: ${r.stderr.trim()}` };
      }
      const r = await deps.runner.run('open', [path]);
      return r.code === 0 ? { ok: true, path, folder } : { ok: false, reason: `It would not open: ${r.stderr.trim() || `exit ${r.code}`}` };
    },

    async copy(text) {
      deps.writeClipboard(text);
    },

    paste: () => deps.pasteKey(),
    focus: () => deps.focus(),
  };
  return port;
}
