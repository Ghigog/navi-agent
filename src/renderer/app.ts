/**
 * Renderer entry. Draws the fairy, and opens the chat window when she is clicked.
 *
 * The chat surface itself is a separate window (main/chat-window.ts) and not part of this one:
 * the overlay is click-through by default, and a click-through window cannot receive a
 * keystroke, so nothing typed into it would ever arrive.
 */

import { createFairy, emotionColor } from './fairy.js';
import { createLoop } from './loop.js';
import { DEFAULTS } from '../shared/settings.js';
import type { WireEvent } from '../shared/protocol.js';

declare global {
  interface Window {
    navi?: {
      onClickThrough(fn: (on: boolean) => void): void;
      onSummoned(fn: () => void): void;
      onTint(fn: (c: { r: number; g: number; b: number }) => void): void;
      onBusy(fn: (busy: boolean) => void): void;
      onRates(fn: (r: { idle: number; active: number }) => void): void;
      onPoint(fn: (relative: { x: number; y: number } | null) => void): void;
      onActing(fn: (acting: boolean) => void): void;
      onEmoji(fn: (char: string) => void): void;
      onBody(fn: (event: WireEvent) => void): void;
      onLook(fn: (relative: { x: number; y: number } | null) => void): void;
      requestWake(): void;
      requestChat(): void;
      requestMenu(): void;
    };
  }
}

const canvas = document.getElementById('fairy') as HTMLCanvasElement;
const fairy = createFairy(canvas, { size: 200 });

// Neutral until the main process sends her real state, which it does as soon as this window
// finishes loading. Drawing nothing until then would show an empty screen on every launch.
fairy.setTint(emotionColor(0, 0, 0, 0));

// The defaults, until the main process sends what is actually configured — which it does as
// soon as this window finishes loading, alongside her restored state.
const loop = createLoop({
  idleFps: DEFAULTS.idleFps,
  activeFps: DEFAULTS.activeFps,
  render: (t, dt) => fairy.draw(t, dt),
});
loop.start();

// She is working: a pale pulse at her core for as long as the turn runs.
const WORKING_LIGHT = { r: 190, g: 210, b: 255, pulsing: true };

window.navi?.onSummoned(() => {
  fairy.stir();
  loop.markActive();
});
window.navi?.onTint((c) => {
  fairy.setTint(c);
  loop.markActive();
});
window.navi?.onBusy((busy) => {
  fairy.setStatusLight(busy ? WORKING_LIGHT : null);
  loop.markActive();
});
window.navi?.onRates((r) => loop.setRates(r.idle, r.active));
// A flight is the most motion she ever makes, and the arrow has to keep up with it.
window.navi?.onPoint((relative) => {
  fairy.setPointer(relative);
  loop.markActive();
});
// She felt something change. Worth spending frames on — it is a 1.5-second animation and the
// idle rate would render it as a slideshow.
window.navi?.onEmoji((char) => {
  fairy.showEmoji(char);
  loop.markActive();
});

// She is acting on the machine: an amber light, distinct from the pale one that means thinking.
// NAV-91 requires this to be visible whenever a write is in flight — the user must always know.
const ACTING_LIGHT = { r: 255, g: 191, b: 0, pulsing: true };
window.navi?.onActing((acting) => {
  fairy.setStatusLight(acting ? ACTING_LIGHT : null);
  loop.markActive();
});

// Asleep, waking, thinking, looking and dazed are her body's, and carry no text (NAV-158).
window.navi?.onBody((event) => {
  fairy.bodyEvent(event);
  loop.markActive(6000);
});
window.navi?.onLook((relative) => {
  fairy.setLook(relative);
  loop.markActive();
});

// A cursor arriving over the fairy is motion worth spending frames on.
window.navi?.onClickThrough((on) => {
  if (on) return;
  // The cursor is over her: wake her if she had settled.
  fairy.stir();
  loop.markActive();
});

// The main process only lets a click reach this window while the cursor is actually over her
// body, so this cannot fire from a click on the transparent aura around her.
// Right-click and Ctrl-click both fire contextmenu on macOS, and reach her under the same gate.
canvas.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  window.navi?.requestMenu();
  loop.markActive();
});

canvas.addEventListener('click', () => {
  fairy.stir();
  // Asleep, a click is a poke, not a request to talk: core makes one wake attempt.
  if (fairy.body() === 'asleep') {
    window.navi?.requestWake();
    loop.markActive();
    return;
  }
  window.navi?.requestChat();
  loop.markActive();
});
