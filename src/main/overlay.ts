/**
 * The overlay window.
 *
 * Every option here was verified by the NAV-94 spike on macOS before the port began; see
 * ADR 0001 for the measured results. Change one and you are changing something that was tested,
 * so re-run the spike's checks rather than assuming.
 */

import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import { FOLLOW_OFFSET } from '../shared/motion.js';

// The main bundle is emitted as CommonJS, so `__dirname` is the path that survives bundling.
// `import.meta.url` does not: esbuild leaves it undefined in a CJS output and the window then
// loads nothing, silently.
declare const __dirname: string;
const here = __dirname;

export const SIZE = 100;

/**
 * She launches where she will be standing a moment later: at the follow offset from the
 * cursor. `main/follow.ts` takes over from here and keeps her there (NAV-102).
 *
 * `boxed` is first run: she is created but not shown, because she is still in the envelope.
 */
export function createOverlay(opts: { boxed?: boolean } = {}): BrowserWindow {
  const cursor = screen.getCursorScreenPoint();

  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    show: !opts.boxed,
    x: Math.round(cursor.x + FOLLOW_OFFSET.x),
    y: Math.round(cursor.y + FOLLOW_OFFSET.y),
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // She is drawn and ready while still in the envelope, so she appears the moment she is let out.
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');

  // macOS native fullscreen still moves the focused app to its own Space and leaves the overlay
  // behind. That is deliberate and wanted: NAV-96 requires ambient presence never to interrupt
  // a full-screen presentation, so the OS enforces a rule the design already had.
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });

  win.loadFile(join(here, '../renderer/index.html'));
  return win;
}
