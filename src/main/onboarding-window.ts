/**
 * The first-run window (NAV-92).
 *
 * No window you can see: a clear pane in the middle of the screen, just big enough for the letter,
 * so the envelope and then the letter lie on the desktop itself. Kept to that size because a clear
 * window the size of the screen costs every frame of her animation. Clicks pass through everywhere except over them (`setSolid`, from
 * the page). It is the one window that may open on its own, on first launch, because a new user
 * has no way to know it exists.
 */

import { app, BrowserWindow, screen } from 'electron';
import { join } from 'node:path';

declare const __dirname: string;
const here = __dirname;

export interface OnboardingWindow {
  show(): void;
  hide(): void;
  isOpen(): boolean;
  send(channel: string, payload?: unknown): void;
  /** Clicks land on the page (over the envelope or letter) or pass through to the desktop. */
  setSolid(solid: boolean): void;
  /** A point in the page, on the screen. Null while the window is not built. */
  toScreen(point: { x: number; y: number }): { x: number; y: number } | null;
}

/** The pane: the letter's width with room for its shadow, and as tall as the screen allows. */
const PANE = { width: 620, height: 860 };

export function createOnboardingWindow(): OnboardingWindow {
  let win: BrowserWindow | null = null;
  let quitting = false;
  app.on('before-quit', () => {
    quitting = true;
  });

  const build = (): BrowserWindow => {
    // Centred on the screen the pointer is on, below the menu bar.
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(PANE.width, area.width);
    const height = Math.min(PANE.height, area.height);
    const next = new BrowserWindow({
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.round(area.y + (area.height - height) / 2),
      width,
      height,
      show: false,
      title: 'Navi',
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      fullscreenable: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: join(here, '../preload/onboarding.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        // The envelope rustles before anyone has clicked anything.
        autoplayPolicy: 'no-user-gesture-required',
      },
    });

    // Closing the guide closes the guide. The overlay is the app.
    next.on('close', (e) => {
      if (quitting) return;
      e.preventDefault();
      next.hide();
    });

    next.setAlwaysOnTop(true, 'floating');
    next.setIgnoreMouseEvents(true, { forward: true });

    next.loadFile(join(here, '../renderer/onboarding.html'));
    return next;
  };

  return {
    isOpen: () => win !== null && !win.isDestroyed() && win.isVisible(),
    show() {
      const fresh = win === null || win.isDestroyed();
      if (fresh) win = build();
      const w = win!;
      // Not before it has painted: a clear window shown early is a dark one for a moment.
      const reveal = (): void => {
        w.show();
        app.focus({ steal: true });
        w.focus();
      };
      if (fresh) w.once('ready-to-show', reveal);
      else reveal();
    },
    hide() {
      if (win !== null && !win.isDestroyed()) win.hide();
    },
    setSolid(solid) {
      if (win !== null && !win.isDestroyed()) win.setIgnoreMouseEvents(!solid, { forward: true });
    },
    toScreen(point) {
      if (win === null || win.isDestroyed()) return null;
      const content = win.getContentBounds();
      return { x: content.x + point.x, y: content.y + point.y };
    },
    send(channel, payload) {
      if (win !== null && !win.isDestroyed()) win.webContents.send(channel, payload);
    },
  };
}
