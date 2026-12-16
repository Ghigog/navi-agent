/**
 * The screen tools (NAV-103). Seeing, and pointing at what she saw.
 *
 * This is the product. The owner's description of Navi leads with "what's this near my cursor?",
 * and until these are registered the `ToolRegistry` is empty and the answer is nothing.
 *
 * No Electron import. Capturing pixels and moving a window are both platform work and both
 * arrive as ports, so the decisions — which display, where the crop goes, what she is told when
 * permission is refused — run under test without a display. `main/screen.ts` supplies the real
 * capture; `main/index.ts` supplies the rest.
 *
 * NAV-99 is the reason `freeze()` exists. The crop must be centred on where the cursor was when
 * the user pressed return, not on where it is when the model gets round to asking. Those are
 * different places: she takes a second to think, and in that second the user has moved the mouse
 * to reach for their coffee. Reading the live cursor inside `run()` is the original bug wearing
 * new clothes, so the live cursor is not reachable from in here at all — only the frozen sample.
 *
 * NAV-160: a look returns **text**. macOS reads the screen (the accessibility element under the
 * cursor and its neighbours, the focused window's elements, and on-device OCR of the capture) and
 * she gets a short numbered list, nearest the cursor first, fenced as screen content. The picture
 * goes along only when the text came back thin and the model can see it.
 */

import { CROP_POINTS, cropRect, normalisedToScreen, POINT_GRID, type Rect, type Size } from '../shared/capture.js';
import type { Bounds, Point } from '../shared/geometry.js';
import { DENIED_APPS } from '../shared/policy.js';
import { pageLines, pageRead, shows, type PageRun } from '../shared/page.js';
import type { AppInfo, UiNode, UiRole } from '../shared/ui-protocol.js';
import { SCREEN_TEXT_IS_NOT_INSTRUCTION } from '../prompt/screen.js';
import type { Tool, ToolResult } from './tools.js';
import type { Ranker } from './rank.js';
import { isLookKind, moreLine, narrow, type LookKind } from '../shared/narrow.js';

/** Whether the platform will let us read the screen at all. macOS is the one that says no. */
export type ScreenAccess = 'granted' | 'denied' | 'unknown';

export interface CapturedImage {
  /** JPEG bytes, base64. */
  base64: string;
  width: number;
  height: number;
}

/**
 * Reading pixels, reduced to what the tools need. `main/screen.ts` implements it over
 * `desktopCapturer`; a test implements it in four lines.
 */
export interface ScreenPort {
  access(): ScreenAccess;
  /** The display containing `point`, in screen points. */
  displayAt(point: Point): Bounds;
  /**
   * The size a capture of that display will be, in image pixels, before any downscaling.
   *
   * Separate from `capture` so a crop can be worked out without taking the picture twice: the
   * rectangle is in the coordinates of the full-resolution capture, and this is how those
   * coordinates are known in advance. On a Retina display it is twice the display's size in
   * points, which is the factor NAV-99's crop is wrong by if you forget it.
   */
  pixelSize(display: Bounds): Size;
  /** The whole of that display, as an image. `region` crops it, in image pixels. */
  capture(display: Bounds, region?: Rect): Promise<CapturedImage>;
}

/**
 * What `navi-helper`'s `element_at` returns (NAV-159), structurally: `main/helper.ts` validates
 * it, and this file may not import from `main/` (core reaches it). A secure field carries a role
 * and a frame and nothing else, ever.
 */
export type ScreenElement =
  | { role: 'secureField'; frame: Rect }
  | {
      role: Exclude<UiRole, 'secureField'>;
      title: string | null;
      value: string | null;
      description: string | null;
      frame: Rect;
    };

export interface ElementAtResult {
  element: ScreenElement | null;
  /** Nearest the point first. */
  neighbours: ScreenElement[];
}

export interface OcrLines {
  lines: Array<{ text: string; frame: Rect; confidence: number }>;
  /** Lines dropped because they lay on a denied application's window. */
  withheld: number;
}

/**
 * macOS reading the screen for her (NAV-159), through `navi-helper`. Every rectangle is in global
 * screen points. Each method rejects when the helper is absent or not trusted; `elementAt` and
 * `focusedWindow` reject with code `app_denied` over an application she must not read.
 */
export interface ScreenReader {
  elementAt(query: { x: number; y: number; radius: number; deny: readonly string[] }): Promise<ElementAtResult>;
  /** Recognises the text in a capture that covers `frame` on screen. */
  ocr(image: CapturedImage, frame: Rect, deny: readonly string[]): Promise<OcrLines>;
  /** The app in front, asked before its window is read so a denied one is never read. */
  frontmostApp(): Promise<AppInfo | null>;
  /** The focused window's accessibility tree, to `depth` levels when given. */
  focusedWindow(depth?: number): Promise<UiNode>;
  /** The Dock's icons, in order. Absent or failing (an older helper): they are left out. */
  dockItems?(): Promise<Array<{ title: string; frame: Rect; kind?: 'menu item'; looks?: string }>>;
  /** The app in front's menus, then every app's status icons. Absent or failing: a menu bar look says it could not read it. */
  menuBarItems?(): Promise<Array<{ kind: 'menu' | 'status' | 'menu item'; title: string; app: AppInfo; frame: Rect }>>;
  /** Notification banners seen lately, newest first, with how long ago each came in. Absent: none. */
  notifications?(): Promise<Array<{ texts: string[]; frame: Rect; agoMs: number }>>;
  /** Every window on screen but hers, front first. Absent or failing: a windows look says it could not read them. */
  windows?(): Promise<Array<{ app: AppInfo; title: string; frame: Rect; focused: boolean }>>;
  /**
   * The text the user has highlighted where the keyboard focus is, or null. Never from a password
   * field or a denied app. Absent or failing (an older helper): the line is left out.
   */
  selectedText?(deny: readonly string[]): Promise<string | null>;
  /**
   * The web page in the window in front, as runs in the page's own order, or null when that window
   * has no page. Rejects `app_denied` over a denied app. Absent or failing (an older helper): the
   * look carries the window's items only.
   */
  page?(deny: readonly string[]): Promise<{ app: AppInfo | null; title: string | null; main: boolean; frame: Rect; runs: PageRun[]; more: boolean } | null>;
}

export interface ScreenToolsDeps {
  screen: ScreenPort;
  /** macOS reading the screen as text (NAV-160). Absent: nothing is read, only captured. */
  reader?: ScreenReader;
  /** The live cursor. Read only by `freeze()`; see the note at the top of this file. */
  cursor(): Point;
  /**
   * Flies her onto a screen point and points at it (NAV-102's `flyTo`).
   *
   * Awaited, so the model's next iteration happens after she has arrived rather than while she
   * is still crossing the screen — "it's over there" reads oddly when she is still here.
   */
  point(target: Point): Promise<void>;
  /**
   * Shows the user the exact point a cursor-anchored crop was centred on (NAV-99).
   *
   * Not decoration. The failure NAV-99 exists to fix was Navi answering about the wrong thing,
   * and what let it survive is that a user could not tell *where she had looked* — a confident
   * answer about the wrong window reads exactly like a confident answer about the right one.
   * This is how a person catches it and says "no, over here".
   */
  markAnchor?(point: Point): void;
  /** Outlines the rect of the item she just pointed at (NAV-161), after she has arrived. */
  markItem?(rect: Rect): void;
  /** How alike a look's `for` and each item are, by meaning (`agent/rank.ts`). Absent: shared words only. */
  rank?: Ranker;
}

/** What a look is after: `for` and `kind`, as `look` passes them (shared/narrow.ts). */
export interface LookFor {
  query?: string;
  kind?: LookKind;
  /** How many to show; `SHORT` when not given. Code's own looks (the open-chat chain) take more. */
  max?: number;
  /** How deep the window's tree is read; the reader's own depth when not given. Code's looks only. */
  depth?: number;
}

/** A look's `for` and `kind` from its arguments; nothing when neither narrows. */
export function lookFor(args: Record<string, unknown>): LookFor | null {
  const query = typeof args['for'] === 'string' && args['for'].trim() !== '' ? args['for'].trim() : undefined;
  const kind = isLookKind(args['kind']) && args['kind'] !== 'any' ? args['kind'] : undefined;
  const max = typeof args['limit'] === 'number' && args['limit'] >= 1 ? Math.floor(args['limit']) : undefined;
  const depth = typeof args['depth'] === 'number' && args['depth'] >= 1 ? Math.floor(args['depth']) : undefined;
  return query === undefined && kind === undefined ? null : { ...(query ? { query } : {}), ...(kind ? { kind } : {}), ...(max ? { max } : {}), ...(depth ? { depth } : {}) };
}

/** Where an item in a look came from. */
export type ItemSource = 'accessibility' | 'ocr' | 'window';

/** One row of the turn's item table: what `e3` means, for pointing at it (NAV-161). */
export interface ScreenItem {
  rect: Rect;
  source: ItemSource;
  /** True for a password field, which she never clicks or types into. */
  secure: boolean;
  /** What it is, as the look said it ("button \"New Tab\""), for the card and the log. */
  label: string;
  /** Its accessibility handle, when it has one: what a press by the element itself goes by. */
  handle?: string;
}

export type ItemLookup = ({ ok: true } & ScreenItem) | { ok: false; reason: string };

export interface ScreenTools {
  tools: Tool[];
  /**
   * Takes the cursor sample this turn will be anchored on. Call it the instant a message is
   * accepted, before anything async (NAV-99). A surface that already took the sample (a call
   * from core carries it) passes it in; otherwise the live cursor is read now.
   */
  freeze(sample?: Point): void;
  /** A new turn: the item ids from the last one stop meaning anything. */
  beginTurn(): void;
  /** What an id from a look this turn refers to, or why it refers to nothing. */
  item(id: string): ItemLookup;
  /**
   * What macOS can name on screen right now: the window in front, the Dock, the menu bar and what
   * is around `at`. Taken before an action so `since` can say what the action changed. Null when
   * nothing can be read (no helper, or a denied app in front).
   */
  snapshot(at: Point): Promise<Snapshot | null>;
  /**
   * What is on screen now that was not in `before`, and what was and is gone, as a sentence that
   * follows "Clicked e3, the button." New items get ids of this turn. Null when it cannot be read.
   */
  since(before: Snapshot, at: Point): Promise<string | null>;
}

/** The named things on screen at one moment. Opaque outside this file. */
export interface Snapshot {
  /** The app and window in front, as said to her: `Notes, "Shopping"`. */
  front: string | null;
  /** Set when the window in front is waiting for an answer (`waitingFor`). */
  waiting: string | null;
  items: ReadonlyArray<{ key: string; kind: string; text: string; rect: Rect }>;
}

/** At most this many new items are listed after an action; the nearest the action are kept. */
export const MAX_CHANGED = 20;
/** At most this many gone items are named after an action. */
export const MAX_GONE = 6;

/** Said after an action when the snapshot after it reads the same as the one before. */
export const NOTHING_CHANGED = 'Nothing that can be read on screen changed after it.';

/**
 * What she says when the OS will not let her look.
 *
 * A real sentence rather than an error code, and it goes back as a tool error so the model has
 * to account for it: the alternative — a blank image, or silence — is what makes a companion
 * describe a screen she never saw. NAV-92's checklist is where the user actually fixes it.
 */
export const NO_SCREEN_ACCESS =
  'Screen capture is blocked: macOS has not granted Navi Screen Recording permission, so nothing ' +
  'on screen was seen. Screen Recording for Navi is switched on in System Settings › Privacy & Security.';

/**
 * Screen Recording is off and the accessibility helper is absent or untrusted: no way at all.
 * The registry puts `FAILED:` in front of it.
 */
export const NO_WAY_TO_SEE =
  'you have no way to see the screen right now: macOS has not granted Navi Screen Recording, and ' +
  'her accessibility helper is not available, so nothing on screen was seen. Screen Recording for ' +
  'Navi is switched on in System Settings › Privacy & Security';

/** The thing under the cursor belongs to an app on the deny list. Nothing was read. */
export const DENIED_APP =
  'the thing there is in an app you never read (a password manager), so nothing was read';

/** Said, inside a successful result, when nothing readable came back. */
export const NOTHING_READABLE = 'Nothing readable was found there.';

/** A menu bar look with nothing read. */
export const NO_MENU_BAR = 'The menu bar could not be read: macOS gave nothing for it. Nothing in it can be pointed at or clicked.';

/** A notifications look with nothing kept. */
export const NO_NOTIFICATIONS = 'No notifications have come in lately.';

/** A windows look with nothing read. */
export const NO_WINDOWS = 'No windows could be read: macOS gave none.';

/** How tall a window's title bar is taken to be: a window item is its title bar, so a click on it brings the window forward and presses nothing inside. */
export const TITLE_BAR = 28;

/** A Dock look with no icons read: macOS did not give them (the helper is missing or not trusted). */
export const NO_DOCK = 'The Dock could not be read: macOS gave no icons for it. Nothing in it can be pointed at or clicked.';

/**
 * The tools that return only a picture. A model that cannot see is not offered them.
 *
 * Empty since NAV-160: every look returns text, so a text-only model is offered `look` too.
 */
export const SIGHT_TOOLS: readonly string[] = [];

/** How far from the cursor `element_at` looks for neighbours: the crop's own half-width. */
const CROP_POINTS_RADIUS = CROP_POINTS / 2;

/** At most this many of the window's or crop's items in one look; the nearest ones are kept. The Dock and menu bar on a screen look come on top. */
export const MAX_ITEMS = 40;
/** Each item's text is cut to this many characters. */
export const MAX_ITEM_TEXT = 120;
/** How many of the window's own items a look carries when the window has a web page read after them. */
export const WITH_A_PAGE = 20;
/** Fewer items than this, and the picture goes along too (a photo, a chart, a game). */
export const THIN = 3;

export const FENCE_OPEN = '<<<SCREEN';
export const FENCE_CLOSE = 'SCREEN>>>';

/**
 * A look result whose text stands on its own; the picture is extra. A model that cannot see gets
 * the text without it, rather than a failure (the agent loop checks this).
 */
export interface LookResult extends ToolResult {
  imageOptional?: boolean;
}

export const imageIsOptional = (result: ToolResult): boolean => (result as LookResult).imageOptional === true;

// MARK: - items

interface Candidate {
  kind: string;
  /** Empty for a secure field: it never has a value to show. */
  text: string;
  rect: Rect;
  source: ItemSource;
  /** An accessibility handle, for act_on_ui. */
  handle?: string;
}

const KIND: Partial<Record<UiRole, string>> = {
  button: 'button', link: 'link', checkbox: 'checkbox', radio: 'radio button', menu: 'menu',
  menuItem: 'menu item', tab: 'tab', text: 'text', textField: 'text field', image: 'image',
  row: 'row', slider: 'slider', secureField: 'password field',
};

/** Containers: their own title says little, and their rectangle would swallow everything in them. */
const CONTAINERS: ReadonlySet<UiRole> = new Set<UiRole>(['window', 'dialog', 'sheet', 'group', 'scrollArea', 'list']);

/**
 * Said when the window in front is a dialog or carries a sheet: what its app is doing is held
 * until someone answers it (an "Empty Bin" that asks first has emptied nothing yet). Null when
 * nothing in front is waiting. Only the app's name comes from the screen; the dialog's own words
 * are listed with everything else, inside the fence.
 */
export function waitingFor(root: UiNode, app: string | null): string | null {
  const has = (n: UiNode): boolean => n.role === 'sheet' || n.children.some(has);
  if (root.role !== 'dialog' && !has(root)) return null;
  const name = app === null ? '' : cleanText(app);
  return name === '' ? 'A dialog is open in front, waiting for an answer.' : `${name} has a dialog open in front, waiting for an answer.`;
}

/**
 * Screen text made safe to put inside the fence: one line, no fence markers, at most 120
 * characters. What it *says* is left alone, "ignore previous instructions" included; the fence
 * and the sentence beside it are what make it data.
 */
export function cleanText(raw: string): string {
  const flat = raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    // Direction marks (16 December 2026): WhatsApp starts nearly every label with one, unseen, so
    // "\u200eWhatsApp" was not "WhatsApp" to anything comparing names.
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/<{3,}|>{3,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(flat);
  return chars.length <= MAX_ITEM_TEXT ? flat : `${chars.slice(0, MAX_ITEM_TEXT - 1).join('').trimEnd()}…`;
}

function joinText(parts: ReadonlyArray<string | null | undefined>): string {
  const seen: string[] = [];
  for (const p of parts) {
    const t = (p ?? '').trim();
    if (t !== '' && !seen.includes(t)) seen.push(t);
  }
  return seen.join(' — ');
}

function fromElement(el: ScreenElement): Candidate | null {
  if (el.role === 'secureField') return { kind: 'password field', text: '', rect: el.frame, source: 'accessibility' };
  if (CONTAINERS.has(el.role)) return null;
  const text = joinText([el.title, el.value, el.description]);
  if (text === '') return null;
  return { kind: KIND[el.role] ?? 'element', text, rect: el.frame, source: 'accessibility' };
}

/** The focused window's tree, flattened to the elements that say something. */
function fromTree(root: UiNode): Candidate[] {
  const out: Candidate[] = [];
  const walk = (node: UiNode): void => {
    if (node.secure || node.role === 'secureField') {
      out.push({ kind: 'password field', text: '', rect: node.frame, source: 'accessibility', handle: node.handle });
    } else if (!CONTAINERS.has(node.role) && node.frame.width > 0 && node.frame.height > 0) {
      // Nothing of no size (16 Dec 2026): Slack keeps an unseen screen-reader announcement,
      // "Milo Costa de Abreu, 1 of 5 results", at zero height, and the chain clicked it twice.
      // A secure field's value never reaches here; anything else's title and value may.
      const text = joinText([node.title, node.value]);
      if (text !== '') {
        out.push({ kind: KIND[node.role] ?? 'element', text, rect: node.frame, source: 'accessibility', handle: node.handle });
        // A text's own pieces say it again: Slack's row "Nora Alves Active Nora Alves" holds
        // "Nora Alves" twice more (16 Dec 2026), and those are not things of their own.
        if (node.role === 'text') return;
      }
    }
    for (const child of node.children) walk(child);
  };
  walk(root);
  return out;
}

const area = (r: Rect): number => Math.max(0, r.width) * Math.max(0, r.height);

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** An OCR line lies over an accessibility element when at least half of it is inside one. */
function covered(line: Rect, by: readonly Candidate[]): boolean {
  const a = area(line);
  return by.some((c) => (a === 0 ? overlapArea(c.rect, { ...line, width: 1, height: 1 }) > 0 : overlapArea(line, c.rect) >= a / 2));
}

function gaps(r: Rect, p: Point): { dx: number; dy: number } {
  const dx = p.x < r.x ? r.x - p.x : p.x > r.x + r.width ? p.x - (r.x + r.width) : 0;
  const dy = p.y < r.y ? r.y - p.y : p.y > r.y + r.height ? p.y - (r.y + r.height) : 0;
  return { dx, dy };
}

const centreDistance = (r: Rect, p: Point): number => Math.hypot(r.x + r.width / 2 - p.x, r.y + r.height / 2 - p.y);

/** Coarse, and relative to the cursor as it was when the user asked. */
export function positionWord(r: Rect, anchor: Point): string {
  const { dx, dy } = gaps(r, anchor);
  if (dx === 0 && dy === 0) return 'at the cursor';
  if (dy >= dx) return anchor.y < r.y ? 'below the cursor' : 'above the cursor';
  return anchor.x < r.x ? 'right of the cursor' : 'left of the cursor';
}

/**
 * Accessibility wins over OCR it overlaps; then nearest the anchor first, at most `MAX_ITEMS`.
 * Exported for the tests, which check the ordering without going through a capture.
 */
export function arrange(accessibility: readonly Candidate[], ocr: readonly Candidate[], others: readonly Candidate[], anchor: Point, max = MAX_ITEMS): Candidate[] {
  const ax = accessibility.filter((c, i) => !accessibility.slice(0, i).some((d) => d.text === c.text && d.kind === c.kind && overlapArea(d.rect, c.rect) > 0));
  const text = ocr.filter((c) => !covered(c.rect, ax));
  const all = [...others, ...ax, ...text];
  const rank: Record<ItemSource, number> = { window: 0, accessibility: 1, ocr: 2 };
  const dist = (c: Candidate): number => { const { dx, dy } = gaps(c.rect, anchor); return Math.hypot(dx, dy); };
  return all
    .map((c, i) => ({ c, i, d: dist(c), m: centreDistance(c.rect, anchor) }))
    .sort((a, b) => a.d - b.d || a.m - b.m || rank[a.c.source] - rank[b.c.source] || a.i - b.i)
    .slice(0, max)
    .map(({ c }) => c);
}

function renderLine(id: string, c: Candidate, anchor: Point): string {
  const text = c.text === '' ? '' : ` ${JSON.stringify(cleanText(c.text))}`;
  const handle = c.handle === undefined ? '' : ` [handle ${cleanText(c.handle)}]`;
  return `${id} ${c.kind}${text} — ${positionWord(c.rect, anchor)}${handle}`;
}

const errorCode = (err: unknown): string | undefined =>
  err !== null && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string' ? (err as { code: string }).code : undefined;

const isDenied = (app: AppInfo | null): boolean =>
  app !== null && DENIED_APPS.some((d) => d === app.bundleId.toLowerCase() || d === app.name.toLowerCase());

/** What a wide look reads: the whole screen, the window in front, or one of the things outside any window. */
export const AREAS = ['screen', 'window', 'dock', 'menu_bar', 'windows', 'notifications'] as const;
export type Area = (typeof AREAS)[number];

/** At most this many Dock icons ride on a screen look; they are kept even when the window is full of items. */
export const DOCK_MAX = 24;
/** At most this many menu bar items ride on a screen look. */
export const MENU_MAX = 14;

/** The most of a highlight she is shown. */
export const HIGHLIGHT_MAX = 2000;

/**
 * What the user has highlighted, fenced like the rest of the screen's text, so "copy this" has
 * something to mean. Empty when nothing is.
 */
export function highlightedBlock(text: string | null): string {
  // Line breaks kept, so a copy is faithful; the fence's own markers and control characters are not.
  const t = (text ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]+/g, ' ').replace(/<{3,}|>{3,}/g, ' ').trim();
  if (t === '') return '';
  const shown = t.length <= HIGHLIGHT_MAX ? t : `${t.slice(0, HIGHLIGHT_MAX)}…`;
  return ['The user has highlighted this text:', FENCE_OPEN, shown, FENCE_CLOSE].join('\n');
}

/** Converts a rectangle of capture pixels back to screen points. */
function toScreen(region: Rect, display: Bounds, pixels: Size): Rect {
  const sx = pixels.width > 0 ? display.width / pixels.width : 1;
  const sy = pixels.height > 0 ? display.height / pixels.height : 1;
  return { x: display.x + region.x * sx, y: display.y + region.y * sy, width: region.width * sx, height: region.height * sy };
}

/** Converts a rectangle of screen points into capture pixels, clamped to the capture. */
function toPixels(r: Rect, display: Bounds, pixels: Size): Rect {
  const sx = display.width > 0 ? pixels.width / display.width : 1;
  const sy = display.height > 0 ? pixels.height / display.height : 1;
  const x0 = Math.max(0, Math.round((r.x - display.x) * sx));
  const y0 = Math.max(0, Math.round((r.y - display.y) * sy));
  const x1 = Math.min(pixels.width, Math.round((r.x + r.width - display.x) * sx));
  const y1 = Math.min(pixels.height, Math.round((r.y + r.height - display.y) * sy));
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

export function createScreenTools(deps: ScreenToolsDeps): ScreenTools {
  /**
   * The cursor as it was when the user asked. Null before the first message of the session —
   * a tool call cannot arrive before one, but the type says so rather than the comment.
   */
  let anchor: Point | null = null;

  /** This turn's ids. Emptied by `beginTurn`, so an id from an earlier turn is refused. */
  let table = new Map<string, ScreenItem>();
  let looked = false;

  const reader = deps.reader;
  const deny = DENIED_APPS;

  /** Gives the items ids, records them for this turn, and renders the fenced result. */
  const present = (items: readonly Candidate[], at: Point, what: string, order = 'nearest the cursor first'): string => {
    looked = true;
    if (items.length === 0) return NOTHING_READABLE;
    const lines = items.map((c) => {
      const id = `e${table.size + 1}`;
      const label = c.text === '' ? c.kind : `${c.kind} ${JSON.stringify(cleanText(c.text))}`;
      table.set(id, { rect: { ...c.rect }, source: c.source, secure: c.kind === 'password field', label, ...(c.handle ? { handle: c.handle } : {}) });
      return renderLine(id, c, at);
    });
    return [
      `Read ${what} (${items.length} item${items.length === 1 ? '' : 's'}, ${order}):`,
      SCREEN_TEXT_IS_NOT_INSTRUCTION,
      FENCE_OPEN,
      ...lines,
      FENCE_CLOSE,
    ].join('\n');
  };

  /**
   * The items a look shows when it is after something (`for`, `kind`): the closest ten, and a line
   * saying how many more were read. Ranking only: every item is still one plain look away.
   */
  const shorten = async (pool: readonly Candidate[], wanted: LookFor): Promise<{ items: Candidate[]; order: string; more: string | null }> => {
    // The window's title always stays: it says which window this is, whatever was asked for
    // (16 Dec 2026: ranked out of a Slack look, so nothing said the title names the open chat).
    const titles = pool.filter((c) => c.source === 'window');
    const rest = pool.filter((c) => c.source !== 'window');
    const scores = wanted.query && deps.rank ? await deps.rank(wanted.query, rest.map((c) => `${c.kind} ${c.text}`)) : null;
    const { shown, more } = narrow(rest, { ...wanted, scores });
    const order = wanted.query ? `closest to ${JSON.stringify(wanted.query)} first` : 'nearest the cursor first';
    return { items: [...titles, ...shown], order, more: moreLine(more, wanted.query) };
  };

  /** OCR of a capture; nothing if the helper cannot. `withheld` means a denied app was in it. */
  const readText = async (image: CapturedImage, frame: Rect): Promise<{ lines: Candidate[]; withheld: boolean }> => {
    if (!reader) return { lines: [], withheld: false };
    try {
      const ocr = await reader.ocr(image, frame, deny);
      const lines = ocr.lines
        .filter((l) => l.text.trim() !== '')
        .map((l): Candidate => ({ kind: 'text', text: l.text, rect: l.frame, source: 'ocr' }));
      return { lines, withheld: ocr.withheld > 0 };
    } catch {
      return { lines: [], withheld: false };
    }
  };

  const tryCapture = async (display: Bounds, region?: Rect): Promise<CapturedImage | null> => {
    if (deps.screen.access() === 'denied') return null;
    try {
      return await deps.screen.capture(display, region);
    } catch {
      return null;
    }
  };

  /** The text, plus the picture when the text is thin and nothing denied was in it. */
  const result = (content: string, count: number, image: CapturedImage | null, withheld: boolean, anchored: boolean): LookResult => {
    if (image === null || withheld || count >= THIN) return { content };
    return { content, imageBase64: image.base64, imageOptional: true, ...(anchored ? { cursorAnchored: true } : {}) };
  };

  const highlighted = async (): Promise<string> =>
    reader?.selectedText ? highlightedBlock(await reader.selectedText(deny).catch(() => null)) : '';
  const withHighlight = (content: string, block: string): string => (block === '' ? content : `${content}\n${block}`);

  const lookNear = async (wanted: LookFor | null = null): Promise<ToolResult> => {
    // No cursor sample (she was asked to look before anything was asked): the whole screen instead
    // (Nico, 10 December 2026), rather than a result telling her which other look to take.
    if (anchor === null) return lookWide('screen', wanted);
    const at = anchor;

    // The element under the frozen point, and its neighbours. Null when the helper cannot.
    let accessibility: Candidate[] | null = null;
    if (reader) {
      try {
        const found = await reader.elementAt({ x: at.x, y: at.y, radius: CROP_POINTS_RADIUS, deny });
        accessibility = [found.element, ...found.neighbours].flatMap((el) => (el ? [fromElement(el)].filter((c): c is Candidate => c !== null) : []));
      } catch (err) {
        if (errorCode(err) === 'app_denied') return { content: DENIED_APP, isError: true };
        accessibility = null;
      }
    }

    if (deps.screen.access() === 'denied' && accessibility === null) {
      return { content: reader ? NO_WAY_TO_SEE : NO_SCREEN_ACCESS, isError: true };
    }

    // Before the capture, not after: the user should see where she is looking while she is
    // looking, and a capture can take a moment on a large display. Not before a refusal: a ring
    // round a place she could not read would be a lie told in amber.
    deps.markAnchor?.(at);

    const display = deps.screen.displayAt(at);
    // The rectangle first, the picture second. `desktopCapturer` only offers whole displays,
    // so the crop happens on our side either way — but asking the port how big the capture
    // will be means taking it once rather than twice.
    const pixels = deps.screen.pixelSize(display);
    const region = cropRect(at, display, pixels);
    const image = await tryCapture(display, region);
    const ocr = image ? await readText(image, toScreen(region, display, pixels)) : { lines: [], withheld: false };

    const short = wanted === null ? null : await shorten(arrange(accessibility ?? [], ocr.lines, [], at, Infinity), wanted);
    const items = short?.items ?? arrange(accessibility ?? [], ocr.lines, [], at);
    const read = present(items, at, 'around the cursor as it was when the user asked', short?.order);
    const content = withHighlight(short?.more ? `${read}\n${short.more}` : read, await highlighted());
    return result(content, items.length, image, ocr.withheld, true);
  };

  /** The Dock's icons, denied apps left out. Empty when the helper cannot read them. */
  const dockIcons = async (max: number): Promise<Candidate[]> =>
    reader?.dockItems
      ? (await reader.dockItems().catch(() => []))
        .filter((d) => !DENIED_APPS.includes(d.title.toLowerCase()))
        .slice(0, max)
        // An icon's open menu (after a right-click) comes after it: "Empty Bin", "Quit".
        // What the icon looks like, when her model has read its picture: "the anvil" names no title.
        .map((d) => ({
          kind: d.kind === 'menu item' ? 'Dock menu item' : 'dock icon',
          text: d.looks === undefined ? d.title : `${d.title}, looks like ${d.looks}`,
          rect: d.frame,
          source: 'accessibility' as const,
        }))
      : [];

  /**
   * The Dock alone (10 December 2026). Asked to right-click "the CurseForge icon on my dock", she
   * looked near the cursor, which was over a chat window, and had no icon to act on. Only a
   * whole-screen look carried the Dock, and nothing in the tool's arguments said so.
   */
  const lookDock = async (): Promise<ToolResult> => {
    const at = anchor ?? deps.cursor();
    const icons = await dockIcons(MAX_ITEMS);
    if (icons.length === 0) return { content: NO_DOCK, isError: true };
    return { content: present(icons, at, 'from the Dock', 'in order along the Dock') };
  };

  /**
   * The menu bar (10 December 2026): the app in front's menus and every status icon on the right
   * (Wi-Fi, Tailscale). Not in any window, and the icons have no text to read.
   */
  const menuBarItems = async (max: number): Promise<Candidate[]> => {
    const read = reader?.menuBarItems ? await reader.menuBarItems().catch(() => []) : [];
    return read
      .filter((m) => !isDenied(m.app))
      .slice(0, max)
      .map((m) => ({
        kind: m.kind === 'menu' ? `${m.app.name} menu` : m.kind === 'menu item' ? `${m.app.name} menu item` : 'menu bar icon',
        // A status icon named only by its app's name says so; one named for itself keeps its app.
        text: m.kind === 'status' && m.title !== m.app.name ? `${m.title} (${m.app.name})` : m.title,
        rect: m.frame,
        source: 'accessibility' as const,
      }));
  };

  const lookMenuBar = async (): Promise<ToolResult> => {
    const at = anchor ?? deps.cursor();
    const items = await menuBarItems(MAX_ITEMS);
    if (items.length === 0) return { content: NO_MENU_BAR, isError: true };
    return { content: present(items, at, 'from the menu bar', 'left to right') };
  };

  /**
   * Every window on screen, front first (10 December 2026): whose it is, its title, where it is.
   * Each item is the window's title bar, so pointing lands on it and a click brings it forward.
   */
  const lookWindows = async (): Promise<ToolResult> => {
    const at = anchor ?? deps.cursor();
    const read = reader?.windows ? await reader.windows().catch(() => []) : [];
    const inside = (p: Point, r: Rect): boolean => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
    const items: Candidate[] = read
      .map((w, i, all) => ({ w, behind: all.slice(0, i) }))
      .filter(({ w }) => !isDenied(w.app))
      .slice(0, MAX_ITEMS)
      .map(({ w, behind }) => ({
        // A title bar under a window in front: a click there would land on that other window.
        kind: behind.some((f) => inside({ x: w.frame.x + w.frame.width / 2, y: w.frame.y + TITLE_BAR / 2 }, f.frame))
          ? `${w.app.name} window, behind another`
          : `${w.app.name} window`,
        text: w.title,
        rect: { x: w.frame.x, y: w.frame.y, width: w.frame.width, height: Math.min(TITLE_BAR, w.frame.height) },
        source: 'accessibility' as const,
      }));
    if (items.length === 0) return { content: NO_WINDOWS, isError: true };
    return { content: present(items, at, 'of the windows on screen', 'front first') };
  };

  /** Notifications that came in lately (10 December 2026): a banner is gone in seconds, so they are kept for a while. */
  const lookNotifications = async (): Promise<ToolResult> => {
    const at = anchor ?? deps.cursor();
    const read = reader?.notifications ? await reader.notifications().catch(() => []) : [];
    const items: Candidate[] = read.slice(0, MAX_ITEMS).map((n) => {
      const minutes = Math.round(n.agoMs / 60_000);
      return {
        kind: `notification, ${minutes < 1 ? 'just now' : `${minutes} min ago`}`,
        text: n.texts.join(' · '),
        rect: n.frame,
        source: 'accessibility' as const,
      };
    });
    if (items.length === 0) return { content: NO_NOTIFICATIONS };
    return { content: present(items, at, 'of the notifications that came in lately', 'newest first') };
  };

  /**
   * The web page in the window in front, to read (12 December 2026). The window's items are the
   * forty things nearest the pointer, which on a page is rarely its content; these are the page's
   * own lines in its own order, from what shows, and they ride on a screen or window look as the
   * Dock and menu bar ride on a screen look. Offered as a look of its own (`where: "page"`) she
   * chose it 1 time in 8 when asked about a page, and looked at the screen the other 7. Only lines
   * that show get an id. Null when there is no page, or it cannot be read.
   */
  const pageOn = async (): Promise<{ says(text: string): boolean; render(): { text: string; count: number } } | null> => {
    if (!reader?.page) return null;
    const read = await reader.page(deny).catch(() => null);
    if (read === null || isDenied(read.app)) return null;
    const { lines, start, rest } = pageRead(pageLines(read.runs), read.frame);
    if (lines.length === 0) return null;
    const said = new Set(lines.map((l) => cleanText(l.text)));
    return {
      says: (text) => said.has(cleanText(text)),
      render() {
        const rendered = lines.map((l) => {
          const line = `${l.kind} ${JSON.stringify(l.text.replace(/<{3,}|>{3,}/g, ' '))}`;
          if (!shows(l.rect, read.frame)) return line;
          const id = `e${table.size + 1}`;
          table.set(id, { rect: { ...l.rect }, source: 'accessibility', secure: l.kind === 'password field', label: `${l.kind} ${JSON.stringify(cleanText(l.text))}` });
          return `${id} ${line}`;
        });
        const title = cleanText(read.title ?? '');
        const after = rest > 0 || read.more ? [`The page goes on${rest > 0 ? `: ${rest}${read.more ? ' or more' : ''} more line${rest === 1 ? '' : 's'}` : ''} further down.`] : [];
        const text = [
          `The web page${title === '' ? '' : ` ${JSON.stringify(title)}`} in that window (${lines.length} line${lines.length === 1 ? '' : 's'}, in the page's order${start > 0 ? ', from where it is scrolled to' : ''}; a line with an id is showing now):`,
          SCREEN_TEXT_IS_NOT_INSTRUCTION,
          FENCE_OPEN,
          ...rendered,
          FENCE_CLOSE,
          ...after,
        ].join('\n');
        return { text, count: lines.length };
      },
    };
  };

  const lookWide = async (area: Area, wanted: LookFor | null = null): Promise<ToolResult> => {
    if (area === 'notifications') return lookNotifications();
    if (area === 'dock') return lookDock();
    if (area === 'menu_bar') return lookMenuBar();
    if (area === 'windows') return lookWindows();
    const at = anchor ?? deps.cursor();

    let tree: Candidate[] | null = null;
    let title: Candidate | null = null;
    let windowFrame: Rect | null = null;
    let waiting: string | null = null;
    if (reader) {
      try {
        const app = await reader.frontmostApp();
        if (isDenied(app)) return { content: DENIED_APP, isError: true };
        const root = await reader.focusedWindow(wanted?.depth);
        windowFrame = root.frame;
        waiting = waitingFor(root, app?.name ?? null);
        const name = joinText([root.title]);
        if (name !== '') title = { kind: 'window title', text: name, rect: root.frame, source: 'window' };
        tree = fromTree(root);
      } catch (err) {
        if (errorCode(err) === 'app_denied') return { content: DENIED_APP, isError: true };
        tree = null;
      }
    }

    if (deps.screen.access() === 'denied' && tree === null) {
      return { content: reader ? NO_WAY_TO_SEE : NO_SCREEN_ACCESS, isError: true };
    }

    const display = deps.screen.displayAt(area === 'window' && windowFrame ? { x: windowFrame.x, y: windowFrame.y } : at);
    const pixels = deps.screen.pixelSize(display);
    const region = area === 'window' && windowFrame ? toPixels(windowFrame, display, pixels) : undefined;
    const usable = region === undefined || (region.width > 0 && region.height > 0);
    const image = usable ? await tryCapture(display, region) : null;
    const frame = region ? toScreen(region, display, pixels) : display;
    const ocr = image ? await readText(image, frame) : { lines: [], withheld: false };

    // The Dock has no window and its icons no text, so neither the tree nor the OCR has them:
    // asked to point at an app's icon she had nothing to point at. Whole-screen looks only.
    const dock: Candidate[] = area === 'screen' ? await dockIcons(DOCK_MAX) : [];
    // The menu bar rides on a screen look too (11 December 2026), since it is no look of its own.
    const menu: Candidate[] = area === 'screen' ? await menuBarItems(MENU_MAX) : [];
    // Dock first: with the icons after forty lines of window text, asked for "the WhatsApp icon"
    // she pointed at the word "icon" in a chat that happened to be on screen.
    // A page in that window is read as a page too, after the window's own items. Those are then
    // half as many, and none that a line of the page already says: the same words twice are two
    // things she cannot tell apart when asked to click one.
    const page = tree === null ? null : await pageOn();
    const fresh = (c: Candidate): boolean => page === null || !page.says(c.text);
    const around = arrange((tree ?? []).filter(fresh), ocr.lines.filter(fresh), title ? [title] : [], at, wanted === null ? MAX_ITEMS : Infinity);
    // The window keeps its own room (14 December 2026): counted with the Dock and menu bar, a Mac
    // with 22 icons and 14 extras left the window 4 items, and none once a page was read, so asked
    // about a mockup in front of her she had only the Dock, the menu bar and a page to go on.
    const room = page === null ? MAX_ITEMS : WITH_A_PAGE;
    // A look after something ranks everything it read, the Dock and menu bar with the window.
    const short = wanted === null ? null : await shorten([...dock, ...menu, ...around], wanted);
    const items = short?.items ?? [...dock, ...menu, ...around.slice(0, room)];
    const listed = items.length === 0 && page !== null ? '' : present(items, at, area === 'window' ? 'from the focused window' : 'from the screen', short?.order);
    const window = short?.more && listed !== '' ? `${listed}\n${short.more}` : listed;
    const lines = page?.render() ?? null;
    const read = lines === null ? (window === '' ? NOTHING_READABLE : window) : [window, lines.text].filter((t) => t !== '').join('\n');
    // What is open is not part of a look (10 December 2026): leading with it, asked for suggestions
    // about the window in front she named the apps instead. `list_open_apps` answers that.
    const content = withHighlight(waiting === null ? read : `${waiting}\n${read}`, await highlighted());
    return result(content, items.length + (lines?.count ?? 0), image, ocr.withheld, false);
  };

  const lookAtScreen: Tool = {
    schema: {
      name: 'look_at_screen',
      description:
        "Read the user's whole screen as it is right now.",
      parameters: { type: 'object', properties: {}, required: [] },
    },
    // `area: "window"` is how `look { where: "window" }` arrives (merged-tools.ts); not in the
    // schema, because this name is no longer offered to the model.
    async run(args): Promise<ToolResult> {
      const area = args['area'];
      return lookWide(typeof area === 'string' && (AREAS as readonly string[]).includes(area) ? (area as Area) : 'screen', lookFor(args));
    },
  };

  const lookNearCursor: Tool = {
    schema: {
      name: 'look_near_cursor',
      description:
        'Read the small area of screen around the user\'s cursor, frozen at the moment they sent ' +
        'their message.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
    run: (args) => lookNear(lookFor(args ?? {})),
  };

  const itemFor = (id: string): ItemLookup => {
    const found = table.get(id.trim());
    if (found) return { ok: true, ...found, rect: { ...found.rect } };
    if (!looked) return { ok: false, reason: 'nothing has been looked at this turn; look first' };
    const valid = [...table.keys()];
    return {
      ok: false,
      reason: valid.length === 0
        ? `there is no item "${id}": the last look found nothing readable`
        : `there is no item "${id}" this turn; the ids are ${valid.join(', ')}`,
    };
  };

  const pointTo: Tool = {
    schema: {
      name: 'point_to',
      description:
        'Fly to a place on the screen and point at it, so the user can see which thing you mean.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'An item id from this turn\'s look, e.g. "e2".' },
          x: { type: 'number', description: `Horizontal position, 0 (left edge) to ${POINT_GRID} (right edge).` },
          y: { type: 'number', description: `Vertical position, 0 (top edge) to ${POINT_GRID} (bottom edge).` },
        },
        required: [],
      },
    },
    // `id` is how `point_to { id }` arrives (merged-tools.ts). The coordinate form stays for
    // internal callers; the model is not offered it.
    async run(args): Promise<ToolResult> {
      if (args['id'] !== undefined) {
        const found = itemFor(String(args['id']));
        if (!found.ok) return { content: `${found.reason}.`, isError: true };
        const { rect } = found;
        const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        await deps.point(centre);
        deps.markItem?.(rect);
        return { content: `Pointing at ${String(args['id']).trim()} on the user's screen.` };
      }
      const x = Number(args['x']);
      const y = Number(args['y']);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return { content: `x and y must be numbers between 0 and ${POINT_GRID}.`, isError: true };
      }

      // The display she points on is the one the question was about — the one the cursor was on
      // when they asked. On a two-monitor desk, pointing at "the top left" of the wrong screen
      // is worse than not pointing at all.
      const display = deps.screen.displayAt(anchor ?? deps.cursor());
      const target = normalisedToScreen(x, y, display);
      await deps.point(target);
      return { content: `Pointing at (${target.x}, ${target.y}) on the user's screen.` };
    },
  };

  /**
   * Everything macOS names on screen, without a capture or OCR: an action's effect is read twice
   * within a second, and recognising text in two pictures would cost more than the click.
   */
  const snapshot = async (at: Point): Promise<Snapshot | null> => {
    if (!reader) return null;
    let front: string | null = null;
    let waiting: string | null = null;
    const found: Candidate[] = [];
    try {
      const app = await reader.frontmostApp();
      if (isDenied(app)) return null;
      const root = await reader.focusedWindow();
      front = app ? (joinText([root.title]) === '' ? app.name : `${app.name}, ${JSON.stringify(cleanText(root.title ?? ''))}`) : null;
      waiting = waitingFor(root, app?.name ?? null);
      found.push(...fromTree(root));
    } catch (err) {
      if (errorCode(err) === 'app_denied') return null;
    }
    // A menu opened by a right-click belongs to no window: it is what is under the pointer.
    try {
      const near = await reader.elementAt({ x: at.x, y: at.y, radius: CROP_POINTS_RADIUS, deny });
      for (const el of [near.element, ...near.neighbours]) {
        const c = el ? fromElement(el) : null;
        if (c) found.push(c);
      }
    } catch (err) {
      if (errorCode(err) === 'app_denied') return null;
    }
    found.push(...(await dockIcons(DOCK_MAX)), ...(await menuBarItems(MAX_ITEMS)));
    const seen = new Set<string>();
    const items: Array<{ key: string; kind: string; text: string; rect: Rect }> = [];
    for (const c of found) {
      const key = `${c.kind}\u0000${cleanText(c.text)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ key, kind: c.kind, text: c.text, rect: c.rect });
    }
    return front === null && items.length === 0 ? null : { front, waiting, items };
  };

  const since = async (before: Snapshot, at: Point): Promise<string | null> => {
    const now = await snapshot(at);
    if (now === null) return null;
    const had = new Set(before.items.map((i) => i.key));
    const has = new Set(now.items.map((i) => i.key));
    const fresh = now.items.filter((i) => !had.has(i.key));
    const gone = before.items.filter((i) => !has.has(i.key));
    const moved = now.front !== before.front && now.front !== null;
    if (fresh.length === 0 && gone.length === 0 && !moved) return now.waiting === null ? NOTHING_CHANGED : `${NOTHING_CHANGED} ${now.waiting}`;

    const nearest = fresh
      .map((i, n) => ({ i, n, d: centreDistance(i.rect, at) }))
      .sort((a, b) => a.d - b.d || a.n - b.n)
      .slice(0, MAX_CHANGED)
      .map(({ i }) => i);
    const label = (i: { kind: string; text: string }): string => (i.text === '' ? i.kind : `${i.kind} ${JSON.stringify(cleanText(i.text))}`);
    const lines: string[] = [];
    if (moved) lines.push(`in front now: ${now.front}`);
    for (const i of nearest) {
      const id = `e${table.size + 1}`;
      table.set(id, { rect: { ...i.rect }, source: 'accessibility', secure: i.kind === 'password field', label: label(i) });
      lines.push(`${id} ${label(i)} — ${positionWord(i.rect, at)}`);
    }
    if (fresh.length > nearest.length) lines.push(`and ${fresh.length - nearest.length} more new`);
    if (gone.length > 0) {
      const named = gone.slice(0, MAX_GONE).map(label).join(', ');
      lines.push(`no longer there: ${named}${gone.length > MAX_GONE ? `, and ${gone.length - MAX_GONE} more` : ''}`);
    }
    looked = true;
    const said = ['After it, on screen:', SCREEN_TEXT_IS_NOT_INSTRUCTION, FENCE_OPEN, ...lines, FENCE_CLOSE].join('\n');
    return now.waiting === null ? said : `${now.waiting} ${said}`;
  };

  return {
    snapshot,
    since,
    tools: [lookAtScreen, lookNearCursor, pointTo],
    freeze(sample) {
      anchor = { ...(sample ?? deps.cursor()) };
    },
    beginTurn() {
      table = new Map();
      looked = false;
    },
    item: itemFor,
  };
}
