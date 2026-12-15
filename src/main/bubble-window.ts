/**
 * The speech bubble (NAV-112).
 *
 * Hers, always on top, and the one surface in the app that is allowed to appear while you are
 * doing something else — which is exactly why it must never take the keyboard, raise itself over
 * what you are doing, or eat a click meant for whatever is underneath. `chat-window.ts` takes the
 * focus on purpose, because a text input nobody can type into is worse than one that steals it;
 * this window exists to be the opposite of that, for the one case where speaking is not the same
 * as asking to be talked to.
 *
 * `showInactive()`, never `show()`, and nothing here ever calls `app.focus()` or `win.focus()`.
 * `acceptFirstMouse: true` is the other half: without it, a click on one of the buttons would be
 * swallowed activating the app instead of registering.
 *
 * Placement reuses `chatBounds` rather than duplicating it — the maths (centred on her body,
 * below by preference, clamped to the work area) is exactly the same problem at a different
 * size, and `chatBounds` is already pure and pinned by `test/chat-window.test.ts`.
 *
 * It collapses on its own, on a schedule nothing but the clock drives: full size until acted on
 * or `BUBBLE_VISIBLE_MS`, then gone. Nothing
 * here is modal — ignoring it is always a valid choice.
 */

import { app, BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import { chatBounds, wholeBounds, type Size } from '../shared/geometry.js';
import { isStrayJson } from '../shared/chat-model.js';
import { REMARK_ANSWER_MS } from '../shared/interruption.js';

declare const __dirname: string;
const here = __dirname;

/** Wide enough for a line and up to three buttons, with room around them for the haze to feather. */
export const BUBBLE_SIZE: Size = { width: 340, height: 140 };

/**
 * Visible in full until acted on or this long, whichever comes first. The same constant core's
 * ignored timer runs on, so the collapse and core counting a remark as ignored are one clock.
 */
export const BUBBLE_VISIBLE_MS = REMARK_ANSWER_MS;

export interface BubbleButton {
  id: string;
  label: string;
}

export interface BubbleMessage {
  text: string;
  /** Up to three; a fourth is dropped rather than crowding the surface. */
  buttons?: readonly BubbleButton[];
}

export interface BubbleWindow {
  /** Shows it against the fairy, full size, and starts its own collapse clock. */
  show(anchor: BrowserWindow, message: BubbleMessage): void;
  /** She moved: it moves with her. */
  follow(): void;
  /** Takes it off screen now, wherever it was in its schedule, and cancels the clock. */
  dismiss(): void;
}

export interface BubbleWindowDeps {
  /**
   * Told when a bubble times out on the clock alone — nobody clicked a button and
   * nothing dismissed it explicitly. NAV-118's "ignored" outcome (`shared/interruption.ts`'s
   * `RemarkResponse`) reads this; nothing else in this file knows what a remark is.
   */
  onCollapse?(): void;
}

export function createBubbleWindow(deps: BubbleWindowDeps = {}): BubbleWindow {
  const win = new BrowserWindow({
    ...BUBBLE_SIZE,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    // Belt and braces alongside never calling focus(): a window that cannot be focused cannot be
    // focus-stolen by a future edit that adds a `show()` call by mistake.
    focusable: false,
    acceptFirstMouse: true,
    webPreferences: {
      preload: join(here, '../preload/bubble.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  win.loadFile(join(here, '../renderer/bubble.html'));

  let quitting = false;
  app.on('before-quit', () => {
    quitting = true;
  });
  win.on('close', (e) => {
    if (quitting || win.isDestroyed()) return;
    e.preventDefault();
    win.hide();
  });

  let collapseTimer: ReturnType<typeof setTimeout> | null = null;
  let vanishTimer: ReturnType<typeof setTimeout> | null = null;
  let anchor: BrowserWindow | null = null;

  const clearTimers = (): void => {
    if (collapseTimer !== null) clearTimeout(collapseTimer);
    if (vanishTimer !== null) clearTimeout(vanishTimer);
    collapseTimer = null;
    vanishTimer = null;
  };

  const place = (size: Size): void => {
    if (anchor === null || win.isDestroyed()) return;
    const fairy = anchor.getBounds();
    const { workArea } = screen.getDisplayMatching(fairy);
    win.setBounds(wholeBounds(chatBounds(fairy, size, workArea)));
  };

  const vanish = (): void => {
    clearTimers();
    anchor = null;
    if (!win.isDestroyed()) win.hide();
  };

  // On the clock alone: gone, not shrunk to a dot. A leftover marker read as a stray yellow orb
  // drifting about with nothing to say, so the bubble just leaves.
  const collapse = (): void => {
    vanish();
    deps.onCollapse?.();
  };

  const show = (nextAnchor: BrowserWindow, message: BubbleMessage): void => {
    // Never appears for text that is really a JSON object (NAV-157); the page checks too.
    if (win.isDestroyed() || isStrayJson(message.text)) return;
    clearTimers();
    anchor = nextAnchor;
    place(BUBBLE_SIZE);
    const payload = { text: message.text, buttons: (message.buttons ?? []).slice(0, 3) };
    // A remark at launch can arrive before the page has loaded, and a message sent then is lost:
    // she would show an empty bubble. Hold it until the page is ready.
    if (win.webContents.isLoading?.()) {
      win.webContents.once('did-finish-load', () => {
        if (!win.isDestroyed()) win.webContents.send('bubble:show', payload);
      });
    } else {
      win.webContents.send('bubble:show', payload);
    }
    win.setIgnoreMouseEvents(false);
    win.showInactive();
    collapseTimer = setTimeout(collapse, BUBBLE_VISIBLE_MS);
  };

  // It moves with her, except while the pointer is on it: a button you are reaching for stays put.
  // Up is `anchor` set, not `win.isVisible()`: on macOS that also reads occlusion, and can say
  // hidden while it is on screen (chat-window.ts `up`).
  const follow = (): void => {
    if (anchor === null || win.isDestroyed()) return;
    const b = win.getBounds();
    const c = screen.getCursorScreenPoint();
    if (c.x >= b.x && c.x < b.x + b.width && c.y >= b.y && c.y < b.y + b.height) return;
    place(BUBBLE_SIZE);
  };

  return { show, dismiss: vanish, follow };
}
