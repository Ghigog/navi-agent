/**
 * The renderer gets a narrow, explicit surface and nothing else: contextIsolation is on and
 * nodeIntegration is off, so this file is the entire boundary.
 */

import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('navi', {
  onClickThrough: (fn: (on: boolean) => void) =>
    ipcRenderer.on('click-through', (_e, on: boolean) => fn(on)),
  onSummoned: (fn: () => void) => ipcRenderer.on('summoned', () => fn()),
  onTint: (fn: (c: { r: number; g: number; b: number }) => void) =>
    ipcRenderer.on('tint', (_e, c) => fn(c)),
  /** True while a turn is running, so the fairy can show she is working. */
  onBusy: (fn: (busy: boolean) => void) => ipcRenderer.on('busy', (_e, busy: boolean) => fn(busy)),
  /** Frame rates from settings, sent on load and whenever they are edited. */
  onRates: (fn: (r: { idle: number; active: number }) => void) =>
    ipcRenderer.on('rates', (_e, r) => fn(r)),
  /**
   * Where she is pointing, relative to the centre of this window, or null when she is not
   * (NAV-103). Sent from the main process because the renderer cannot find out where its own
   * window is on screen.
   */
  onPoint: (fn: (relative: { x: number; y: number } | null) => void) =>
    ipcRenderer.on('point', (_e, relative) => fn(relative)),
  /** A floating emoji: her emotion changed or stepped up, or a message was kind or mean (emotions.md §9.2). */
  onEmoji: (fn: (char: string) => void) => ipcRenderer.on('emoji', (_e, char: string) => fn(char)),
  /** A brief glow (kind) or dim (mean) when she is spoken to that way (emotions.md §9.1). */
  onGlow: (fn: (reaction: 'kind' | 'mean') => void) => ipcRenderer.on('glow', (_e, reaction: 'kind' | 'mean') => fn(reaction)),
  /** True while she is reaching outside her own window (NAV-91). The user must always know. */
  onActing: (fn: (acting: boolean) => void) => ipcRenderer.on('acting', (_e, acting: boolean) => fn(acting)),
  /** Core's events that change her body: asleep, waking, thinking, looking, dazed (NAV-158). */
  onBody: (fn: (event: unknown) => void) => ipcRenderer.on('body', (_e, event) => fn(event)),
  /** Which way to turn while a look tool runs, relative to her centre; null when it ends. */
  onLook: (fn: (relative: { x: number; y: number } | null) => void) =>
    ipcRenderer.on('look', (_e, relative) => fn(relative)),
  /** How fast her window is moving, in px/s; 0 once she stops. Her wings beat with it. */
  onSpeed: (fn: (pxPerSec: number) => void) => ipcRenderer.on('speed', (_e, v: number) => fn(v)),
  /** A click on her while she is asleep: a poke. */
  requestWake: () => ipcRenderer.send('fairy:wake'),
  /** Clicking her opens the chat window. The hotkey should not be the only way in. */
  requestChat: () => ipcRenderer.send('chat:open'),
  /** Right-click or Ctrl-click on her body: the main process pops up the native menu. */
  requestMenu: () => ipcRenderer.send('fairy:menu'),
});
