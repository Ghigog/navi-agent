/**
 * The chat window.
 *
 * A second window rather than a panel inside the overlay, and that is forced rather than
 * chosen: the overlay is click-through by default and a click-through window cannot receive a
 * keystroke (see click-through.ts and ADR 0001). A text input inside it could never be typed
 * into. So the overlay stays a fairy you can see through, and this is the surface you talk to.
 *
 * The window is transparent air over the whole screen it opens on, click-through except over the
 * glass. The pill (with its cards and checklist) sits in a `CHAT_SIZE` box inside it: under the
 * cursor when the summon key opens it, against her the first time it opens otherwise, and after
 * that where it was left or dragged. The pill never moves by itself.
 *
 * She is never sent to the pill. She keeps following the mouse at her mood's distance the whole
 * time it is up, and her speech bubble follows her: main tells the page where she is on every
 * move (`her`), and the page places the bubble beside her (shared/geometry.ts `speechNearHer`).
 * That is why the window covers the screen: the bubble has to be able to go wherever she does.
 */

import { app, BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import { bubblePlacement, chatAtCursor, chatBounds, coversHer, speechPaneBounds, wholeBounds, type Point, type Size, type SpeechGlass } from '../shared/geometry.js';
import { createSpeechPane } from './speech-glass.js';
import { rememberFrontmost } from './give-back.js';

declare const __dirname: string;
const here = __dirname;

/**
 * The box the pill, its cards and its checklist sit in, inside the window: wide enough for a
 * card, tall enough for a card, the checklist and the pill.
 */
export const CHAT_SIZE: Size = { width: 448, height: 440 };

/** How near her body's centre her bubble may come on screen before it counts as on her. */
const COVER_RADIUS = 18;
/** How long it may stay there before the page is told again: placing it takes a frame or two. */
const COVER_GRACE_MS = 250;

export interface ChatWindowOptions {
  /** Called whenever the chat opens or closes. She keeps following the mouse either way. */
  onVisibility?: (open: boolean) => void;
  /** It was dragged by this much: anything beside it (a panel) moves with it. */
  onMoved?: (dx: number, dy: number) => void;
  /** It lost the keyboard. */
  onBlur?: () => void;
}

export interface ChatWindow {
  /** Opens it under `at` (the cursor) when given, else where it last was (or against her), and puts the caret in the input. */
  show(anchor: BrowserWindow, at?: Point): void;
  /** She moved: her body's centre on screen. Her bubble follows her. */
  her(body: Point): void;
  hide(): void;
  /**
   * She is speaking on her own while it is closed: brings the window up for her bubble alone,
   * beside her, without the pill and without taking focus or switching desktops. Once her words
   * have evaporated the page puts it away again, as after any reply.
   */
  speak(anchor: BrowserWindow): void;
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
  /** Where the window is on screen, so a panel can sit beside its pill (the page gives the pill's box in it). */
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
    // The press that brings Navi forward also starts a selection on her words, not just the next one.
    acceptFirstMouse: true,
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
  // follow.ts), so this runs again after every move. Left on one desktop, the open pill and her
  // bubble stay behind while she is carried to the next one.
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
  /**
   * Whether it is up, as we put it. Not `win.isVisible()`, nor the 'show'/'hide' events: on macOS
   * Electron folds the window's occlusion state into both (its IsVisible compares the occlusion
   * bitmask for equality), so this transparent window can read as hidden while her bubble is on
   * screen: desktop.log had "her bubble is up … (window hidden)" on 12 Dec 2026. Her moves were
   * dropped for as long as that lasted, so the bubble stayed put while she flew into it
   * (Nico, 15 Dec 2026).
   */
  let up = false;
  win.on('hide', () => pane?.hide());
  // Uncovered again: the glass under her bubble comes back with it.
  win.on('show', () => {
    if (up && bubbleUp) pane?.update(win, lastGlass);
  });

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
    up = false;
    win.hide();
  });

  win.on('blur', () => opts.onBlur?.());
  // Taking the keyboard (the summon key, or a click on the pill or one of her cards) makes it yours.
  win.on('focus', () => {
    speakingOnly = false;
  });

  /**
   * The pill's box on screen, and which edge of it the pill is pinned to. Set on open, then only
   * by dragging.
   */
  type Placed = { x: number; y: number; side: 'above' | 'below' };
  let placed: Placed | null = null;

  /** Keeps the pill's box inside the window (the screen it opened on). */
  const inside = (x: number, y: number): Point => {
    const a = win.getBounds();
    return {
      x: Math.min(Math.max(x, a.x), a.x + Math.max(0, a.width - CHAT_SIZE.width)),
      y: Math.min(Math.max(y, a.y), a.y + Math.max(0, a.height - CHAT_SIZE.height)),
    };
  };

  /** Tells the page where the pill's box is, in window points. */
  const sendPlacement = (): void => {
    if (placed === null || win.isDestroyed()) return;
    const a = win.getBounds();
    win.webContents.send('chat:placement', { side: placed.side, x: placed.x - a.x, y: placed.y - a.y, ...CHAT_SIZE });
  };

  /** Her body's centre in window points, as last sent: logged beside her bubble so a bubble far from her shows. */
  let lastHer: Point | null = null;
  /** Her body's centre on screen, as last sent. */
  let lastBody: Point | null = null;
  const sendHer = (body: Point): void => {
    if (win.isDestroyed()) return;
    const a = win.getBounds();
    lastBody = { x: body.x, y: body.y };
    lastHer = { x: Math.round(body.x - a.x), y: Math.round(body.y - a.y) };
    const cursor = screen.getCursorScreenPoint();
    win.webContents.send('chat:her', {
      x: Math.round(body.x - a.x),
      y: Math.round(body.y - a.y),
      pointer: { x: cursor.x - a.x, y: cursor.y - a.y },
    });
  };

  const place = (anchor: BrowserWindow, at?: Point): void => {
    if (at) {
      placed = chatAtCursor(at, CHAT_SIZE, screen.getDisplayNearestPoint(at).workArea);
    } else if (placed === null) {
      const fairy = anchor.getBounds();
      const bounds = chatBounds(fairy, CHAT_SIZE, screen.getDisplayMatching(fairy).workArea);
      placed = { x: bounds.x, y: bounds.y, side: bubblePlacement(fairy, bounds).side };
    }
    // The window is the whole work area of the screen the pill is on (one that is still there).
    const { workArea } = screen.getDisplayMatching({ x: placed.x, y: placed.y, ...CHAT_SIZE });
    win.setBounds(wholeBounds(workArea));
    everywhere();
    placed = { ...placed, ...inside(placed.x, placed.y) };
    sendPlacement();
    const fairy = anchor.getBounds();
    sendHer({ x: fairy.x + fairy.width / 2, y: fairy.y + fairy.height / 2 });
    // The glass is its own window: moved with this one now, not on the page's next report, which
    // never comes if her bubble sits at the same spot in the new window.
    if (bubbleUp) pane?.update(win, lastGlass);
  };

  let dragging: { cursor: Point; at: Point } | null = null;
  const drag = (phase: 'start' | 'move' | 'end'): void => {
    if (win.isDestroyed() || placed === null) return;
    const cursor = screen.getCursorScreenPoint();
    if (phase === 'start') {
      dragging = { cursor, at: { x: placed.x, y: placed.y } };
      return;
    }
    if (dragging === null) return;
    const next = inside(dragging.at.x + cursor.x - dragging.cursor.x, dragging.at.y + cursor.y - dragging.cursor.y);
    if (next.x !== placed.x || next.y !== placed.y) {
      const dx = next.x - placed.x;
      const dy = next.y - placed.y;
      placed = { ...placed, ...next };
      sendPlacement();
      opts.onMoved?.(dx, dy);
    }
    if (phase === 'end') dragging = null;
  };

  const isOpen = (): boolean => !win.isDestroyed() && up;
  let bubbleUp = false;
  /** The last report of her bubble's box, so the glass can be put back under it when the window moves. */
  let lastGlass: SpeechGlass | null = null;
  /**
   * Up for her bubble alone (`speak`), not opened by you: then nothing on it is yours, and the
   * window can go to whichever screen she flies to. With the pill open it stays where the pill is.
   */
  let speakingOnly = false;
  let speaker: BrowserWindow | null = null;

  const show = (anchor: BrowserWindow, at?: Point): void => {
    if (win.isDestroyed()) return;
    speakingOnly = false;
    place(anchor, at);
    // Transparent air, not a panel: clicks pass through until the pointer is over the glass.
    win.setIgnoreMouseEvents(true, { forward: true });
    up = true;
    win.show();
    // The hotkey is global, so Navi is usually in the background when this runs, and on macOS
    // showing a window in a background app does not give it the keyboard. Without this the
    // panel appears and what you type goes to whatever you were using before. It also means the
    // window can actually blur later — showing it without focus (NAV-182 first tried this, for
    // listening) left it with no focus to ever lose, so "click away and it goes" never fired and
    // it stayed up forever.
    rememberFrontmost();
    app.focus({ steal: true });
    win.focus();
    win.webContents.send('chat:focus');
    opts.onVisibility?.(true);
  };

  const speak = (anchor: BrowserWindow): void => {
    if (win.isDestroyed() || isOpen()) return;
    speakingOnly = true;
    speaker = anchor;
    // Beside her, on her screen: the pill's last place may be on another one.
    if (!sameScreen(anchor.getBounds())) placed = null;
    place(anchor);
    win.setIgnoreMouseEvents(true, { forward: true });
    up = true;
    win.showInactive();
  };

  /**
   * The page never leaves her bubble on her, so if it is on her on screen, the page has the
   * wrong idea of where she is: tell it again, and say so in desktop.log once per bubble.
   */
  let coverLogged = false;
  /** When her bubble was first seen on her, or null: it lags her by a frame or so on its own. */
  let coveredSince: number | null = null;
  const checkCover = (): void => {
    const box = !bubbleUp || lastBody === null || lastGlass === null || lastGlass.opacity < 0.95 || win.isDestroyed()
      ? null : speechPaneBounds(win.getBounds(), lastGlass);
    // A few px short of her radius: rounding between the page and the screen is not a cover.
    if (box === null || lastBody === null || !coversHer(box, box, lastBody, COVER_RADIUS)) {
      coveredSince = null;
      return;
    }
    const now = Date.now();
    if (coveredSince === null) {
      coveredSince = now;
      // She may have stopped right there: nothing else would look again.
      setTimeout(checkCover, COVER_GRACE_MS + 20);
    }
    if (now - coveredSince < COVER_GRACE_MS) return;
    if (!coverLogged) {
      coverLogged = true;
      console.log(`chat: her bubble was on her (bubble at ${box.x},${box.y} ${box.width}x${box.height} on screen, she is at ${Math.round(lastBody.x)},${Math.round(lastBody.y)}); told the page where she is again`);
    }
    sendHer(lastBody);
  };

  /** Whether a box is on the screen this window covers. */
  const sameScreen = (box: Electron.Rectangle): boolean =>
    screen.getDisplayMatching(box).id === screen.getDisplayMatching(win.getBounds()).id;

  const hide = (): void => {
    if (win.isDestroyed()) return;
    speakingOnly = false;
    up = false;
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
    speak,
    toggle: (anchor) => (isOpen() ? hide() : show(anchor)),
    summon: (anchor, at) => {
      if (!isOpen()) return show(anchor, at);
      rememberFrontmost();
      app.focus({ steal: true });
      win.focus();
      win.webContents.send('chat:summon');
    },
    setSpeechGlass: (glass) => {
      // Her bubble coming and going, in desktop.log: a reply heard but never seen can be checked
      // against whether the bubble was up, and whether its window was showing at the time.
      const showing = glass !== null && glass.opacity > 0;
      if (showing !== bubbleUp) {
        bubbleUp = showing;
        coverLogged = false;
        console.log(showing
          ? `chat: her bubble is up at ${Math.round(glass!.x)},${Math.round(glass!.y)}${lastHer ? `, she is at ${lastHer.x},${lastHer.y}` : ''} (window ${isOpen() ? 'showing' : 'hidden'})`
          : 'chat: her bubble is gone');
      }
      lastGlass = glass;
      pane?.update(win, glass);
      checkCover();
    },
    restoreGlass: () => pane?.restore(win),
    her: (body) => {
      if (!isOpen()) return;
      // Speaking on her own and carried onto another screen: her words go with her, glass and all.
      if (speakingOnly && speaker && !speaker.isDestroyed() && !sameScreen({ x: Math.round(body.x), y: Math.round(body.y), width: 1, height: 1 })) {
        placed = null;
        place(speaker);
        return;
      }
      sendHer(body);
      checkCover();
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
