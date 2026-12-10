/**
 * The quit path, kept free of electron so it can be tested. She is a click-through overlay with
 * no Dock presence worth the name, so Cmd+Q usually lands on whatever is in front of her; these
 * are the ways to quit that live on her. Teardown is the `will-quit` handler's job, not ours.
 */

import type { MenuItemConstructorOptions } from 'electron';

export interface QuitIpc {
  on(channel: string, listener: () => void): unknown;
}

export interface QuitApp {
  quit(): void;
}

/** Her menu, in the menu bar. Labels are plain: mood changes her voice, not her controls. */
export function fairyMenuTemplate(actions: {
  openChat: () => void;
  openSettings: () => void;
  quit: () => void;
  /** A diagnostic has not been looked at (NAV-157): Settings gets a dot. */
  settingsUnseen?: boolean;
  /**
   * This computer runs her own Navi (`here`) and can connect to another one, or is a body for a
   * Navi elsewhere and can go back to its own. Left out, the menu has neither.
   */
  connection?: { home: 'here' | 'elsewhere'; connect: () => void; disconnect: () => void };
}): MenuItemConstructorOptions[] {
  const c = actions.connection;
  return [
    { label: 'Chat with Navi', click: () => actions.openChat() },
    { label: actions.settingsUnseen ? 'Settings… ●' : 'Settings…', click: () => actions.openSettings() },
    ...(c ? [c.home === 'here'
      ? { label: 'Connect to another Navi…', click: () => c.connect() }
      : { label: 'Disconnect, and use this computer’s own Navi', click: () => c.disconnect() }] : []),
    { type: 'separator' },
    { label: 'Quit Navi', click: () => actions.quit() },
  ];
}

/** The chat window's Quit button sends 'app:quit'. */
export function registerQuit(ipc: QuitIpc, app: QuitApp): void {
  ipc.on('app:quit', () => app.quit());
}
