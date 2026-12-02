/**
 * The first-run window (NAV-92).
 *
 * No window you can see: a clear pane over the whole desktop, so the envelope and then the letter
 * lie on the desktop itself. Clicks pass through everywhere except over them (`setSolid`, from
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

/** `onHide`: the window went away, whether finished, closed or hidden. */
export function createOnboardingWindow(opts: { onHide?: () => void } = {}): OnboardingWindow {
  let win: BrowserWindow | null = null;
  let quitting = false;
  app.on('before-quit', () => {
    quitting = true;
  });

  const build = (): BrowserWindow => {
    // The screen the pointer is on, below the menu bar.
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const next = new BrowserWindow({
      ...area,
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

    next.on('hide', () => opts.onHide?.());
    next.setAlwaysOnTop(true, 'floating');
    next.setIgnoreMouseEvents(true, { forward: true });

    next.loadFile(join(here, '../renderer/onboarding.html'));
    return next;
  };

  return {
    isOpen: () => win !== null && !win.isDestroyed() && win.isVisible(),
    show() {
      if (win === null || win.isDestroyed()) win = build();
      win.show();
      app.focus({ steal: true });
      win.focus();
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
