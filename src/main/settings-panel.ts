/**
 * The panel a triforce piece opens: one Settings page, in the pill's own glass, beside the pill.
 *
 * The same page as the Settings window (`renderer/settings.html`, loaded with `?panel=1`), so
 * there is one copy of every control. It is frameless and transparent like the chat window; the
 * page draws the glass, reports its height, and the panel grows to fit it. It sits on the side of
 * the pill away from her. It stays until you click away from it (a click on the pill keeps it),
 * and moves only when it is dragged, with the pill.
 */

import { whole, wholeBounds } from '../shared/geometry.js';
import { app, BrowserWindow, screen, type Rectangle } from 'electron';
import { join } from 'node:path';

declare const __dirname: string;
const here = __dirname;

const WIDTH = 420;
const GAP = 10;
/**
 * How tall a page might turn out to be, for the one-time decision below — before the real page
 * has reported its own height (`fit`), the window is still at last page's height or the 320
 * default. Deciding "above" on that number, near the top of the screen, picks a side there is
 * not really room for once the real, usually taller, page lays out and the window grows into
 * the menu bar. Probing with a generous height instead means that decision needs real room.
 */
const ROOM_PROBE = 420;
/** The page pads the glass by this much inside the window, for its haze (settings.html). */
const HAZE = 14;
/** A press on the piece that is already open lands just after the blur that closed it. */
const TOGGLE_MS = 350;

export interface SettingsPanel {
  /** Opens `page` against the pill (screen coordinates). Pressing the open page's piece closes it. */
  toggle(page: string, pill: Rectangle, side: 'above' | 'below', from: { x: number; y: number }): void;
  close(): void;
  /** The page shown, or null when closed. */
  page(): string | null;
  /** The page's own height, so the panel fits it. */
  fit(height: number): void;
  owns(sender: Electron.WebContents): boolean;
  isFocused(): boolean;
  bounds(): Rectangle | null;
  /** Moves with the pill when it is dragged. */
  moveBy(dx: number, dy: number): void;
  send(channel: string, payload?: unknown): void;
}

export interface SettingsPanelOptions {
  /** The open page changed (null: closed). The chat lights the piece and keeps its pill. */
  onChange(page: string | null): void;
  /**
   * It lost the keyboard: true to stay open anyway. Focus went to the pill, or to something the
   * panel itself opened (System Settings, a macOS prompt) while the pointer is still over it.
   */
  keepOnBlur?(bounds: Rectangle): boolean;
}

export function createSettingsPanel(opts: SettingsPanelOptions): SettingsPanel {
  let win: BrowserWindow | null = null;
  let shown: string | null = null;
  let anchor: { pill: Rectangle; side: 'above' | 'below'; from: { x: number; y: number } } | null = null;
  let hiding: ReturnType<typeof setTimeout> | null = null;
  let closed: { page: string; at: number } | null = null;
  let height = 320;
  /** Which side of the pill it went on when it opened; kept, so a change of height never flips it. */
  let wentAbove: boolean | null = null;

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
    // One level above the chat window and the bubble (both plain 'screen-saver'): a menu that a
    // reply arriving underneath could outrank would have you reading her words through it, when
    // the point of opening it is to look at it, not at what's behind.
    next.setAlwaysOnTop(true, 'screen-saver', 1);
    next.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    // After the blur has landed, so whatever took the focus is known.
    next.on('blur', () => setTimeout(() => {
      if (shown !== null && !next.isDestroyed() && !opts.keepOnBlur?.(next.getBounds())) close();
    }, 0));
    next.loadFile(join(here, '../renderer/settings.html'), { query: { panel: '1' } });
    return next;
  };

  /** Beside the pill, away from her, inside the screen it is on. */
  const place = (): void => {
    if (!win || win.isDestroyed() || !anchor) return;
    const { pill, side } = anchor;
    // Under the menu bar, but down over the Dock: it floats above everything, as a menu does.
    const display = screen.getDisplayMatching(pill);
    const top = display.workArea.y;
    const area = { x: display.bounds.x, y: top, width: display.bounds.width, height: display.bounds.y + display.bounds.height - top };
    const width = Math.max(WIDTH, pill.width);
    // `height` is the whole window's; the glass in it is HAZE smaller on each side.
    // Her far side if the page fits there, else the near side, else whichever has more room
    // (the page scrolls inside). Never over the pill.
    const roomAbove = pill.y - area.y - 2 * GAP;
    const roomBelow = area.y + area.height - (pill.y + pill.height) - 2 * GAP;
    const far = side === 'above' ? roomAbove : roomBelow;
    const near = side === 'above' ? roomBelow : roomAbove;
    const glass = height - 2 * HAZE;
    const probe = Math.max(glass, ROOM_PROBE - 2 * HAZE);
    const goAbove = (wentAbove ??= probe <= far ? side === 'above' : probe <= near ? side !== 'above' : roomAbove > roomBelow);
    const fit = Math.max(120, Math.min(glass, goAbove ? roomAbove : roomBelow));
    const y = goAbove ? pill.y - GAP - fit : pill.y + pill.height + GAP;
    const h = fit + 2 * HAZE;
    let x = Math.round(pill.x + (pill.width - width) / 2);
    x = Math.min(Math.max(x, area.x + GAP), area.x + area.width - width - GAP);
    // The window is the glass plus its haze; the glass sits where this worked out.
    win.setBounds(wholeBounds({ x: x - HAZE, y: y - HAZE, width: width + 2 * HAZE, height: h }));
  };

  /** The piece it grows out of, in the panel's own coordinates (usually just outside it). */
  const origin = (): { x: number; y: number } | null => {
    if (!win || win.isDestroyed() || !anchor) return null;
    const b = win.getBounds();
    return { x: anchor.from.x - b.x, y: anchor.from.y - b.y };
  };

  function close(): void {
    if (shown === null) return;
    closed = { page: shown, at: Date.now() };
    shown = null;
    opts.onChange(null);
    // It folds back into the piece before the window goes.
    if (win && !win.isDestroyed()) {
      const w = win;
      w.webContents.send('panel:recede', origin());
      hiding = setTimeout(() => {
        hiding = null;
        if (!w.isDestroyed() && shown === null) w.hide();
      }, 190);
    }
  }

  return {
    toggle(page, pill, side, from) {
      const recent = closed !== null && closed.page === page && Date.now() - closed.at < TOGGLE_MS;
      if (shown === page || recent) {
        close();
        return;
      }
      const fresh = win === null || win.isDestroyed();
      if (fresh) win = build();
      const w = win!;
      if (hiding) clearTimeout(hiding);
      hiding = null;
      anchor = { pill, side, from };
      if (shown === null) wentAbove = null;
      shown = page;
      place();
      const open = (): void => {
        w.webContents.send('settings:page', page);
        w.webContents.send('panel:emerge', origin());
      };
      if (fresh || w.webContents.isLoading()) w.webContents.once('did-finish-load', open);
      else open();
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
    isFocused: () => win !== null && !win.isDestroyed() && win.isFocused(),
    bounds: () => (shown !== null && win !== null && !win.isDestroyed() ? win.getBounds() : null),
    moveBy(dx, dy) {
      if (!anchor) return;
      anchor = {
        ...anchor,
        pill: { ...anchor.pill, x: anchor.pill.x + dx, y: anchor.pill.y + dy },
        from: { x: anchor.from.x + dx, y: anchor.from.y + dy },
      };
      if (shown === null || !win || win.isDestroyed()) return;
      const b = win.getBounds();
      win.setPosition(whole(b.x + dx), whole(b.y + dy));
    },
    send(channel, payload) {
      if (win !== null && !win.isDestroyed()) win.webContents.send(channel, payload);
    },
  };
}
