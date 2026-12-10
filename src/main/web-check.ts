/**
 * Her DuckDuckGo search, run on the desktop so a person can pass DuckDuckGo's check (owner,
 * 10 Dec 2026). The search and the window that shows the check share one Chromium session, so
 * once they pass it there, her next search carries the same cookies. Nothing here passes the
 * check itself or retries on its own: the window is theirs, and what she does next is hers.
 *
 * The window is shown without taking focus (CLAUDE.md, lasting decisions): they click into it when they
 * choose to. It closes itself once the page shows results, which means the check was passed.
 */

import { BrowserWindow, session, type Session } from 'electron';
import type { Fetch } from '../agent/web.js';
import { UA } from '../agent/web.js';

const PARTITION = 'persist:navi-web';

export interface WebCheck {
  fetch: Fetch;
  showCheck(url: string): Promise<boolean>;
}

export function createWebCheck(log: (line: string) => void = () => {}): WebCheck {
  let ses: Session | null = null;
  const web = (): Session => {
    if (ses === null) {
      ses = session.fromPartition(PARTITION);
      ses.setUserAgent(UA);
    }
    return ses;
  };
  let win: BrowserWindow | null = null;

  const passed = async (w: BrowserWindow): Promise<boolean> => {
    try {
      return (await w.webContents.executeJavaScript('!!document.querySelector(".result__a, .result__title")', true)) === true;
    } catch {
      return false;
    }
  };

  return {
    fetch: (url, init) => web().fetch(url, init as Parameters<Session['fetch']>[1]) as unknown as Promise<Response>,

    async showCheck(url) {
      if (win !== null && !win.isDestroyed()) {
        await win.loadURL(url).catch(() => undefined);
        win.showInactive();
        return true;
      }
      win = new BrowserWindow({
        width: 720,
        height: 640,
        show: false,
        title: 'DuckDuckGo check',
        alwaysOnTop: true,
        webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
      });
      const w = win;
      w.on('closed', () => { if (win === w) win = null; });
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      w.webContents.on('did-finish-load', () => {
        void passed(w).then((ok) => {
          if (!ok || w.isDestroyed()) return;
          log('web: DuckDuckGo check passed; window closed');
          setTimeout(() => { if (!w.isDestroyed()) w.close(); }, 1500);
        });
      });
      try {
        await w.loadURL(url);
      } catch (err) {
        log(`web: check window could not load (${err instanceof Error ? err.message : String(err)})`);
        if (!w.isDestroyed()) w.close();
        return false;
      }
      if (w.isDestroyed()) return false;
      w.showInactive();
      return true;
    },
  };
}
