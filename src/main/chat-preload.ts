/**
 * The chat window's boundary. Same rule as preload.ts: contextIsolation is on, nodeIntegration
 * is off, and this file is the whole surface the chat renderer gets.
 *
 * It is separate from the fairy's preload rather than shared so that neither window carries the
 * other's abilities. The overlay has no reason to be able to send a message.
 */

import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('naviChat', {
  /** The renderer is listening; send it the provider and the current mood. */
  ready: () => ipcRenderer.send('chat:ready'),
  send: (text: string) => ipcRenderer.send('chat:send', text),
  cancel: () => ipcRenderer.send('chat:cancel'),
  /** Typing over her bubble cut her off: main stops her turn and her voice. */
  interrupt: () => ipcRenderer.send('chat:interrupt'),
  /** Main cut her off (the summon or talk key): her words dissolve. */
  onInterrupt: (fn: () => void) => ipcRenderer.on('chat:interrupt', () => fn()),
  /** "That was good" / "that wasn't" on the last reply (NAV-101). */
  approve: (liked: boolean) => ipcRenderer.send('chat:approve', liked),
  /** The answer to a confirmation card (NAV-91). Answered by id: two can be up at once. */
  confirm: (id: number, said: boolean) => ipcRenderer.send('chat:confirm', { id, said }),
  /** The answer to her "which one?" card: the option's index, or null for none of these. */
  choose: (id: number, index: number | null) => ipcRenderer.send('chat:choose', { id, index }),
  hide: () => ipcRenderer.send('chat:hide'),
  openSettings: () => ipcRenderer.send('settings:open'),
  /** A triforce piece: that page's settings, in a panel beside the pill (toggles). */
  openPanel: (page: string, pill: unknown, side: unknown, from: unknown) => ipcRenderer.send('panel:open', { page, pill, side, from }),
  /** Which triforce pieces' pages need something. */
  onNeeds: (fn: (needs: unknown) => void) => ipcRenderer.on('chat:needs', (_e, needs: unknown) => fn(needs)),
  /** The panel open beside the pill, or null when it closes. */
  onPanel: (fn: (page: unknown) => void) => ipcRenderer.on('chat:panel', (_e, page: unknown) => fn(page)),
  /** The header's Quit button. She can be relaunched, so there is no confirmation. */
  quit: () => ipcRenderer.send('app:quit'),
  onEvent: (fn: (event: unknown) => void) =>
    ipcRenderer.on('chat:event', (_e, event: unknown) => fn(event)),
  /** Which core she is on, or that she is reconnecting to it (EPIC-4). */
  onCoreStatus: (fn: (status: { state: 'remote' | 'local' | 'reconnecting' }) => void) =>
    ipcRenderer.on('core:status', (_e, status: { state: 'remote' | 'local' | 'reconnecting' }) => fn(status)),
  onFocus: (fn: () => void) => ipcRenderer.on('chat:focus', () => fn()),
  /** Whether she is actively speaking right now (NAV-182): paces her words onto the screen. */
  onSpeaking: (fn: (active: boolean) => void) =>
    ipcRenderer.on('chat:speaking', (_e, active: boolean) => fn(active)),
  /** The summon key, pressed while the window is already up. */
  /** The n-th sentence of her reply starts playing now and lasts `ms` (NAV-182). */
  onVoice: (fn: (clip: { index: number; ms: number }) => void) =>
    ipcRenderer.on('chat:voice', (_e, clip: { index: number; ms: number }) => fn(clip)),
  onSummon: (fn: () => void) => ipcRenderer.on('chat:summon', () => fn()),
  /** Where the pill's box is in the window, and which edge of it the pill is pinned to. */
  onPlacement: (fn: (p: { side: 'above' | 'below'; x: number; y: number; width: number; height: number }) => void) =>
    ipcRenderer.on('chat:placement', (_e, p: { side: 'above' | 'below'; x: number; y: number; width: number; height: number }) => fn(p)),
  /** Where she is in the window, and the pointer with her, on every move: her bubble follows her. */
  onHer: (fn: (p: { x: number; y: number; pointer: { x: number; y: number } }) => void) =>
    ipcRenderer.on('chat:her', (_e, p: { x: number; y: number; pointer: { x: number; y: number } }) => fn(p)),
  /** Holding the pill's glass drags it (and the panel beside it); main reads the cursor. */
  drag: (phase: 'start' | 'move' | 'end') => ipcRenderer.send('chat:drag', phase),
  /** The pointer is over the glass (true) or the empty air around it (false). */
  setSolid: (solid: boolean) => ipcRenderer.send('chat:solid', solid),
  /** True where the system draws real glass under her bubble (macOS): the page draws no haze then. */
  nativeGlass: process.platform === 'darwin',
  /** Her bubble's box and opacity, or null when it is gone, for the glass under it. */
  speechGlass: (glass: { x: number; y: number; width: number; height: number; opacity: number } | null) =>
    ipcRenderer.send('chat:speechGlass', glass),

  /**
   * Voice (NAV-104). The microphone lives in this window because `getUserMedia` does; the main
   * process owns the keys (the summon key, and her one key through the helper), because a key watched outside the window is the only key a click-through
   * overlay can be reached by.
   */
  onListen: (fn: (on: boolean) => void) =>
    ipcRenderer.on('voice:listen', (_e, on: boolean) => fn(on)),
  /** A finished take, as WAV bytes. Null when there was not enough of one to bother with. */
  audio: (wav: Uint8Array | null, draft = false) => ipcRenderer.send('voice:audio', wav, draft),
  /** What was said in a take that goes into the box after typed words, not to her. Empty when nothing was caught. */
  onVoiceDraft: (fn: (text: string) => void) => ipcRenderer.on('voice:draft', (_e, text: string) => fn(text)),
  /** A snapshot of the take so far, mid-recording: a live line while she is still speaking. */
  partialAudio: (wav: Uint8Array) => ipcRenderer.send('voice:partial', wav),
  /** Something went wrong with the microphone. Shown in the transcript, never thrown. */
  voiceError: (message: string) => ipcRenderer.send('voice:error', message),
  /** A reply that was a JSON object and was not drawn (NAV-157): recorded as a diagnostic. */
  stray: (text: string) => ipcRenderer.send('chat:stray', text),
  /** What she heard. Rendered as the user's own message, because that is what it is. */
  onTranscript: (fn: (text: string) => void) =>
    ipcRenderer.on('voice:transcript', (_e, text: string) => fn(text)),
  /** The recording had nothing worth sending: the pill it opened to listen can close again. */
  onVoiceEmpty: (fn: () => void) => ipcRenderer.on('voice:empty', () => fn()),
  /** The take is dropped, not sent: the summon key wants the text pill (main/index.ts `dropTake`). */
  onVoiceDrop: (fn: () => void) => ipcRenderer.on('voice:drop', () => fn()),
  /** Put away from here (Escape) while she was listening: main stops the take without sending it. */
  dropVoice: () => ipcRenderer.send('voice:drop'),
  /** The pill opened ready for either, and you started talking: main takes it from here as a take. */
  beginVoice: () => ipcRenderer.send('voice:begin'),
  /** Whether the pill opens listening, and whether to use the Mac's own microphone. */
  onVoiceSettings: (fn: (s: { input: boolean; builtIn: boolean }) => void) =>
    ipcRenderer.on('voice:settings', (_e, s: { input: boolean; builtIn: boolean }) => fn(s)),
  /** A guess at what she is hearing, while she is still hearing it. Replaced by `onTranscript`. */
  onPartialTranscript: (fn: (text: string) => void) =>
    ipcRenderer.on('voice:partialText', (_e, text: string) => fn(text)),

  /** The checklist's Drop button (NAV-166): the user ends the goal in hand. */
  dropGoal: (id: string) => ipcRenderer.send('goal:drop', id),

  /** The user is done looking at this step (NAV-106): a click on the step bar, or Enter/Space. */
  advanceGuide: () => ipcRenderer.send('guidance:advance'),
});
