/**
 * The first-run window's boundary (NAV-92).
 *
 * Same rule as the other preloads: contextIsolation is on, and nothing here can read the API
 * key. The window sets one by sending a new value and is told only whether one exists (NAV-81).
 */

import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('naviOnboarding', {
  /** Everything the checklist shows: provider readiness and the three permissions. */
  status: () => ipcRenderer.invoke('onboarding:status'),
  /** A settings patch, same validator as the settings window uses. */
  save: (patch: Record<string, unknown>) => ipcRenderer.invoke('settings:save', patch),
  /** Asks for a permission where that is possible, and opens System Settings where it is not. */
  request: (kind: string) => ipcRenderer.invoke('onboarding:request', kind),
  /** Opens a URL in the user's browser. Used for the Ollama download page. */
  open: (url: string) => ipcRenderer.invoke('onboarding:open', url),
  /** Where her brain lives (NAV-165): the speed check and the facts the statement is built from. */
  brainCheck: () => ipcRenderer.invoke('brain:check'),
  brainFacts: () => ipcRenderer.invoke('brain:facts'),
  /** Opens the envelope: she leaves it from this point in the page and starts following. */
  release: (at: { x: number; y: number }) => ipcRenderer.send('onboarding:release', at),
  /** Whether first run is done, so the guide reopened from Settings skips the envelope. */
  onboarded: () => ipcRenderer.invoke('onboarding:onboarded'),
  /** The letter is put away: first run is done, the window closes, and she is on her own. */
  gifted: () => ipcRenderer.send('onboarding:gifted'),
  /** The pointer is over the envelope or the letter; everywhere else clicks reach the desktop. */
  solid: (on: boolean) => ipcRenderer.send('onboarding:solid', on),
  /** Marks first run done and closes the window. */
  finish: () => ipcRenderer.send('onboarding:finish'),
});
