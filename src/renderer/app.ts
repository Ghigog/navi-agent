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
import { INITIAL_SKILL_LIGHT, reduceSkillLight, resolveLight, skillLight, skillLightExpiry, type SkillLightModel } from '../shared/skill-light.js';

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
      onGlow?(fn: (reaction: 'kind' | 'mean') => void): void;
      onBody(fn: (event: WireEvent) => void): void;
      onLook(fn: (relative: { x: number; y: number } | null) => void): void;
      onSpeed?(fn: (pxPerSec: number) => void): void;
      requestWake(): void;
      requestChat(): void;
      requestMenu(): void;
    };
  }
}

const canvas = document.getElementById('fairy') as HTMLCanvasElement;
const fairy = createFairy(canvas, { size: 100 });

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

// The ring: pale while a turn runs, purple while a skill runs or just ran (NAV-176), one place
// that decides it so the gate's purple and the skill light never fight.
let busy = false;
let acting = false;
let skills: SkillLightModel = INITIAL_SKILL_LIGHT;
let skillTimer: ReturnType<typeof setTimeout> | undefined;
function applyLight(): void {
  fairy.setStatusLight(resolveLight({ busy, acting, skill: skillLight(skills, Date.now()) }));
  loop.markActive();
  clearTimeout(skillTimer);
  const expiry = skillLightExpiry(skills);
  if (expiry !== null) skillTimer = setTimeout(applyLight, Math.max(0, expiry - Date.now()) + 20);
}

window.navi?.onSummoned(() => {
  fairy.stir();
  loop.markActive();
});
window.navi?.onTint((c) => {
  fairy.setTint(c);
  loop.markActive();
});
window.navi?.onBusy((on) => {
  busy = on;
  applyLight();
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
// Spoken to kindly or meanly: a brief glow or dim, then back to where she was (emotions.md §9.1).
window.navi?.onGlow?.((reaction) => {
  fairy.react(reaction);
  loop.markActive();
});

// She is acting on the machine: the same purple as any running skill, distinct from the pale
// thinking light. NAV-91 requires this to be visible whenever a write is in flight.
window.navi?.onActing((on) => {
  acting = on;
  applyLight();
});

// Asleep, waking, thinking, looking and dazed are her body's, and carry no text (NAV-158).
window.navi?.onBody((event) => {
  const next = reduceSkillLight(skills, event, Date.now());
  if (next !== skills) {
    skills = next;
    applyLight();
  }
  fairy.bodyEvent(event);
  loop.markActive(6000);
});
window.navi?.onLook((relative) => {
  fairy.setLook(relative);
  loop.markActive();
});

// Her wings beat with how fast she is flying, so a flight is worth the active frame rate.
window.navi?.onSpeed?.((pxPerSec) => {
  fairy.setSpeed(pxPerSec);
  if (pxPerSec > 0) loop.markActive();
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
