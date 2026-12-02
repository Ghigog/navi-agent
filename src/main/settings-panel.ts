/**
 * The panel a triforce piece opens: one Settings page, in the pill's own glass, beside the pill.
 *
 * The same page as the Settings window (`renderer/settings.html`, loaded with `?panel=1`), so
 * there is one copy of every control. It is frameless and transparent like the chat window; the
 * page draws the glass, reports its height, and the panel grows to fit it. It sits on the side of
 * the pill away from her, and goes when it loses focus, the way a menu does.
 */

import { app, BrowserWindow, screen, type Rectangle } from 'electron';
import { join } from 'node:path';

declare const __dirname: string;
const here = __dirname;

const WIDTH = 400;
const GAP = 8;
/** A press on the piece that is already open lands just after the blur that closed it. */
const TOGGLE_MS = 350;

export interface SettingsPanel {
  /** Opens `page` against the pill (screen coordinates). Pressing the open page's piece closes it. */
  toggle(page: string, pill: Rectangle, side: 'above' | 'below'): void;
  close(): void;
  /** The page shown, or null when closed. */
  page(): string | null;
  /** The page's own height, so the panel fits it. */
  fit(height: number): void;
  owns(sender: Electron.WebContents): boolean;
  send(channel: string, payload?: unknown): void;
}

export interface SettingsPanelOptions {
  /** The open page changed (null: closed). The chat lights the piece and keeps its pill. */
  onChange(page: string | null): void;
}

export function createSettingsPanel(opts: SettingsPanelOptions): SettingsPanel {
  let win: BrowserWindow | null = null;
  let shown: string | null = null;
  let anchor: { pill: Rectangle; side: 'above' | 'below' } | null = null;
  let closed: { page: string; at: number } | null = null;
  let height = 320;

  const build = (): BrowserWindow => {
    const next = new BrowserWindow({
      width: WIDTH,
      height,
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      fullscreenable: false,
      webPreferences: {
        preload: join(here, '../preload/settings.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    next.setAlwaysOnTop(true, 'screen-saver');
    next.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    next.on('blur', () => close());
    next.loadFile(join(here, '../renderer/settings.html'), { query: { panel: '1' } });
    return next;
  };

  /** Beside the pill, away from her, inside the screen it is on. */
  const place = (): void => {
    if (!win || win.isDestroyed() || !anchor) return;
    const { pill, side } = anchor;
    const area = screen.getDisplayMatching(pill).workArea;
    const width = Math.max(WIDTH, pill.width);
    const h = Math.min(height, area.height - 2 * GAP);
    let x = Math.round(pill.x + (pill.width - width) / 2);
    let y = side === 'above' ? pill.y - GAP - h : pill.y + pill.height + GAP;
    // No room on her far side: the near side, then whatever fits.
    if (y < area.y) y = pill.y + pill.height + GAP;
    if (y + h > area.y + area.height) y = Math.max(area.y, pill.y - GAP - h);
    x = Math.min(Math.max(x, area.x + GAP), area.x + area.width - width - GAP);
    win.setBounds({ x, y: Math.round(y), width, height: h });
  };

  function close(): void {
    if (shown === null) return;
    closed = { page: shown, at: Date.now() };
    shown = null;
    if (win && !win.isDestroyed()) win.hide();
    opts.onChange(null);
  }

  return {
    toggle(page, pill, side) {
      const recent = closed !== null && closed.page === page && Date.now() - closed.at < TOGGLE_MS;
      if (shown === page || recent) {
        close();
        return;
      }
      const fresh = win === null || win.isDestroyed();
      if (fresh) win = build();
      const w = win!;
      anchor = { pill, side };
      shown = page;
      if (fresh || w.webContents.isLoading()) w.webContents.once('did-finish-load', () => w.webContents.send('settings:page', page));
      else w.webContents.send('settings:page', page);
      place();
      w.show();
      app.focus({ steal: true });
      w.focus();
      opts.onChange(page);
    },
    close,
    page: () => shown,
    fit(h) {
      if (!Number.isFinite(h) || h <= 0) return;
      height = Math.round(h);
      place();
    },
    owns: (sender) => win !== null && !win.isDestroyed() && win.webContents === sender,
    send(channel, payload) {
      if (win !== null && !win.isDestroyed()) win.webContents.send(channel, payload);
    },
  };
}
