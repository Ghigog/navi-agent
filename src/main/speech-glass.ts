/**
 * Real glass under her speech bubble (macOS).
 *
 * The chat window is transparent so it can be mostly air, and CSS's backdrop-filter only blurs
 * what the page itself drew: behind a transparent window that is nothing, so a CSS bubble can
 * only ever be a haze. The desktop can be frosted only by the system, and only per window. So the
 * bubble's glass is its own small vibrant window, laid under the bubble and kept beneath the chat
 * window, which draws the words on top. It never takes the pointer or the keyboard.
 *
 * The page reports the bubble's box and opacity every frame it changes (chat.ts); the pane
 * follows. The system draws the corners, so they are macOS's radius, not the page's.
 */

import { BrowserWindow, screen } from 'electron';
import { speechPaneBounds, wholeBounds, type SpeechGlass } from '../shared/geometry.js';

export interface SpeechPane {
  /** Follow the bubble. Null, or an invisible bubble, hides the pane. */
  update(chat: BrowserWindow, glass: SpeechGlass | null): void;
  hide(): void;
  /** After a change of desktop: macOS can drop the frost from a pane it carried across. */
  restore(chat: BrowserWindow): void;
}

export function createSpeechPane(): SpeechPane {
  let pane: BrowserWindow | null = null;
  /** The screen the pane was last on. */
  let shownOn: number | null = null;

  const make = (): BrowserWindow => {
    const w = new BrowserWindow({
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      fullscreenable: false,
      hasShadow: true,
      roundedCorners: true,
      alwaysOnTop: true,
      vibrancy: 'popover',
      visualEffectState: 'active',
      backgroundColor: '#00000000',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    // One level below the chat window, so the words are always drawn over their glass. Ordering
    // the two at the same level is not enough: joining her space (overlay-space.ts) happens just
    // after the pane is first shown and puts it on top, frosting over the words she is saying.
    w.setAlwaysOnTop(true, 'screen-saver', -1);
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    w.setIgnoreMouseEvents(true);
    w.loadURL('data:text/html,<body style="margin:0;background:transparent">');
    return w;
  };

  const hide = (): void => {
    if (pane && !pane.isDestroyed() && pane.isVisible()) pane.hide();
  };

  return {
    hide,
    restore(chat) {
      if (!pane || pane.isDestroyed() || !pane.isVisible() || chat.isDestroyed()) return;
      pane.setVibrancy('popover');
      pane.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      pane.showInactive();
      chat.moveTop();
    },
    update(chat, glass) {
      if (chat.isDestroyed() || !chat.isVisible()) return hide();
      const bounds = speechPaneBounds(chat.getBounds(), glass);
      if (bounds === null || glass === null) return hide();
      if (!pane || pane.isDestroyed()) pane = make();
      pane.setBounds(wholeBounds(bounds));
      // Carried onto another screen, macOS can leave the pane clear, the words with no glass under
      // them, as it can after a change of desktop: its frost is put back.
      const on = screen.getDisplayMatching(bounds).id;
      if (shownOn !== null && on !== shownOn) pane.setVibrancy('popover');
      shownOn = on;
      // Moving can take it off the other desktops (follow.ts, `FollowWindow`).
      pane.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      pane.setOpacity(Math.min(1, Math.max(0, glass.opacity)));
      if (!pane.isVisible()) {
        pane.showInactive();
        chat.moveTop();
      }
    },
  };
}
