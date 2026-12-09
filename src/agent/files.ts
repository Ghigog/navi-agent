/**
 * Finding files and folders, opening them, and moving text through the clipboard.
 *
 * Four general verbs rather than one tool per wish. "Copy the path of my taxes folder" is
 * `find_files` then `copy_to_clipboard`; "open my downloads" is `open_folder` by name, or `find_files` then `open_folder`;
 * "copy this into Notes" is `look`, `copy_to_clipboard`, `switch_to_window`, `paste`. Nothing here
 * reads what the user typed: she picks the verbs.
 *
 * Every call goes through the gate, so the kill switch stops them and the audit log has them.
 * `find_files` is a read. The rest are app-level writes (`shared/policy.ts`, APP_ACTIONS): no
 * card, counted against the turn. A paste is the one that lands inside an app, so it tells the gate
 * which app is in front and whether the focus is a password field, read from macOS here and never
 * taken from her arguments, and the gate refuses it in a denied app or a secure field.
 *
 * Runs on the desktop (ADR 0002 § 5): core offers the schemas, `main/tool-host.ts` runs them, and
 * `main/files.ts` is the Mac half.
 */

import type { Action } from '../shared/policy.js';
import type { AppInfo } from '../shared/ui-protocol.js';
import type { Tool, ToolResult } from './tools.js';

export const FIND_FILES = 'find_files';
export const OPEN_PATH = 'open_folder';
export const COPY_TO_CLIPBOARD = 'copy_to_clipboard';
export const PASTE = 'paste';
export const FILE_TOOLS: readonly string[] = [FIND_FILES, OPEN_PATH, COPY_TO_CLIPBOARD, PASTE];
/** The ones that change something, and so are announced and earn a receipt. */
export const FILE_WRITES: readonly string[] = [OPEN_PATH, COPY_TO_CLIPBOARD, PASTE];

export const FIND_KINDS = ['folder', 'file', 'any'] as const;
export type FindKind = (typeof FIND_KINDS)[number];

/** The most paths she is shown from one search. */
export const MAX_FOUND = 8;

export interface Found {
  path: string;
  folder: boolean;
}

export type Opened = { ok: true; path: string; folder: boolean; revealed?: boolean } | { ok: false; reason: string };

export interface FilesPort {
  /** Files and folders in their home folder whose name has these words, best first. */
  find(name: string, kind: FindKind): Promise<Found[]>;
  /** A folder in Finder, a file in its usual app. */
  open(path: string): Promise<Opened>;
  copy(text: string): Promise<void>;
  /** ⌘V into whatever has focus. */
  paste(): Promise<void>;
  /** What a paste would land in, asked of macOS just before it. */
  focus(): Promise<{ app: AppInfo | null; secure: boolean }>;
}

/** The part of `main/gate.ts`'s `Gate` these need, duck-typed as in `agent/ui.ts`. */
export interface FileGate {
  attempt(action: Action): Promise<{ proceed: boolean; decision: { reason: string } }>;
}

export interface FileToolsDeps {
  port: FilesPort;
  gate: FileGate;
  /** Brings an app's window to the front (`switch_to_window`'s port), for a paste into a named app. */
  front?(app: string): Promise<{ ok: true; name: string } | { ok: false; reason: string }>;
  /** As in `agent/apps.ts`: awaited after the gate's yes, so what she said comes first. */
  before?(): Promise<void>;
}

/** What she is told after a search. Paths only: what is inside a file is never read here. */
export function foundText(name: string, kind: FindKind, found: readonly Found[]): string {
  const what = kind === 'folder' ? 'folder' : kind === 'file' ? 'file' : 'file or folder';
  if (found.length === 0) return `No ${what} in their home folder has "${name}" in its name.`;
  const lines = found.slice(0, MAX_FOUND).map((f) => `- ${f.path}${f.folder ? '/' : ''}`);
  return [`Found ${found.length === 1 ? 'one' : found.length}, best first:`, ...lines].join('\n');
}

/** What she may hand over: a name to find, or a path ("~/Downloads" is their home's Downloads). */
export const pathArg = { type: 'string', description: 'Its name as they said it ("Documents"), or its full path.' };

const str = (args: Record<string, unknown>, key: string): string => (typeof args[key] === 'string' ? (args[key] as string).trim() : '');

export function createFileTools(deps: FileToolsDeps): Tool[] {
  const gated = async (action: Action, act: () => Promise<ToolResult>): Promise<ToolResult> => {
    const g = await deps.gate.attempt(action);
    if (!g.proceed) return { content: g.decision.reason, isError: true };
    try {
      return await act();
    } catch (err) {
      return { content: err instanceof Error ? err.message : String(err), isError: true };
    }
  };

  /** Pastes the clipboard into `into`, brought to the front first, or into the window in front when empty. */
  const pasteInto = async (into: string): Promise<ToolResult> => {
    if (into !== '') {
      if (!deps.front) return { content: 'switch_to_window first, then paste', isError: true };
      const g = await deps.gate.attempt({ name: 'switch_to_window', detail: into, args: { name: into } });
      if (!g.proceed) return { content: g.decision.reason, isError: true };
      const out = await deps.front(into).catch((err: unknown) => ({ ok: false as const, reason: err instanceof Error ? err.message : String(err) }));
      if (!out.ok) return { content: out.reason, isError: true };
    }
    // Asked of macOS, never of her: the gate decides on what is really in front.
    const focus = await deps.port.focus().catch(() => ({ app: null, secure: false }));
    const action: Action = { name: PASTE, secureField: focus.secure, ...(focus.app ? { app: focus.app.bundleId, detail: focus.app.name } : {}) };
    return gated(action, async () => {
      await deps.before?.().catch(() => undefined);
      await deps.port.paste();
      return { content: `Pasted${focus.app ? ` into ${focus.app.name}` : ''}.`, settled: true };
    });
  };

  return [
    {
      schema: {
        name: FIND_FILES,
        description: 'Find a folder or file on their Mac by name, to open it or copy its path.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Words from its name, e.g. "taxes" or "Downloads".' },
            kind: { type: 'string', enum: [...FIND_KINDS], description: 'What to look for. Default "any".' } as { type: string; description: string },
          },
          required: ['name'],
        },
      },
      run: (args) => {
        const name = str(args, 'name');
        const kind = (FIND_KINDS as readonly string[]).includes(str(args, 'kind')) ? (str(args, 'kind') as FindKind) : 'any';
        if (name === '') return Promise.resolve({ content: 'the "name" field is missing', isError: true });
        return gated({ name: FIND_FILES, detail: name }, async () => ({ content: foundText(name, kind, await deps.port.find(name, kind)) }));
      },
    },
    {
      schema: {
        name: OPEN_PATH,
        description: 'Open a folder in Finder, or a file in its usual app, e.g. "open my Documents folder".',
        parameters: { type: 'object', properties: { path: pathArg }, required: ['path'] },
      },
      run: (args) => {
        const path = str(args, 'path');
        if (path === '') return Promise.resolve({ content: 'the "path" field is missing', isError: true });
        return gated({ name: OPEN_PATH, detail: path, args: { path } }, async () => {
          await deps.before?.().catch(() => undefined);
          const out = await deps.port.open(path);
          if (!out.ok) return { content: out.reason, isError: true };
          if (out.revealed) return { content: `${out.path} is a program, so it was shown in Finder rather than run.` };
          return { content: `${out.path} is open${out.folder ? ' in Finder' : ''}.`, settled: true };
        });
      },
      changes: () => true,
    },
    {
      schema: {
        name: COPY_TO_CLIPBOARD,
        description: 'Copy text to their clipboard, ready to paste: a path, or words you read on screen. With "paste_into", it is pasted there too.',
        parameters: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'Exactly what to copy.' },
            paste_into: { type: 'string', description: 'An app to paste it into as well, when they asked for that, e.g. "Claude".' },
          },
          required: ['text'],
        },
      },
      run: (args) => {
        // Trailing line breaks dropped: pasted into anything that runs a line, a break presses Return.
        const text = typeof args['text'] === 'string' ? args['text'].replace(/[\r\n]+$/, '') : '';
        if (text.trim() === '') return Promise.resolve({ content: 'there is no text to copy', isError: true });
        return gated({ name: COPY_TO_CLIPBOARD, detail: `${text.length} characters` }, async () => {
          await deps.port.copy(text);
          // Not settled: a copy is often a step toward a paste, and a settled result would end
          // the turn there (9 Dec 2026: "copy it from WhatsApp and paste it into Claude" stopped
          // at the copy). She is asked again, and pastes or says it is copied.
          return { content: 'It is on their clipboard. Paste it now if they asked you to.' };
        }).then(async (copied) => {
          // Copying and pasting in one call: told to copy from one app into another, she copied and
          // then stopped, 3 times in 4. An argument on the tool she already calls carries it.
          const into = str(args, 'paste_into');
          if (copied.isError === true || into === '') return copied;
          return pasteInto(into);
        });
      },
      changes: () => true,
    },
    {
      schema: {
        name: PASTE,
        description: 'Paste the clipboard into another app, e.g. "paste it into Notes". Not save_note.',
        parameters: { type: 'object', properties: { app: { type: 'string', description: 'The app to paste into. Empty: the window in front.' } }, required: [] },
      },
      run: (args) => pasteInto(str(args, 'app')),
      changes: () => true,
    },
  ];
}
