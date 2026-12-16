/**
 * Talking to `navi-helper` (NAV-90).
 *
 * The helper is spawned as a direct child process and speaks newline-delimited JSON over its own
 * stdin/stdout — no socket, so there is nothing for a stray local process to connect to and
 * nothing to authenticate. Requests are correlated to responses by `id`; `call()` is the only
 * thing in this file that knows that.
 *
 * Binary resolution mirrors `exec.ts`'s `binDir()` exactly, because it is the same problem: the
 * binary lives in the repository's own `bin/` when running from source, and beside the app under
 * `resources/bin/` once packaged.
 *
 * A crashed or missing helper fails every in-flight and future call rather than leaving a caller
 * hanging — `main/index.ts` surfaces that through the same `chat:event` error channel every other
 * missing-permission or missing-binary problem already uses.
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { UiPort } from '../agent/ui.js';
import type { AppWindow } from './apps.js';
import { binDir } from './exec.js';
import {
  encodeRequest,
  HelperOpError,
  parseEventLine,
  parseShowLine,
  type ShownStep,
  parseResponseLine,
  type AppInfo,
  type KeyEventKind,
  type Frame,
  type UiNode,
  type UiRole,
} from '../shared/ui-protocol.js';

export function helperBinaryPath(): string {
  return join(binDir(), 'navi-helper');
}

// MARK: - reading the screen (NAV-159)
//
// Every frame here is in global screen points with a top-left origin, the space `point_to` flies in.
// The one exception is `ocr` on an image file with no `frame`, which says so in `space`.
//
// Both results are validated rather than cast: this text ends up in a prompt, and a shape that is
// wrong has to fail loudly here instead of arriving as `undefined` in front of the model.

const frameSchema = z.object({ x: z.number(), y: z.number(), width: z.number().min(0), height: z.number().min(0) });

const labelledRole = z.enum([
  'button', 'link', 'checkbox', 'radio', 'menu', 'menuItem', 'tab', 'text', 'textField',
  'image', 'list', 'row', 'group', 'window', 'scrollArea', 'slider', 'dialog', 'sheet', 'other',
] as const satisfies readonly Exclude<UiRole, 'secureField'>[]);

/** Strict: a secure field that arrives carrying anything else is a broken helper, and is refused. */
const secureElementSchema = z.strictObject({ role: z.literal('secureField'), frame: frameSchema });

const readableElementSchema = z.object({
  role: labelledRole,
  title: z.string().nullable(),
  value: z.string().nullable(),
  description: z.string().nullable(),
  frame: frameSchema,
  app: z.object({ bundleId: z.string(), name: z.string() }).nullable(),
  window: z.object({ title: z.string().nullable(), frame: frameSchema }).nullable(),
});

const elementSchema = z.union([secureElementSchema, readableElementSchema]);

const elementAtSchema = z.object({
  element: elementSchema.nullable(),
  /** Nearest the point first. */
  neighbours: z.array(elementSchema),
});

const ocrSchema = z.object({
  /** `screen`: global screen points. `image`: pixels of the file, no `frame` having been given. */
  space: z.enum(['screen', 'image']),
  /** The rectangle that was read, in the same space as the lines. */
  bounds: frameSchema,
  /** Top to bottom, then left to right. */
  lines: z.array(z.object({ text: z.string(), frame: frameSchema, confidence: z.number().min(0).max(1) })),
  /** Lines dropped because they lay on a denied application's window. */
  withheld: z.number().int().min(0),
});

export type SecureElement = z.infer<typeof secureElementSchema>;
export type ReadableElement = z.infer<typeof readableElementSchema>;
export type ScreenElement = z.infer<typeof elementSchema>;
export type ElementAtResult = z.infer<typeof elementAtSchema>;
export type OcrResult = z.infer<typeof ocrSchema>;
export type OcrLine = OcrResult['lines'][number];

export interface ElementAtQuery {
  x: number;
  y: number;
  radius: number;
  /**
   * Applications not to be read, by bundle id or name. Required so that no caller leaves it out by
   * accident; the helper has no list of its own.
   */
  deny: readonly string[];
}

export type OcrQuery = { deny: readonly string[] } & (
  | {
      imagePath: string;
      /** Where on the screen the image was taken. Without it, boxes come back in image pixels and `deny` cannot apply. */
      frame?: Frame;
      rect?: never;
    }
  | { rect: Frame; imagePath?: never; frame?: never }
);

function parseResult<T>(op: string, schema: z.ZodType<T>, result: unknown): T {
  const parsed = schema.safeParse(result);
  if (parsed.success) return parsed.data;
  // Paths only: the values are whatever was on the user's screen, and errors get logged.
  const where = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)').join(', ');
  throw new HelperOpError(`navi-helper sent a malformed ${op} result (at ${where}).`, 'bad_result');
}

export const parseElementAtResult = (result: unknown): ElementAtResult => parseResult('element_at', elementAtSchema, result);

const openAppsSchema = z.object({ windows: z.array(z.object({ app: z.object({ bundleId: z.string(), name: z.string() }) })) });

/** The applications with a window on screen, front first, each once. Names only, never window titles. */
export function parseOpenApps(result: unknown): AppInfo[] {
  const seen = new Set<string>();
  const apps: AppInfo[] = [];
  for (const { app } of parseResult('list_windows', openAppsSchema, result).windows) {
    if (seen.has(app.bundleId)) continue;
    seen.add(app.bundleId);
    apps.push({ bundleId: app.bundleId, name: app.name });
  }
  return apps;
}

const dockSchema = z.object({ items: z.array(z.object({ title: z.string(), frame: frameSchema, kind: z.literal('menu item').nullable().optional(), path: z.string().nullable().optional() })) });
/** One Dock entry: an icon, or (with `kind`) an item of the menu open on one. */
export interface DockItem { title: string; frame: Frame; kind?: 'menu item'; path?: string }

/** The Dock's icons, in order: what macOS calls each and where it is. */
export const parseDockItems = (result: unknown): DockItem[] =>
  parseResult('dock_items', dockSchema, result).items.map((d) => ({ title: d.title, frame: d.frame, ...(d.kind ? { kind: d.kind } : {}), ...(d.path ? { path: d.path } : {}) }));

const appSchema = z.object({ bundleId: z.string(), name: z.string() });

const pageSchema = z.object({
  page: z.object({
    title: z.string().nullable().optional(),
    main: z.boolean(),
    frame: frameSchema,
    runs: z.array(z.object({ kind: z.string(), text: z.string(), level: z.number().nullable().optional(), frame: frameSchema, block: z.number() })),
    more: z.boolean(),
  }).nullable(),
});
export type PageRead = NonNullable<z.infer<typeof pageSchema>['page']>;

/** The web page in a window, as runs in the page's order (`page`); null when the window has none. */
export const parsePage = (result: unknown): PageRead | null => parseResult('page', pageSchema, result).page;

const menuBarSchema = z.object({ items: z.array(z.object({ kind: z.enum(['menu', 'status', 'menu item']), title: z.string(), app: appSchema, frame: frameSchema })) });
export type MenuBarItem = z.infer<typeof menuBarSchema>['items'][number];

/** The menu bar: the app in front's menus, then every app's status icons (`menu_bar_items`). */
export const parseMenuBarItems = (result: unknown): MenuBarItem[] => parseResult('menu_bar_items', menuBarSchema, result).items;

const menuCommandsSchema = z.object({ commands: z.array(z.object({ menu: z.string(), title: z.string(), key: z.string().nullable().optional(), modifiers: z.number(), enabled: z.boolean() })) });
export type MenuCommand = z.infer<typeof menuCommandsSchema>['commands'][number];
/** The front app's menu commands with their keys (`menu_commands`). */
export const parseMenuCommands = (result: unknown): MenuCommand[] => parseResult('menu_commands', menuCommandsSchema, result).commands;
const focusedSchema = z.object({ element: z.object({ role: z.string(), name: z.string().nullable(), app: appSchema.nullable() }).nullable() });
export type FocusedElement = NonNullable<z.infer<typeof focusedSchema>['element']>;
/** What has keyboard focus (`focused_element`). */
export const parseFocused = (result: unknown): FocusedElement | null => parseResult('focused_element', focusedSchema, result).element;

/** A menu command's key as a combo for `key`: "cmd+k", "cmd+shift+f". Null when it has none or no ⌘. */
export function commandCombo(c: Pick<MenuCommand, 'key' | 'modifiers'>): string | null {
  if (!c.key || c.key.length !== 1 || (c.modifiers & 8) !== 0) return null;
  const mods = ['cmd', ...(c.modifiers & 4 ? ['ctrl'] : []), ...(c.modifiers & 2 ? ['alt'] : []), ...(c.modifiers & 1 ? ['shift'] : [])];
  return [...mods, c.key].join('+');
}

const windowsSchema = z.object({ windows: z.array(z.object({ id: z.string(), app: appSchema, title: z.string(), frame: frameSchema, focused: z.boolean(), pid: z.number().nullable().optional() })) });
export interface ScreenWindow {
  /** A handle `windowTree` reads, good until the window closes. */
  id: string;
  app: AppInfo;
  title: string;
  frame: Frame;
  focused: boolean;
  pid: number | null;
}

/** Every window on screen, front first: whose it is, its title and where it is (`list_windows`). */
export const parseWindows = (result: unknown): ScreenWindow[] =>
  parseResult('list_windows', windowsSchema, result).windows.map((w) => ({ id: w.id, app: w.app, title: w.title, frame: w.frame, focused: w.focused, pid: w.pid ?? null }));

const notificationsSchema = z.object({ banners: z.array(z.object({ texts: z.array(z.string()), frame: frameSchema })) });

/** The notification banners on screen now (`notifications`). */
export const parseNotifications = (result: unknown): Array<{ texts: string[]; frame: Frame }> =>
  parseResult('notifications', notificationsSchema, result).banners.map((b) => ({ texts: b.texts, frame: b.frame }));

const buttonSchema = frameSchema.nullable().optional();
const appWindowsSchema = z.object({
  windows: z.array(z.object({
    id: z.string(),
    title: z.string(),
    frame: frameSchema,
    minimized: z.boolean(),
    fullScreen: z.boolean(),
    main: z.boolean(),
    closeButton: buttonSchema,
    minimizeButton: buttonSchema,
    zoomButton: buttonSchema,
  })),
});

export const parseAppWindows = (result: unknown): AppWindow[] => parseResult('app_windows', appWindowsSchema, result).windows;

export const parseOcrResult = (result: unknown): OcrResult => parseResult('ocr', ocrSchema, result);

export interface HelperHandle {
  port: UiPort;
  /** Whether the helper itself is accessibility-trusted — not the same grant as the Electron app's own. */
  status(): Promise<{ trusted: boolean }>;
  /** The applications with a window on screen, front first (`list_windows`). */
  openApps(): Promise<AppInfo[]>;
  /** The Dock's icons (`dock_items`). A helper built before this op rejects with `unknown_op`. */
  dockItems(): Promise<DockItem[]>;
  /** The menu bar's menus and status icons (`menu_bar_items`). An older helper rejects with `unknown_op`. */
  menuBarItems(): Promise<MenuBarItem[]>;
  /** The front app's menu commands, closed menus too, with their keys (`menu_commands`). */
  menuCommands(): Promise<MenuCommand[]>;
  /** Presses a front-app menu command by menu path ("File > Open Recent") and title. */
  pressMenuCommand(menu: string, title: string): Promise<void>;
  /** What has keyboard focus now, named (`focused_element`). */
  focusedElement(): Promise<FocusedElement | null>;
  /** Every window on screen, front first, with its title and frame (`list_windows`). */
  windows(): Promise<ScreenWindow[]>;
  /** The notification banners on screen now (`notifications`). An older helper rejects with `unknown_op`. */
  notifications(): Promise<Array<{ texts: string[]; frame: Frame }>>;
  /** One window's accessibility tree, by its handle from `windows` (`dump_tree`). */
  windowTree(id: string, maxDepth: number): Promise<UiNode>;
  /** The app's windows and where their buttons are (`app_windows`). `reach` may switch to the Space one is on. */
  appWindows(pid: number, reach: boolean): Promise<AppWindow[]>;
  /**
   * Moves the pointer by a few points from where it is (`nudge_cursor`): touching back, a piece at a time. False when it
   * did nothing: a button was down, or the helper is older than this op.
   */
  nudgeCursor(dx: number, dy: number): Promise<boolean>;
  /** Minimize, restore, close or full-screen a window from `appWindows` (`window_action`). */
  windowAction(id: string, action: 'minimize' | 'restore' | 'close' | 'fullscreen'): Promise<void>;
  /** Asks macOS for trust with the prompt option, which is what adds the helper to the Accessibility list. */
  requestTrust(): Promise<{ trusted: boolean }>;
  /** Asks macOS for Screen Recording for the helper itself, which is what lists it under Screen Recording. */
  requestCapture(): Promise<{ granted: boolean }>;
  /** The element under a point and its labelled neighbours. Rejects `app_denied` over a denied app. */
  elementAt(query: ElementAtQuery): Promise<ElementAtResult>;
  /** The text in an image file or a screen region, recognised on this machine. */
  ocr(query: OcrQuery): Promise<OcrResult>;
  /** What is highlighted where the focus is (`selected_text`). A helper built before it rejects with `unknown_op`. */
  selectedText(deny: readonly string[]): Promise<string | null>;
  /**
   * The web page in a window (`page`): the focused one, or the one `windowId` names. Null when it
   * has no page. A helper built before it rejects with `unknown_op`; a denied app with `app_denied`.
   */
  page(windowId: string | null, deny: readonly string[], maxRuns: number): Promise<PageRead | null>;
  /**
   * Watches one modifier on its own (`watch_key`), or nothing when null; its presses come to
   * `onKey`. Resolves false when no tap could be made. A helper built before it rejects with `unknown_op`.
   */
  watchKey(key: WatchedKey | null, onKey: (kind: KeyEventKind) => void): Promise<boolean>;
  /** Watches what they do while they show her (`show_start`), each step to `onStep`, until `showStop`. */
  showStart(words: string, onStep: (step: ShownStep) => void): Promise<boolean>;
  showStop(): Promise<void>;
  stop(): void;
}

/** The modifiers the helper can watch on their own. */
export type WatchedKey = 'rightOption' | 'rightCommand' | 'fn';

interface Pending {
  resolve(value: unknown): void;
  reject(err: Error): void;
}

export function startHelper(): HelperHandle {
  const bin = helperBinaryPath();

  let child: ChildProcessWithoutNullStreams | null = null;
  let buffer = '';
  let nextId = 1;
  let lastFailure = `navi-helper has not started yet.`;
  const pending = new Map<number, Pending>();
  let onKey: ((kind: KeyEventKind) => void) | null = null;
  let onShown: ((step: ShownStep) => void) | null = null;

  const failAll = (err: Error): void => {
    for (const [, p] of pending) p.reject(err);
    pending.clear();
  };

  const handleLine = (line: string): void => {
    // The key watch's lines answer no request.
    const shown = parseShowLine(line);
    if (shown !== null) {
      onShown?.(shown);
      return;
    }
    const event = parseEventLine(line);
    if (event !== null) {
      onKey?.(event.kind);
      return;
    }
    const response = parseResponseLine(line);
    // A line that does not parse, or carries an id nobody is waiting on, is silently dropped —
    // there is nothing to correlate it to. `main.swift` never writes anything but response lines
    // to stdout, so this path is reached only by a bug, not by ordinary operation.
    if (response === null) return;
    const waiting = pending.get(response.id);
    if (!waiting) return;
    pending.delete(response.id);
    if (response.ok) waiting.resolve(response.result);
    else waiting.reject(new HelperOpError(response.error ?? 'navi-helper reported an error.', response.code ?? 'unknown'));
  };

  const spawnChild = (): void => {
    if (!existsSync(bin)) {
      lastFailure = `navi-helper is not built. Expected a binary at ${bin}.`;
      return;
    }
    const proc = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    child = proc;
    buffer = '';

    // Decoded by the stream, so a character split across two chunks survives: screen text is
    // rarely all ASCII, and a large result arrives in pieces.
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let newlineAt = buffer.indexOf('\n');
      while (newlineAt !== -1) {
        handleLine(buffer.slice(0, newlineAt));
        buffer = buffer.slice(newlineAt + 1);
        newlineAt = buffer.indexOf('\n');
      }
    });
    proc.stderr.on('data', (chunk: Buffer) => console.error('navi-helper:', chunk.toString('utf8').trim()));

    proc.on('error', (err) => {
      lastFailure = `navi-helper failed to start: ${err.message}`;
      child = null;
      failAll(new Error(lastFailure));
    });
    proc.on('exit', (code) => {
      lastFailure = `navi-helper exited (code ${code ?? 'unknown'}).`;
      child = null;
      failAll(new Error(lastFailure));
    });
  };

  const call = (op: string, params?: Record<string, unknown>): Promise<unknown> => {
    if (!child) return Promise.reject(new HelperOpError(lastFailure, 'not_running'));
    const id = nextId++;
    const current = child;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      current.stdin.write(encodeRequest({ id, op, params: params ?? null }) + '\n');
    });
  };

  spawnChild();

  const port: UiPort = {
    async focusedWindow(maxDepth) {
      const result = (await call('dump_tree', { windowId: null, maxDepth })) as { root: UiNode };
      return result.root;
    },
    async describeElement(handle) {
      return (await call('describe_element', { handle })) as {
        app: AppInfo | null;
        secure: boolean;
        role: UiRole;
        title: string | null;
        enabled: boolean;
      };
    },
    async focusedElementSecure() {
      return (await call('focused_element_secure')) as { secure: boolean; app: AppInfo | null };
    },
    async clickElement(handle) {
      await call('click_element', { handle });
    },
    async setValue(handle, text) {
      await call('set_value', { handle, text });
    },
    async focusWindow(handle) {
      await call('focus_window', { id: handle });
    },
    async clickPoint(x, y) {
      await call('click_point', { x, y });
    },
    // Its own op, not a flag on click_point: a helper built before right-clicks would ignore the
    // flag and left-click instead. This way an old one answers that it does not know the op.
    async rightClickPoint(x, y) {
      await call('right_click_point', { x, y });
    },
    async glide(to, dwellMs) {
      const r = (await call('glide', { x: to.x, y: to.y, dwellMs })) as {
        arrived?: unknown; handMs?: unknown; yankSpeed?: unknown; yankX?: unknown; yankY?: unknown;
      };
      const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
      const speed = num(r.yankSpeed);
      return {
        arrived: r.arrived === true,
        handMs: num(r.handMs),
        yank: speed > 0 ? { speed, direction: { x: num(r.yankX), y: num(r.yankY) } } : null,
      };
    },
    async dragPoints(from, to) {
      await call('drag_points', { fromX: from.x, fromY: from.y, toX: to.x, toY: to.y });
    },
    async typeText(text) {
      await call('type_text', { text });
    },
    async key(combo) {
      await call('key', { combo });
    },
    async scroll(dx, dy) {
      await call('scroll', { dx, dy });
    },
    async appAtPoint(x, y) {
      const result = (await call('app_at_point', { x, y })) as { app: AppInfo | null };
      return result.app;
    },
    async frontmostApp() {
      const result = (await call('frontmost_app')) as { app: AppInfo | null };
      return result.app;
    },
  };

  return {
    port,
    async status() {
      return (await call('status')) as { trusted: boolean };
    },
    async requestTrust() {
      return (await call('request_trust')) as { trusted: boolean };
    },
    async requestCapture() {
      return (await call('request_capture')) as { granted: boolean };
    },
    async dockItems() {
      return parseDockItems(await call('dock_items'));
    },
    async menuBarItems() {
      return parseMenuBarItems(await call('menu_bar_items'));
    },
    async menuCommands() {
      return parseMenuCommands(await call('menu_commands'));
    },
    async pressMenuCommand(menu, title) {
      await call('press_menu_command', { menu, title });
    },
    async focusedElement() {
      return parseFocused(await call('focused_element'));
    },
    async windows() {
      return parseWindows(await call('list_windows'));
    },
    async notifications() {
      return parseNotifications(await call('notifications'));
    },
    async windowTree(id, maxDepth) {
      return ((await call('dump_tree', { windowId: id, maxDepth })) as { root: UiNode }).root;
    },
    async appWindows(pid, reach) {
      return parseAppWindows(await call('app_windows', { pid, reach }));
    },
    async nudgeCursor(dx, dy) {
      try {
        return ((await call('nudge_cursor', { dx, dy })) as { moved?: unknown }).moved === true;
      } catch {
        // An older helper, or one that is not running: she simply does not push.
        return false;
      }
    },
    async windowAction(id, action) {
      await call('window_action', { id, action });
    },
    async openApps() {
      return parseOpenApps(await call('list_windows'));
    },
    async elementAt(query) {
      return parseElementAtResult(await call('element_at', { ...query }));
    },
    async ocr(query) {
      return parseOcrResult(await call('ocr', { ...query }));
    },
    async page(windowId, deny, maxRuns) {
      return parsePage(await call('page', { windowId, deny: [...deny], maxRuns }));
    },
    async selectedText(deny) {
      const result = (await call('selected_text', { deny: [...deny] })) as { text?: unknown };
      return typeof result.text === 'string' ? result.text : null;
    },
    async watchKey(key, listener) {
      onKey = key === null ? null : listener;
      const result = (await call('watch_key', { key })) as { watching?: unknown };
      return result.watching === true;
    },
    async showStart(words, onStep) {
      onShown = onStep;
      const result = (await call('show_start', { words })) as { watching?: unknown };
      return result.watching === true;
    },
    async showStop() {
      await call('show_stop').catch(() => undefined);
      onShown = null;
    },
    stop() {
      child?.kill();
      child = null;
    },
  };
}
