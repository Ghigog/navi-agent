/**
 * The chat window.
 *
 * A second window rather than a panel inside the overlay, and that is forced rather than
 * chosen: the overlay is click-through by default and a click-through window cannot receive a
 * keystroke (see click-through.ts and ADR 0001). A text input inside it could never be typed
 * into. So the overlay stays a fairy you can see through, and this is the surface you talk to.
 *
 * It is placed against the fairy the first time it opens, and after that it stays where it is (or
 * wherever it is dragged): the pill never moves by itself. She flies to it instead, so her bubble
 * still grows out of her. The summon key is the exception: it opens the pill under the cursor,
 * and she flies to its side (the left, or the right near the edge of the screen). The placement maths is pure and lives in shared/geometry.ts, where it
 * can be tested without a display.
 */

import { app, BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import { besideChat, bubblePlacement, CHAT_GAP, chatAtCursor, chatBounds, INTERACTIVE_RADIUS, onTriforce, type Point, type Size, type SpeechGlass } from '../shared/geometry.js';
import { createSpeechPane } from './speech-glass.js';

declare const __dirname: string;
const here = __dirname;

/**
 * The patch of air her whisper surface floats in: wide enough for a paragraph in her bubble,
 * tall enough for a bubble, a card and the pill. It is transparent and click-through everywhere
 * except over the glass, so its size costs nothing outside what is drawn.
 */
export const CHAT_SIZE: Size = { width: 448, height: 440 };

export interface ChatWindowOptions {
  /**
   * Called whenever the panel opens or closes. Following pauses while it is open (NAV-102):
   * the panel is placed against her once, on open, so a fairy who kept following would walk
   * off and leave it behind — or drag it around while you are typing into it.
   */
  onVisibility?: (open: boolean) => void;
  /** Where her body belongs beside the pill, each time it opens: she flies there. */
  onSpot?: (spot: Point) => void;
  /** It was dragged by this much: anything beside it (a panel) moves with it. */
  onMoved?: (dx: number, dy: number) => void;
  /** It lost the keyboard. */
  onBlur?: () => void;
}

export interface ChatWindow {
  /** Opens it under `at` (the cursor) when given, else where it last was (or against her), and puts the caret in the input. */
  show(anchor: BrowserWindow, at?: Point): void;
  /**
   * The voice column is up and its triforce's top centre is at `top` (window points): she stands
   * on it. Null when it folds back: she returns to her spot beside the pill.
   */
  perch(top: Point | null): void;
  hide(): void;
  toggle(anchor: BrowserWindow): void;
  /**
   * The summon key. Opens it when closed, under `at` (the cursor) when given; when it is already up, the renderer decides (bring the
   * pill back, or put an empty one away), because only it knows whether she is mid-sentence.
   */
  summon(anchor: BrowserWindow, at?: Point): void;
  /** True while the pointer is over the glass: only then does the window take clicks. */
  setSolid(solid: boolean): void;
  /** Where her bubble is and how visible, so real glass can sit under it (macOS only). */
  setSpeechGlass(glass: SpeechGlass | null): void;
  /** The desktop changed: put the glass under her bubble back, frost and all. */
  restoreGlass(): void;
  isOpen(): boolean;
  /** Where the window is on screen, so a panel can sit beside its pill. */
  bounds(): Electron.Rectangle | null;
  /** Gives the keyboard back to the pill, after a panel beside it closes. */
  refocus(): void;
  /** Holding the glass: main follows the cursor from where the drag started. */
  drag(phase: 'start' | 'move' | 'end'): void;
  isFocused(): boolean;
  /** Sends to the chat renderer, if it is still there. */
  send(channel: string, payload?: unknown): void;
}

export function createChatWindow(opts: ChatWindowOptions = {}): ChatWindow {
  const win = new BrowserWindow({
    ...CHAT_SIZE,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    webPreferences: {
      preload: join(here, '../preload/chat.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // Her reply keeps typing while you are on another desktop: a throttled page runs its
      // timers once a second, which is the fallback her words lean on when frames stop (frame.ts).
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  // macOS can clear a window's place on every desktop when it is moved (see `FollowWindow` in
  // follow.ts), so this runs again after every move. Left on one desktop, the open pill keeps her
  // paused beside it while she is carried to the next one, where she stands frozen with no pill.
  const everywhere = (): void => win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  everywhere();
  win.loadFile(join(here, '../renderer/chat.html'));
  // Its warnings and errors go to desktop.log with the rest of the app's console: a take that
  // never arrives (a microphone that would not open) is otherwise invisible.
  win.webContents.on('console-message', (event) => {
    const { level, message } = event as unknown as { level: string | number; message: string };
    if (level === 'warning' || level === 'error' || level === 2 || level === 3) console.error(`chat: ${message}`);
  });
  const pane = process.platform === 'darwin' ? createSpeechPane() : null;
  win.on('hide', () => pane?.hide());

  // Closing the chat window is closing the chat, not quitting Navi. The overlay is the app.
  // The flag is what stops that from also making Navi unquittable: without it the same
  // handler cancels the close that quitting sends, and the process never exits.
  let quitting = false;
  app.on('before-quit', () => {
    quitting = true;
  });
  win.on('close', (e) => {
    if (quitting || win.isDestroyed()) return;
    e.preventDefault();
    win.hide();
  });

  win.on('blur', () => opts.onBlur?.());

  /**
   * Where it is, which edge the pill is pinned to, and whether she sits beside it (opened at the
   * cursor) or off that edge (opened against her). Set on open, then only by dragging.
   */
  type Placed = { x: number; y: number; side: 'above' | 'below'; beside: boolean };
  let placed: Placed | null = null;

  const inside = (x: number, y: number): Point => {
    const { workArea: a } = screen.getDisplayMatching({ x, y, ...CHAT_SIZE });
    return {
      x: Math.min(Math.max(x, a.x), a.x + Math.max(0, a.width - CHAT_SIZE.width)),
      y: Math.min(Math.max(y, a.y), a.y + Math.max(0, a.height - CHAT_SIZE.height)),
    };
  };

  /** The triforce's top centre while the voice column listens, in window points; else null. */
  let perched: Point | null = null;

  /** Where her body goes: centred on the window, just off the edge her bubble grows towards. */
  const spot = (p: Placed): Point => {
    if (perched) {
      const { workArea } = screen.getDisplayMatching({ x: p.x, y: p.y, ...CHAT_SIZE });
      return onTriforce(p, perched, workArea);
    }
    if (p.beside) {
      const { workArea } = screen.getDisplayMatching({ x: p.x, y: p.y, ...CHAT_SIZE });
      return besideChat({ x: p.x, y: p.y, ...CHAT_SIZE }, p.side, workArea);
    }
    const y = p.side === 'below' ? p.y - INTERACTIVE_RADIUS - CHAT_GAP : p.y + CHAT_SIZE.height + INTERACTIVE_RADIUS + CHAT_GAP;
    const { bounds: d } = screen.getDisplayMatching({ x: p.x, y: p.y, ...CHAT_SIZE });
    const r = INTERACTIVE_RADIUS;
    return { x: p.x + CHAT_SIZE.width / 2, y: Math.min(Math.max(y, d.y + r), d.y + d.height - r) };
  };

  const place = (anchor: BrowserWindow, at?: Point): void => {
    // A fresh opening is the wide pill until the renderer says the voice column is up.
    perched = null;
    if (at) {
      const { workArea } = screen.getDisplayNearestPoint(at);
      placed = { ...chatAtCursor(at, CHAT_SIZE, workArea), beside: true };
    } else if (placed === null) {
      const fairy = anchor.getBounds();
      const bounds = chatBounds(fairy, CHAT_SIZE, screen.getDisplayMatching(fairy).workArea);
      placed = { x: bounds.x, y: bounds.y, side: bubblePlacement(fairy, bounds).side, beside: false };
    } else {
      // A display may have gone since: keep it on one that is there.
      placed = { ...placed, ...inside(placed.x, placed.y) };
    }
    win.setBounds({ x: placed.x, y: placed.y, ...CHAT_SIZE });
    everywhere();
    // She is on her way to her spot beside it, so that is where the tail points.
    const her = spot(placed);
    win.webContents.send('chat:placement', { side: placed.side, tailX: Math.round(her.x - placed.x) });
    opts.onSpot?.(her);
  };

  let dragging: { cursor: Point; at: Point } | null = null;
  const drag = (phase: 'start' | 'move' | 'end'): void => {
    if (win.isDestroyed()) return;
    const cursor = screen.getCursorScreenPoint();
    if (phase === 'start') {
      const b = win.getBounds();
      dragging = { cursor, at: { x: b.x, y: b.y } };
      return;
    }
    if (dragging === null) return;
    const before = win.getBounds();
    const next = inside(dragging.at.x + cursor.x - dragging.cursor.x, dragging.at.y + cursor.y - dragging.cursor.y);
    if (next.x !== before.x || next.y !== before.y) {
      win.setPosition(next.x, next.y);
      everywhere();
      opts.onMoved?.(next.x - before.x, next.y - before.y);
    }
    placed = { x: next.x, y: next.y, side: placed?.side ?? 'below', beside: placed?.beside ?? false };
    if (phase === 'end') {
      dragging = null;
      opts.onSpot?.(spot(placed));
    }
  };

  const isOpen = (): boolean => !win.isDestroyed() && win.isVisible();

  const show = (anchor: BrowserWindow, at?: Point): void => {
    if (win.isDestroyed()) return;
    place(anchor, at);
    // Transparent air, not a panel: clicks pass through until the pointer is over the glass.
    win.setIgnoreMouseEvents(true, { forward: true });
    win.show();
    // The hotkey is global, so Navi is usually in the background when this runs, and on macOS
    // showing a window in a background app does not give it the keyboard. Without this the
    // panel appears and what you type goes to whatever you were using before. It also means the
    // window can actually blur later — showing it without focus (NAV-182 first tried this, for
    // listening) left it with no focus to ever lose, so "click away and it goes" never fired and
    // it stayed up forever.
    app.focus({ steal: true });
    win.focus();
    win.webContents.send('chat:focus');
    opts.onVisibility?.(true);
  };

  const hide = (): void => {
    if (win.isDestroyed()) return;
    win.hide();
    opts.onVisibility?.(false);
  };

  return {
    isOpen,
    bounds: () => (win.isDestroyed() ? null : win.getBounds()),
    refocus: () => {
      if (isOpen()) win.focus();
    },
    show,
    hide,
    toggle: (anchor) => (isOpen() ? hide() : show(anchor)),
    summon: (anchor, at) => {
      if (!isOpen()) return show(anchor, at);
      app.focus({ steal: true });
      win.focus();
      win.webContents.send('chat:summon');
    },
    setSpeechGlass: (glass) => pane?.update(win, glass),
    restoreGlass: () => pane?.restore(win),
    perch: (top) => {
      perched = top;
      if (placed && isOpen()) opts.onSpot?.(spot(placed));
    },
    setSolid: (solid) => {
      if (!win.isDestroyed()) win.setIgnoreMouseEvents(!solid, { forward: true });
    },
    drag,
    isFocused: () => !win.isDestroyed() && win.isFocused(),
    send: (channel, payload) => {
      if (!win.isDestroyed()) win.webContents.send(channel, payload);
    },
  };
}
