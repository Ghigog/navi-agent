/**
 * The chat surface: a whisper, not a transcript.
 *
 * There is no history on screen. The summon key opens a glass pill; what you type lifts off when
 * you send it and evaporates like smoke; her reply types itself into a glass speech bubble beside
 * her, lingers long enough to read, and evaporates too. If you missed it, you ask her to say it
 * again — she remembers the conversation even though the screen does not.
 *
 * Still deliberately thin. It renders what the main process reports and sends what the user
 * types; it holds no conversation state, decides nothing about tools, and never touches the reply
 * text. The typewriter only paces how fast text she has already said appears; it never changes
 * a character of it — NAV-84 is the reason that is worth stating: the Godot build parsed control
 * tags out of the stream it was rendering. Text is only ever text.
 *
 * The window is transparent air around the glass, and click-through except over the glass:
 * `setSolid` tells main whenever the pointer crosses into or out of an element marked `.hit`.
 * Her words are glass you can only click while the window has the keyboard (shared/glass-hit.ts).
 */

import { makeDraggable, type DragPhase } from './drag.js';
import { PIECE_PAGE, pieceLight, type Needs, type Piece, type TriforceLevels } from '../shared/triforce.js';
import type { ChatEvent, WireEvent } from '../shared/protocol.js';
import { createChatModel, type ChatOp } from '../shared/chat-model.js';
import type { Checklist } from '../shared/goals.js';
import { lingerMs, pauseAfter, typeStep } from '../shared/whisper.js';
import { sentenceEnds } from '../shared/speech.js';
import { createRecorder } from './mic.js';
import { waveShape } from '../shared/voice-wave.js';
import { createSpeechStart, type SpeechStart } from '../shared/speech-start.js';
import { builtInMic } from '../shared/mic-pick.js';
import { createFrames } from './frame.js';
import { coversHer, speechNearHer, within, type Point } from '../shared/geometry.js';
import { takesClick, WORDS_DWELL_MS } from '../shared/glass-hit.js';

/** Which core she is on (EPIC-4). Pushed by main; the window only renders it. */
type CoreState = 'remote' | 'local' | 'reconnecting';

declare global {
  interface Window {
    naviChat?: {
      ready(): void;
      send(text: string): void;
      cancel(): void;
      /** Cut her off: her turn and her voice stop (desktop only). */
      interrupt?(): void;
      /** Main cut her off (the summon or talk key): her words dissolve here (desktop only). */
      onInterrupt?(fn: () => void): void;
      approve(liked: boolean): void;
      confirm(id: number, said: boolean): void;
      choose(id: number, index: number | null): void;
      hide(): void;
      openSettings(): void;
      quit?(): void;
      onEvent(fn: (event: ChatEvent | WireEvent) => void): void;
      onCoreStatus(fn: (status: { state: CoreState }) => void): void;
      onFocus(fn: () => void): void;
      /** Whether she is actively speaking right now (desktop only): paces her words onto the screen. */
      onSpeaking?(fn: (active: boolean) => void): void;
      /** The n-th sentence of her reply starts playing now, for `ms` (desktop only). */
      onVoice?(fn: (clip: { index: number; ms: number }) => void): void;
      onListen(fn: (on: boolean) => void): void;
      onTranscript(fn: (text: string) => void): void;
      /** The recording had nothing worth sending (desktop only): the pill it opened can close. */
      onVoiceEmpty?(fn: () => void): void;
      onVoiceDrop?(fn: () => void): void;
      dropVoice?(): void;
      /** You started talking in the pill that opened ready for either (desktop only). */
      beginVoice?(): void;
      /** Whether the pill opens listening, and with the Mac's own microphone (desktop only). */
      onVoiceSettings?(fn: (s: { input: boolean; builtIn: boolean }) => void): void;
      /** A guess at what she's hearing, while she's still hearing it (desktop only). */
      onPartialTranscript?(fn: (text: string) => void): void;
      /** `draft`: what was said goes back into the box (`onVoiceDraft`) rather than to her. */
      audio(wav: Uint8Array | null, draft?: boolean): void;
      /** What was said, to write into the box after what was typed (desktop only). Empty when nothing was caught. */
      onVoiceDraft?(fn: (text: string) => void): void;
      /** A snapshot of the take so far, for a live partial transcript (desktop only). */
      partialAudio?(wav: Uint8Array): void;
      voiceError(message: string): void;
      /** A reply that was a JSON object and was not drawn: recorded as a diagnostic, never shown. */
      stray(text: string): void;
      advanceGuide(): void;
      dropGoal?(id: string): void;
      /** The summon key was pressed while the window was already up (desktop only). */
      onSummon?(fn: () => void): void;
      /** Where the pill's box is in the window, and which edge of it the pill is pinned to (desktop only). */
      onPlacement?(fn: (p: { side: 'above' | 'below'; x: number; y: number; width: number; height: number }) => void): void;
      /** Where she is in the window, each time she moves (desktop only). */
      onHer?(fn: (p: { x: number; y: number; pointer?: { x: number; y: number } }) => void): void;
      /** Whether the window should take the pointer: true only over the glass (desktop only). */
      setSolid?(solid: boolean): void;
      drag?(phase: DragPhase): void;
      /** True where the system draws real glass under her bubble (macOS only). */
      nativeGlass?: boolean;
      /** Her bubble's box and opacity, or null once it has gone, for that glass to follow. */
      speechGlass?(glass: { x: number; y: number; width: number; height: number; opacity: number } | null): void;
      /** A triforce piece was pressed: its settings open beside the pill, or close if already open. */
      openPanel?(page: string, pill: { x: number; y: number; width: number; height: number }, side: 'above' | 'below', from: { x: number; y: number }): void;
      /** Which pieces' pages need something, and which panel is open. */
      onNeeds?(fn: (needs: Needs) => void): void;
      onPanel?(fn: (page: string | null) => void): void;
    };
  }
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const speech = $<HTMLDivElement>('speech');
const stage = $<HTMLDivElement>('stage');
const words = $<HTMLDivElement>('words');
const cards = $<HTMLDivElement>('cards');
const ask = $<HTMLFormElement>('ask');
// Holding the pill anywhere but the text or the triforce moves it (and any panel beside it).
makeDraggable(ask, (phase) => window.naviChat?.drag?.(phase));
const input = $<HTMLTextAreaElement>('input');
const status = $<HTMLSpanElement>('status');
const mood = $<HTMLSpanElement>('mood');
const provider = $<HTMLSpanElement>('provider');
const dot = document.getElementById('dot') as unknown as SVGSVGElement;
/** The triforce's pieces (see the end of this file). */
const pieces = [...dot.querySelectorAll<SVGGElement>('.piece')];
const pieceOf = (el: Element): Piece => (el as SVGElement).dataset['piece'] as Piece;
/** A panel is open beside the pill, so its focus leaving here does not put the pill away. */
let panelOpen: string | null = null;
const goalPanel = $<HTMLDivElement>('goal');
const smoke = $<HTMLDivElement>('smoke');

const model = createChatModel();

// ---------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------

let busy = false;
/** True while the pill is up and taking what you type. */
let asking = false;
/** Whether this window is recording a take right now. */
let listening = false;
/**
 * The pill is up with the microphone open, waiting to hear you talk (her one key, Nico 11 Dec
 * 2026). Typing never closes it (12 Dec): a voice, heard while the keys are still, makes a take
 * (`speech-start.ts`).
 */
let armed = false;
/** This take began by talking into the open pill, so a pause ends it. A held key ends the other kind. */
let pauseEnds = false;
let speechStart: SpeechStart | null = null;
/** Whether the pill opens listening, and with the Mac's own microphone. Main says (`voice:settings`). */
let micSettings = { input: false, builtIn: true };
/** How much of the open pill's quiet is kept before a take, so its first word is not cut. */
const PRE_ROLL_SECONDS = 0.6;
/** When a key was last typed in the pill. Talking is not listened for until the keys have been still this long. */
let typedAt = -Infinity;
const TYPING_QUIET_MS = 900;
/** Enter was pressed mid-take with words in the box: they go once what was said has joined them. */
let sendWhenHeard = false;
/** When the current take was asked for, and whether the last one was meant but caught nothing. */
let listenedAt = 0;
let missedTake = false;
/** Held at least this long, a take was meant: one that comes back empty is said to have failed. */
const MEANT_TAKE_MS = 1000;
/** What she has said this turn, in full, and how much of it is on screen. */
let target = '';
let shown = 0;
/** The turn has ended (or the bubble is a one-off); once typed out, the linger clock may run. */
let settled = false;
/** Frames that keep coming after a swipe to another desktop (frame.ts): her words must not wait for you to come back. */
const frames = createFrames();
let typing: number | null = null;
let lingerTimer: ReturnType<typeof setTimeout> | null = null;
let goneTimer: ReturnType<typeof setTimeout> | null = null;
let headerTimer: ReturnType<typeof setTimeout> | null = null;
/** The text just sent, until core takes it: a refusal puts it back in the pill. */
let pending: string | null = null;
/**
 * A take has ended and is being turned into words. Bounded, so a take main never answers for
 * cannot hold the window up forever.
 */
let hearing: ReturnType<typeof setTimeout> | null = null;
/** Once core has reported where she is, that owns the provider chip's text. */
let coreState: CoreState | null = null;
/** True while a walk-through (NAV-106) is showing a step, so a keypress knows what it means. */
let guiding = false;
let guideCard: HTMLDivElement | null = null;
/**
 * Cut off mid-turn: what is left of that turn (its last words, its "stopped") is not drawn. Ends
 * when the turn does, or after `QUIET_MS` if core never says so.
 */
let quiet = false;
let quietTimer: ReturnType<typeof setTimeout> | null = null;
const QUIET_MS = 15_000;
/** Open confirm cards by id, so a `confirmClosed` from another surface can withdraw one. */
const openConfirms = new Map<number, HTMLDivElement>();

// ---------------------------------------------------------------------------------------------
// The pointer: click-through except over the glass
// ---------------------------------------------------------------------------------------------

let solid = false;
function setSolid(next: boolean): void {
  if (next === solid) return;
  solid = next;
  window.naviChat?.setSolid?.(next);
}
/** The glass last under the pointer, so a change of keyboard focus can be judged again. */
let overGlass: HTMLElement | null = null;
/** When the pointer came to rest on her words (moving less than a few px), or null. */
let restedAt: number | null = null;
let restPoint: { x: number; y: number } | null = null;
let restTimer: ReturnType<typeof setTimeout> | null = null;
function judgeSolid(): void {
  const over = overGlass;
  const words = over?.id === 'speech';
  setSolid(
    over !== null && !over.hidden && getComputedStyle(over).opacity !== '0'
      && takesClick(words ? 'words' : 'other', document.hasFocus(), restedAt === null ? 0 : performance.now() - restedAt),
  );
}
document.addEventListener('mousemove', (e) => {
  overGlass = (e.target as HTMLElement | null)?.closest('.hit') as HTMLElement | null;
  if (overGlass?.id !== 'speech') {
    restedAt = null;
    restPoint = null;
  } else if (restPoint === null || Math.hypot(e.screenX - restPoint.x, e.screenY - restPoint.y) > 4) {
    // Still moving: the rest starts again from here.
    restPoint = { x: e.screenX, y: e.screenY };
    restedAt = performance.now();
    if (restTimer !== null) clearTimeout(restTimer);
    restTimer = setTimeout(judgeSolid, WORDS_DWELL_MS);
  }
  judgeSolid();
});
document.addEventListener('mouseleave', () => {
  overGlass = null;
  restedAt = null;
  restPoint = null;
  setSolid(false);
});
window.addEventListener('focus', judgeSolid);
window.addEventListener('blur', judgeSolid);

// ---------------------------------------------------------------------------------------------
// The pill
// ---------------------------------------------------------------------------------------------

/**
 * The pill grows a line at a time as you type. Where the engine can size the field to its text
 * itself (`field-sizing: content` in chat.html) nothing here runs: collapsing the field to measure
 * it on every keystroke was the hitch when a line wrapped.
 */
const sizesItself = CSS.supports('field-sizing', 'content');

/**
 * Sent, the pill keeps the size it had while its words go up as smoke and its glass thins away:
 * emptied, it would snap back to one line under them. It sizes to its text again when it next opens.
 */
let held = false;
function emptyHeld(): void {
  input.style.height = `${input.offsetHeight}px`;
  held = true;
  input.value = '';
}
function release(): void {
  if (!held) return;
  held = false;
  input.style.height = '';
}
function fit(): void {
  if (sizesItself || held) return;
  input.style.height = 'auto';
  input.style.height = `${input.scrollHeight}px`;
}

/** The pill takes this long to thin away; the window waits for it before it goes. */
const PILL_GONE_MS = 1100;
let pillTimer: ReturnType<typeof setTimeout> | null = null;

function openAsk(seed = ''): void {
  if (pillTimer !== null) clearTimeout(pillTimer);
  pillTimer = null;
  asking = true;
  // Its dots are only for a microphone that is open: `arm` or a take puts them back.
  if (!listening) ask.classList.remove('voice', 'mic');
  release();
  ask.hidden = false;
  ask.classList.remove('released');
  requestAnimationFrame(() => ask.classList.add('shown'));
  if (seed !== '') input.value += seed;
  fit();
  input.focus();
}

function closeAsk(): void {
  disarm();
  asking = false;
  ask.classList.remove('shown');
  ask.classList.add('released');
  input.blur();
  goalPanel.hidden = true;
  if (pillTimer !== null) clearTimeout(pillTimer);
  pillTimer = setTimeout(() => {
    pillTimer = null;
    settle();
  }, PILL_GONE_MS);
}

/**
 * The text lifts off where it was typed, letter by letter, and thins into nothing.
 *
 * The smoke has to start as exactly the text you were looking at: same wrapping, same kerning,
 * same place, so sending looks like the words themselves leaving rather than a copy swapped in.
 * So the cloud is first laid out as ordinary inline text in the field's own box and type, each
 * letter is measured where that layout put it, and only then is every letter pinned there on
 * its own layer to drift away. Letters scrolled out of sight in the field stay out of sight.
 */
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
function puff(text: string, field: HTMLElement): void {
  const look = getComputedStyle(field);
  const box = field.getBoundingClientRect();
  const px = (v: string): number => parseFloat(v) || 0;
  const left = box.left + field.clientLeft + px(look.paddingLeft);
  const top = box.top + field.clientTop + px(look.paddingTop) - field.scrollTop;
  const cloud = document.createElement('div');
  cloud.className = 'puff';
  cloud.style.left = `${left}px`;
  cloud.style.top = `${top}px`;
  cloud.style.width = `${field.clientWidth - px(look.paddingLeft) - px(look.paddingRight)}px`;
  for (const prop of ['font', 'letterSpacing', 'wordSpacing', 'fontKerning', 'fontFeatureSettings', 'fontVariationSettings', 'textRendering', 'tabSize', 'color'] as const) {
    cloud.style[prop] = look[prop];
  }
  const spans: HTMLSpanElement[] = [];
  for (const { segment } of graphemes.segment(text)) {
    if (/^\s+$/.test(segment)) {
      cloud.append(segment);
      continue;
    }
    const span = document.createElement('span');
    span.textContent = segment;
    cloud.append(span);
    spans.push(span);
  }
  smoke.append(cloud);

  // Measured as laid out, then pinned: the same pixels, now free to move one by one.
  const origin = cloud.getBoundingClientRect();
  const seen = { top: box.top + field.clientTop, bottom: box.top + field.clientTop + field.clientHeight };
  const placed = spans.map((span) => ({ span, r: span.getBoundingClientRect() }));
  const kept = placed.filter(({ r }) => r.bottom > seen.top + 1 && r.top < seen.bottom - 1);
  const spread = Math.min(4.5, 180 / Math.max(1, kept.length));
  for (const { span, r } of placed) span.remove();
  cloud.textContent = '';
  cloud.classList.add('lifted');
  kept.forEach(({ span, r }, i) => {
    span.style.left = `${r.left - origin.left}px`;
    span.style.top = `${r.top - origin.top}px`;
    span.style.animationDelay = `${Math.round(i * spread)}ms`;
    span.style.setProperty('--dx', `${(Math.random() - 0.4) * 12}px`);
    span.style.setProperty('--dy', `${-10 - Math.random() * 16}px`);
    span.style.setProperty('--rot', `${(Math.random() - 0.5) * 10}deg`);
    cloud.append(span);
  });
  setTimeout(() => cloud.remove(), 500 + kept.length * spread);
}

function send(): void {
  const text = input.value.trim();
  if (text === '' || busy) return;
  puff(input.value, input);
  emptyHeld();
  // Sent: the microphone under the pill closes with it, and a take still going is dropped.
  sendWhenHeard = false;
  disarm();
  if (listening) {
    dropTake();
    window.naviChat?.dropVoice?.();
  }
  asking = false;
  ask.classList.remove('shown');
  ask.classList.add('released');
  pending = text;
  model.sent(text);
  // An old reply does not linger under a new question; she starts thinking once your words have gone.
  if (!speech.hidden) evaporate();
  target = '';
  thinkSoon();
  window.naviChat?.send(text);
}

ask.addEventListener('submit', (e) => {
  e.preventDefault();
  send();
});
input.addEventListener('input', fit);
// Typing and talking both stay open the whole time the pill is up (Nico, 12 Dec 2026): typing
// never closes the microphone, and talking never takes the box away. Typing only marks when the
// keys were last going, so their clatter is not heard as you starting to talk.
input.addEventListener('input', () => {
  typedAt = performance.now();
});
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !guiding) {
    e.preventDefault();
    // Talking, Enter is "that's it": she hears it now rather than after the pause. With words in
    // the box too, what you said joins them and the lot goes together.
    if (listening) {
      if (input.value.trim() !== '') sendWhenHeard = true;
      endTake();
      return;
    }
    send();
  }
});

// ---------------------------------------------------------------------------------------------
// Her bubble
// ---------------------------------------------------------------------------------------------

function clearTimers(): void {
  if (lingerTimer !== null) clearTimeout(lingerTimer);
  if (goneTimer !== null) clearTimeout(goneTimer);
  lingerTimer = null;
  goneTimer = null;
}

function showBubble(): void {
  clearTimers();
  speech.hidden = false;
  speech.classList.remove('gone');
  placeSpeech();
  requestAnimationFrame(() => speech.classList.add('shown'));
  followGlass();
}

/**
 * On macOS her bubble's frosting is a real vibrant pane under this window (main/speech-glass.ts),
 * because CSS cannot blur the desktop through a transparent window. While the bubble is up, its
 * box and opacity go to main every frame they change, so the glass grows with her words and
 * fades with them. Elsewhere the bubble keeps its CSS haze and none of this runs.
 */
const nativeGlass = window.naviChat?.nativeGlass === true && typeof window.naviChat.speechGlass === 'function';
document.body.classList.toggle('native-glass', nativeGlass);
let glassFrame: number | null = null;
let lastGlass = '';
let lastGlassBox: { x: number; y: number; width: number; height: number } | null = null;
function followGlass(): void {
  if (!nativeGlass || glassFrame !== null) return;
  const step = (): void => {
    let glass: { x: number; y: number; width: number; height: number; opacity: number } | null = null;
    if (!speech.hidden) {
      const opacity = Math.round(Number(getComputedStyle(speech).opacity) * 100) / 100;
      // Fading, the pane only thins: moving and resizing a native window every frame with the
      // bubble's lift is what made the fade stutter, so it keeps the place it had.
      const held = speech.classList.contains('gone') ? lastGlassBox : null;
      const r = held ?? speech.getBoundingClientRect();
      const box = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
      lastGlassBox = box;
      glass = { ...box, opacity };
    }
    const key = JSON.stringify(glass);
    if (key !== lastGlass) {
      lastGlass = key;
      window.naviChat?.speechGlass?.(glass);
    }
    glassFrame = glass === null ? null : frames.request(step);
  };
  glassFrame = frames.request(step);
}

/** Your words get the air to themselves for a moment before her motes appear. */
let thinkTimer: ReturnType<typeof setTimeout> | null = null;
function thinkSoon(): void {
  if (thinkTimer !== null) clearTimeout(thinkTimer);
  thinkTimer = setTimeout(() => {
    thinkTimer = null;
    if (target === '' && (busy || pending !== null)) think();
  }, 900);
}

/** Three motes breathing until her first word. */
function think(): void {
  if (thinkTimer !== null) clearTimeout(thinkTimer);
  thinkTimer = null;
  if (typing !== null) frames.cancel(typing);
  typing = null;
  last = 0;
  showBubble();
  target = '';
  shown = 0;
  glyphs = [];
  drawn = 0;
  word = null;
  hold = 0;
  settled = false;
  awaitingVoice = false;
  speech.classList.add('thinking');
  speech.classList.remove('typing');
  words.replaceChildren(
    ...[0, 1, 2].map(() => {
      const m = document.createElement('span');
      m.className = 'mote';
      return m;
    }),
  );
  speech.querySelector('.receipts')?.remove();
}

/**
 * Her words so far, by glyph (an emoji is one glyph, not two halves). Each new letter is its own
 * span that condenses out of her light (`.g` in chat.html); letters sit inside a per-word span
 * so lines still break between words. Nothing already shown is ever rewritten.
 */
let glyphs: string[] = [];
let drawn = 0;
let word: HTMLSpanElement | null = null;
let hold = 0;

/** Whether she is actively speaking this reply right now (NAV-182): paces `tick` to her own voice. */
let herVoiceActive = false;
/**
 * The sentence she is saying aloud right now: its index in the reply, how much was on screen when
 * it started, and when and for how long it plays. Her words are revealed only as she says them,
 * sentence by sentence over each clip's real length, so a slow synthesiser holds the text back
 * rather than leaving her voice seconds behind it.
 */
let clip: { index: number; from: number; at: number; ms: number } | null = null;
/** Her reply has arrived but she has not started saying it yet: the thinking motes stay up. */
let awaitingVoice = false;
/** The longest her words wait for her voice to start before they are shown anyway. */
const VOICE_WAIT_MS = 12_000;
let voiceGiveUp: ReturnType<typeof setTimeout> | null = null;

window.naviChat?.onSpeaking?.((active) => {
  herVoiceActive = active;
  clip = null;
  if (!active) {
    // She could not speak, or has finished: whatever is left types out at reading pace.
    if (awaitingVoice) say(target);
    else if (drawn < glyphs.length && typing === null) typing = frames.request(tick);
    // She may have finished talking after the text itself had already caught up and sat waiting.
    linger();
  }
});
window.naviChat?.onVoice?.(({ index, ms }) => {
  clip = { index, from: shown, at: performance.now(), ms: Math.max(1, ms) };
  if (awaitingVoice) say(target);
  else if (typing === null) {
    speech.classList.add('typing');
    typing = frames.request(tick);
  }
});

/** Where, in glyphs, the n-th spoken sentence of what is on screen ends. */
function spokenEnd(index: number): number {
  const ends = sentenceEnds(target);
  const end = ends[index];
  return end === undefined ? glyphs.length : Math.min(glyphs.length, [...target.slice(0, end)].length);
}

function clearWords(): void {
  words.textContent = '';
  drawn = 0;
  word = null;
  hold = 0;
}

function say(text: string): void {
  const fresh = speech.classList.contains('thinking') || speech.hidden || speech.classList.contains('gone');
  if (fresh && text !== '' && herVoiceActive && clip === null) {
    // Held until her voice actually starts, so the first words appear as she says them. Not
    // forever: a synthesiser that hangs must not take her words with it.
    if (!awaitingVoice) {
      if (voiceGiveUp !== null) clearTimeout(voiceGiveUp);
      voiceGiveUp = setTimeout(() => {
        voiceGiveUp = null;
        if (!awaitingVoice) return;
        herVoiceActive = false;
        say(target);
      }, VOICE_WAIT_MS);
    }
    awaitingVoice = true;
    glyphs = [...text];
    target = text;
    return;
  }
  awaitingVoice = false;
  if (fresh) {
    showBubble();
    speech.classList.remove('thinking');
    clearWords();
    shown = 0;
  }
  const next = [...text];
  // A reply that restarts (a retried turn) replaces rather than appends.
  if (next.slice(0, drawn).join('') !== glyphs.slice(0, drawn).join('')) {
    clearWords();
    shown = 0;
  }
  glyphs = next;
  target = text;
  speech.classList.add('typing');
  if (typing === null) typing = frames.request(tick);
}

function drawGlyph(ch: string): void {
  if (/\s/.test(ch)) {
    words.append(ch);
    word = null;
    return;
  }
  if (word === null) {
    word = document.createElement('span');
    word.className = 'w';
    words.append(word);
  }
  const g = document.createElement('span');
  g.className = 'g';
  g.textContent = ch;
  word.append(g);
}

let last = 0;
function tick(now: number): void {
  const dt = last === 0 ? 16 : Math.min(64, now - last);
  last = now;
  const follow = words.scrollHeight - words.scrollTop - words.clientHeight < 24;
  if (herVoiceActive) {
    // Paced to her own voice (NAV-182): each sentence over the length of its own clip, and
    // nothing past the sentence she is saying. Between clips it waits for the next one.
    if (clip !== null) {
      const end = spokenEnd(clip.index);
      const p = Math.min(1, (now - clip.at) / clip.ms);
      shown = Math.max(shown, Math.min(end, clip.from + (end - clip.from) * p));
      const upTo = Math.floor(shown);
      while (drawn < upTo) drawGlyph(glyphs[drawn++] ?? '');
      if (p >= 1 && drawn < glyphs.length) {
        // Said all of this sentence; the next clip restarts the clock.
        if (follow) words.scrollTop = words.scrollHeight;
        typing = null;
        last = 0;
        return;
      }
    } else if (drawn < glyphs.length) {
      typing = null;
      last = 0;
      return;
    }
  } else if (hold > 0) {
    hold -= dt;
  } else {
    shown = Math.min(glyphs.length, shown + typeStep(glyphs.length - shown, dt));
    const end = Math.floor(shown);
    while (drawn < end) {
      const ch = glyphs[drawn++] ?? '';
      drawGlyph(ch);
      // A breath after punctuation that ends a phrase, not after the dot in "3.5".
      const after = glyphs[drawn];
      if (after === undefined || /\s/.test(after)) {
        hold = pauseAfter(ch, glyphs.length - drawn);
        if (hold > 0) {
          shown = drawn;
          break;
        }
      }
    }
  }
  if (follow) words.scrollTop = words.scrollHeight;
  if (drawn < glyphs.length) {
    typing = frames.request(tick);
    return;
  }
  typing = null;
  last = 0;
  hold = 0;
  if (settled) speech.classList.remove('typing');
  linger();
}

/** Once she has finished, said it all, and stopped actually speaking, the clock to evaporate starts. */
function linger(): void {
  if (!settled || drawn < glyphs.length || speech.hidden || herVoiceActive) return;
  speech.classList.remove('typing');
  if (lingerTimer !== null) clearTimeout(lingerTimer);
  if (readingHold()) return;
  lingerTimer = setTimeout(evaporate, lingerMs(target));
}

/**
 * The pointer resting on her words holds them, but only while the window has the keyboard. She
 * sits by the pointer and her words by her, so a pointer left there while you work elsewhere held
 * a bubble up for minutes (Nico, 12 Dec 2026).
 */
function readingHold(): boolean {
  return speech.matches(':hover') && document.hasFocus();
}

function evaporate(): void {
  clearTimers();
  // Put away on purpose: a voice that starts later has no held words to bring back.
  awaitingVoice = false;
  if (voiceGiveUp !== null) clearTimeout(voiceGiveUp);
  voiceGiveUp = null;
  // Each letter gets its own drift, a little later along the line, like your words when you send them.
  const letters = words.querySelectorAll<HTMLSpanElement>('.g');
  const spread = Math.min(4.5, 190 / Math.max(1, letters.length));
  letters.forEach((g, i) => {
    g.style.setProperty('--d', `${Math.round(i * spread)}ms`);
    g.style.setProperty('--dx', `${(Math.random() - 0.4) * 12}px`);
    g.style.setProperty('--dy', `${-10 - Math.random() * 16}px`);
    g.style.setProperty('--rot', `${(Math.random() - 0.5) * 10}deg`);
  });
  speech.classList.remove('shown', 'typing');
  speech.classList.add('gone');
  goneTimer = setTimeout(() => {
    speech.hidden = true;
    speech.classList.remove('gone', 'thinking');
    clearWords();
    glyphs = [];
    target = '';
    shown = 0;
    settle();
  }, 1250);
}

// Reading it is a reason to keep it: the pointer on the bubble holds it, and leaving restarts the clock.
speech.addEventListener('mouseenter', () => {
  if (!document.hasFocus()) return;
  if (lingerTimer !== null) clearTimeout(lingerTimer);
  lingerTimer = null;
});
speech.addEventListener('mouseleave', () => {
  // Not held, so its clock is already running: passing over it does not start it again.
  if (!document.hasFocus() && lingerTimer !== null) return;
  // Words you have selected stay until you have copied them and clicked away.
  const picked = window.getSelection();
  if (picked && !picked.isCollapsed && speech.contains(picked.anchorNode)) return;
  linger();
});
document.addEventListener('selectionchange', () => {
  const picked = window.getSelection();
  if (picked && picked.isCollapsed && !readingHold() && lingerTimer === null && !speech.hidden && settled) linger();
});

/** A one-off line in her bubble (a reminder), typed and evaporating like a reply. */
function sayOnce(text: string): void {
  if (busy) {
    notice(text);
    return;
  }
  say('');
  say(text);
  settled = true;
}

/** The small marks under her words: what her skills really did, struck through when one failed. */
function drawReceipts(items: { label: string; struck: boolean }[]): void {
  speech.querySelector('.receipts')?.remove();
  const row = document.createElement('div');
  row.className = 'receipts';
  for (const item of items) {
    const mark = document.createElement('span');
    mark.className = item.struck ? 'receipt failed' : 'receipt';
    mark.textContent = item.label;
    row.append(mark);
  }
  if (target === '' && !awaitingVoice) {
    // A turn that ended on settled actions says nothing: the receipts are her whole reply, so the
    // bubble that was thinking (or already fading) shows them for a moment instead of vanishing.
    speech.classList.remove('thinking');
    clearWords();
    showBubble();
    speech.append(row);
    if (!busy) linger();
    return;
  }
  if (speech.hidden) showBubble();
  speech.append(row);
}

// ---------------------------------------------------------------------------------------------
// Cards: things that wait for you
// ---------------------------------------------------------------------------------------------

function card(kind: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = `card glass hit ${kind}`;
  cards.append(el);
  return el;
}

function removeCard(el: HTMLElement, after = 0): void {
  setTimeout(() => {
    el.classList.add('leaving');
    setTimeout(() => {
      el.remove();
      settle();
    }, 820);
  }, after);
}

/** A short line of chrome — "stopped", a reminder while she is busy — that fades on its own. */
function notice(text: string, ms = 4000): void {
  const el = card('notice');
  el.textContent = text;
  removeCard(el, ms);
}

/**
 * The confirmation card (NAV-91). Says what she wants to do, where, and why she is being asked,
 * and defaults to nothing: an unanswered card is a no, and it never evaporates on its own.
 */
function askToAct(event: Extract<ChatEvent, { type: 'confirm' }>): void {
  const el = card('confirm');
  openConfirms.set(event.id, el);

  const what = document.createElement('div');
  what.className = 'what';
  const mcp = event.server !== undefined;
  what.textContent = mcp
    ? `Navi wants to ${event.tool ?? event.action} on ${event.server}.`
    : event.app === '' ? `Navi wants to ${event.action}.` : `Navi wants to ${event.action} in ${event.app}.`;

  // An MCP card shows the exact arguments, one per line, in full: what is approved is what goes out.
  const why = document.createElement('div');
  why.className = 'why';
  if (mcp) {
    for (const [key, value] of Object.entries(event.args ?? {})) {
      const line = document.createElement('div');
      line.textContent = `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`;
      why.append(line);
    }
  } else {
    why.textContent = event.detail === '' ? event.reason : `${event.detail} — ${event.reason}`;
  }

  const actions = document.createElement('div');
  actions.className = 'actions';
  const answer = (said: boolean) => () => {
    window.naviChat?.confirm(event.id, said);
    openConfirms.delete(event.id);
    el.replaceChildren(document.createTextNode(said ? `Allowed: ${event.action}` : `Refused: ${event.action}`));
    removeCard(el, 1600);
  };
  const no = document.createElement('button');
  no.type = 'button';
  no.className = 'btn';
  no.textContent = 'No';
  no.addEventListener('click', answer(false));
  const yes = document.createElement('button');
  yes.type = 'button';
  yes.className = 'btn primary';
  yes.textContent = 'Let her';
  yes.addEventListener('click', answer(true));
  // No in front of yes, and neither is focused. This is not a dialog to dismiss.
  actions.append(no, yes);
  el.append(what, why, actions);
}

/**
 * Her "which one?" card (16 Dec 2026): the question, one button per option, and none of these.
 * Main takes it down when the wait is over, by the same id.
 */
function askWhich(event: Extract<ChatEvent, { type: 'choose' }>): void {
  const el = card('confirm');
  openConfirms.set(event.id, el);
  const what = document.createElement('div');
  what.className = 'what';
  what.textContent = event.question;
  const actions = document.createElement('div');
  actions.className = 'actions choices';
  const answer = (index: number | null, label: string) => () => {
    window.naviChat?.choose(event.id, index);
    openConfirms.delete(event.id);
    el.replaceChildren(document.createTextNode(label));
    removeCard(el, 1600);
  };
  event.options.forEach((option, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn primary';
    b.textContent = option;
    b.addEventListener('click', answer(i, option));
    actions.append(b);
  });
  const none = document.createElement('button');
  none.type = 'button';
  none.className = 'btn';
  none.textContent = event.none ?? 'None of these';
  none.addEventListener('click', answer(null, none.textContent));
  actions.append(none);
  el.append(what, actions);
}

/** The step bar for a walk-through (NAV-106): one card, updated in place across steps. */
function showGuideStep(event: Extract<ChatEvent, { type: 'guide' }>): void {
  guiding = true;
  if (guideCard === null) {
    guideCard = card('guide');
    const step = document.createElement('span');
    step.className = 'step';
    const label = document.createElement('div');
    label.className = 'what';
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'btn primary small';
    next.textContent = 'Next';
    next.title = 'Next step. Enter or Space does the same.';
    next.addEventListener('click', () => window.naviChat?.advanceGuide());
    guideCard.append(step, label, next);
  }
  (guideCard.querySelector('.step') as HTMLElement).textContent = `${event.index + 1} / ${event.total}`;
  (guideCard.querySelector('.what') as HTMLElement).textContent = event.text;
}

function endGuideStep(): void {
  guiding = false;
  if (guideCard) removeCard(guideCard);
  guideCard = null;
}

/**
 * The goal in hand as a small checklist (NAV-166), shown while the pill is up. Drawn from the
 * `goal` event, which core builds from the goals store alone; nothing here reads what she said.
 */
let goal: Checklist | null = null;
function drawGoal(list: Checklist | null): void {
  goal = list;
  goalPanel.hidden = list === null || !asking;
  if (list === null) {
    goalPanel.replaceChildren();
    return;
  }
  const title = document.createElement('div');
  title.className = 'title';
  const name = document.createElement('span');
  name.textContent = list.parked > 0 ? `${list.goal} (${list.parked} more waiting)` : list.goal;
  const drop = document.createElement('button');
  drop.type = 'button';
  drop.className = 'btn quiet small';
  drop.textContent = 'Drop';
  drop.title = 'Stop working on this goal.';
  drop.addEventListener('click', () => window.naviChat?.dropGoal?.(list.id));
  title.append(name, drop);

  const steps = document.createElement('ol');
  for (const step of list.steps) {
    const item = document.createElement('li');
    item.className = step.mark;
    item.textContent = step.text;
    if (step.reason !== undefined) {
      const why = document.createElement('span');
      why.className = 'why';
      why.textContent = ` · ${step.reason}`;
      item.append(why);
    }
    steps.append(item);
  }
  goalPanel.replaceChildren(title, steps);
}

// ---------------------------------------------------------------------------------------------
// When everything has evaporated, the window goes too
// ---------------------------------------------------------------------------------------------

function settle(): void {
  goalPanel.hidden = goal === null || !asking;
  // A panel beside the pill keeps it up: panels go only when you click away from them.
  if (panelOpen !== null) return;
  if (asking || busy || !speech.hidden || cards.childElementCount > 0) return;
  // Said but not yet answered (typed and sent, or a take still being heard): her reply is on its
  // way, and her bubble lives in this window, so the window stays up for it.
  if (pending !== null || hearing !== null) return;
  ask.hidden = true;
  setSolid(false);
  window.naviChat?.hide();
}

function setBusy(next: boolean): void {
  busy = next;
  dot.classList.toggle('busy', next);
  if (!next) {
    status.textContent = '';
    settled = true;
    if (speech.classList.contains('thinking') && !awaitingVoice) evaporate();
    else linger();
  }
}

// ---------------------------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------------------------

document.addEventListener('keydown', (e) => {
  // Advancing a walk-through (NAV-106) by keypress, only while one is showing a step.
  if (guiding && (e.key === 'Enter' || e.key === ' ') && !asking) {
    e.preventDefault();
    window.naviChat?.advanceGuide();
    return;
  }
  // Escape: stop her mid-reply; otherwise clear the air.
  if (e.key === 'Escape') {
    if (listening) {
      // Put away mid-take: main ends it unsent, rather than leaving it running out of sight.
      dropTake();
      window.naviChat?.dropVoice?.();
      closeAsk();
      return;
    }
    if (busy) {
      window.naviChat?.cancel();
      return;
    }
    if (asking && input.value !== '') {
      // Taken back, not sent: it still goes up as smoke rather than blinking out.
      puff(input.value, input);
      input.value = '';
      fit();
      return;
    }
    if (!speech.hidden) evaporate();
    closeAsk();
    return;
  }
  if (e.key === ',' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    window.naviChat?.openSettings();
    return;
  }
  // Answering her is just typing: any printable key while her bubble is up brings the pill back.
  if (!asking && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    // Opening the pill is interrupting her, here as with the summon and talk keys.
    if (hush()) window.naviChat?.interrupt?.();
    openAsk(e.key);
  }
});

// Click away from the pill and it goes. A draft is kept for the next time it comes up.
function clickedAway(): void {
  // Focus went to one of her panels, opened from the triforce: the pill stays.
  if (panelOpen !== null) return;
  // Still recording: the talk key ends a take, not a click somewhere else.
  if (listening) return;
  if (asking) closeAsk();
  dismiss();
}
window.addEventListener('blur', clickedAway);
// The keyboard gone (sent, or clicked away) with the pointer on her words: they are no longer held.
window.addEventListener('blur', () => {
  if (lingerTimer === null && !speech.hidden && !speech.classList.contains('gone')) linger();
});

/**
 * Opening an input cuts her off: her words dissolve now, and the rest of the turn she was in is
 * not drawn. Returns whether there was anything to stop, so a page-side opening tells main only
 * then. Main stops the turn itself and her voice.
 */
function hush(): boolean {
  const inTurn = busy || pending !== null;
  const showing = !speech.hidden && !speech.classList.contains('gone');
  const voiced = awaitingVoice || herVoiceActive;
  if (inTurn) {
    quiet = true;
    if (quietTimer !== null) clearTimeout(quietTimer);
    quietTimer = setTimeout(endQuiet, QUIET_MS);
  }
  pending = null;
  if (thinkTimer !== null) clearTimeout(thinkTimer);
  thinkTimer = null;
  if (voiceGiveUp !== null) clearTimeout(voiceGiveUp);
  voiceGiveUp = null;
  // Nothing more is typed into words that are leaving.
  if (typing !== null) frames.cancel(typing);
  typing = null;
  glyphs = glyphs.slice(0, drawn);
  herVoiceActive = false;
  clip = null;
  if (busy) {
    busy = false;
    dot.classList.remove('busy');
    status.textContent = '';
  }
  settled = true;
  if (showing) evaporate();
  return inTurn || showing || voiced;
}
function endQuiet(): void {
  quiet = false;
  if (quietTimer !== null) clearTimeout(quietTimer);
  quietTimer = null;
}
window.naviChat?.onInterrupt?.(() => {
  hush();
});

/**
 * A click anywhere else on the screen puts her words away once she has finished saying them: it
 * takes the focus from this window, which is how a click-through window hears of it. A click on
 * the bubble itself keeps it, so her words can be selected and copied.
 */
function dismiss(): void {
  if (busy || speech.hidden || speech.classList.contains('gone')) return;
  // A reply she has not finished saying aloud stays: its words are still to come.
  if (awaitingVoice || herVoiceActive) return;
  evaporate();
}

// ---------------------------------------------------------------------------------------------
// From main
// ---------------------------------------------------------------------------------------------

const CORE_LINE: Record<CoreState, string> = {
  remote: 'home',
  local: 'local',
  reconnecting: 'reconnecting…',
};

window.naviChat?.onCoreStatus(({ state }) => {
  coreState = state;
  provider.textContent = CORE_LINE[state];
  dot.classList.toggle('reconnecting', state === 'reconnecting');
});

// Shown (summon key, Chat in her menu, the end of setup): the pill comes up unless she is mid-reply.
window.naviChat?.onFocus(() => {
  if (pending === null && !busy) openAsk();
  else if (asking) input.focus();
  arm();
});

// The summon key again while the window is up: toggles the pill. Main has already cut her off.
window.naviChat?.onSummon?.(() => {
  if (asking) {
    if (input.value.trim() === '') closeAsk();
    else input.focus();
  } else {
    openAsk();
  }
  arm();
});

/**
 * Her bubble follows her. She keeps following the mouse while the chat is up, and main says where
 * she is on every move; the bubble sits just above her (below near the top of the screen). It
 * holds still while the pointer is on it, so it can be clicked into and copied from, and while it
 * fades, so the glass under it fades in the same place.
 */
let her: Point | null = null;
/**
 * Where the pointer was when she last moved, in window points, as main read it. Read fresh on
 * every move rather than kept from the page's own mouse events: those stop when the pointer is
 * over another window or the desktop changes, and a flag left set by the last one held her bubble
 * where it was all day while she flew off (Nico, 14 Dec 2026).
 */
let pointer: Point | null = null;
document.body.classList.toggle('roams', typeof window.naviChat?.onHer === 'function');
function placeSpeech(): void {
  if (speech.hidden || her === null) return;
  // Held still for the pointer, or while it fades, unless she has flown under it: following the
  // pointer onto her own bubble put her words on top of her (Nico, 12 Dec 2026).
  const size = { width: speech.offsetWidth, height: speech.offsetHeight };
  const box = { x: speech.offsetLeft, y: speech.offsetTop, ...size };
  const held = (pointer !== null && within(pointer, box)) || speech.classList.contains('gone');
  if (held && !coversHer(box, size, her)) return;
  const at = speechNearHer(her, size, { width: window.innerWidth, height: window.innerHeight });
  speech.style.left = `${at.x}px`;
  speech.style.top = `${at.y}px`;
}
new ResizeObserver(placeSpeech).observe(speech);

window.naviChat?.onHer?.((p) => {
  her = { x: p.x, y: p.y };
  pointer = p.pointer ?? null;
  placeSpeech();
});

window.naviChat?.onPlacement?.(({ side, x, y, width, height }) => {
  document.body.classList.toggle('above', side === 'above');
  stage.style.left = `${x}px`;
  stage.style.top = `${y}px`;
  stage.style.width = `${width}px`;
  stage.style.height = `${height}px`;
});

function run(ops: ChatOp[]): void {
  for (const op of ops) {
    switch (op.op) {
      case 'busy':
        setBusy(op.on);
        break;
      case 'reply':
        say(op.text);
        break;
      case 'approval':
        // No rating under her replies on the desktop: she reads how a reply landed from what you say next.
        break;
      case 'stopped':
        notice('stopped', 1800);
        break;
      case 'header':
        if (headerTimer !== null) clearTimeout(headerTimer);
        headerTimer = null;
        status.textContent = op.text;
        if (op.clearAfterMs !== undefined) {
          headerTimer = setTimeout(() => {
            status.textContent = '';
          }, op.clearAfterMs);
        }
        break;
      case 'down':
        // Asleep: the Diagnostics triangle turns its light, as a piece does when its page wants you.
        dot.querySelector('.hollow')?.classList.toggle('needs', op.on);
        break;
      case 'restore':
        // Core did not take it: the words come back to the pill, nothing was lost.
        pending = null;
        if (speech.classList.contains('thinking')) evaporate();
        input.value = input.value === '' ? op.text : `${op.text}\n${input.value}`;
        openAsk();
        break;
      case 'receipts':
        drawReceipts(op.items);
        break;
      case 'stray':
        window.naviChat?.stray(op.text);
        break;
    }
  }
}

window.naviChat?.onEvent((event) => {
  switch (event.type) {
    case 'provider':
      if (coreState === null) provider.textContent = event.remote ? 'cloud' : 'local';
      provider.classList.toggle('remote', event.remote);
      provider.title = event.remote
        ? `What you type is sent to ${event.model} on a hosted provider.`
        : `What you type stays on this machine (${event.model}).`;
      break;

    case 'emotion':
      // How she feels and what she calls you (emotions.md §9.3).
      mood.textContent = `${event.emotion} · ${event.relationship.replace('_', ' ')}`;
      if (event.triforce) showTriforce(event.triforce);
      break;

    case 'start':
    case 'delta':
    case 'action':
    case 'done':
    case 'error':
    case 'state':
    case 'presence':
      // Everything about a turn, and about her state, is decided in `chat-model.ts`: no text is
      // ever drawn for a failure, and a stray JSON reply is never drawn at all.
      if (quiet) {
        // The turn she was cut off in: kept in step, never drawn. Its end lifts the quiet.
        model.handle(event);
        const over = event.type === 'done' || event.type === 'error' || (event.type === 'state' && event.state !== 'busy');
        if (over) {
          endQuiet();
          settle();
        }
        break;
      }
      if (event.type === 'start') {
        pending = null;
        if (speech.hidden && thinkTimer === null) think();
      }
      // A turn that failed before it started is still answered: nothing more is on its way.
      if (event.type === 'error' || event.type === 'done') pending = null;
      run(model.handle(event));
      if (event.type === 'error' || event.type === 'done') settle();
      break;

    case 'reminder':
      // A hidden window has nothing to say it in; the bubble window carries reminders then.
      if (!document.hidden) sayOnce(`⏰ ${event.text}`);
      break;

    case 'confirm':
      askToAct(event);
      break;

    case 'choose':
      askWhich(event);
      break;

    case 'user':
      // Said on another surface. There is no transcript to put it in, and that is the point.
      break;

    case 'confirmClosed': {
      // Answered elsewhere (or timed out). Withdraw the card; nothing more for the user to do.
      const el = openConfirms.get(event.id);
      openConfirms.delete(event.id);
      if (el) removeCard(el);
      break;
    }

    case 'listening':
      // Shown rather than assumed: a recording nobody can see running is one nobody can stop.
      // Not "listening" until it is: the first take after launch can wait seconds on the device.
      status.textContent = event.on ? (recorder.recording() ? 'listening…' : 'opening the microphone…') : '';
      dot.classList.toggle('listening', event.on);
      break;

    case 'guide':
      showGuideStep(event);
      break;

    case 'guideEnd':
      endGuideStep();
      break;

    case 'goal':
      drawGoal(event.checklist);
      break;
  }
});

/**
 * The talk key (NAV-104). Main owns the global shortcut and decides when to listen; this window
 * does the listening, because the microphone is only reachable from a renderer. Not being able to
 * hear must never cost a turn she could still have had by keyboard.
 */
const recorder = createRecorder(
  (message) => window.naviChat?.voiceError(message),
  async () => (micSettings.builtIn ? builtInMic(await navigator.mediaDevices.enumerateDevices()) : null),
);

window.naviChat?.onVoiceSettings?.((s) => {
  micSettings = s;
  if (!s.input) disarm();
});

/**
 * Opens the microphone under the pill, to hear whether you talk instead of typing. Nothing is
 * sent anywhere until you do: only the last moment is kept while it waits.
 */
function arm(): void {
  if (!micSettings.input || armed || listening || !asking) return;
  armed = true;
  speechStart = createSpeechStart();
  void recorder.start();
  startWave();
}

/** The microphone closes again: you typed, or the pill went away. */
function disarm(): void {
  if (!armed) return;
  armed = false;
  speechStart = null;
  if (listening) return;
  stopWave();
  ask.classList.remove('mic');
  void recorder.stop();
}

/** Each frame while the open pill waits, or while a take begun in it goes on: has talking started, or ended? */
function hearForTalk(): void {
  if (speechStart === null) return;
  const state = speechStart.hear(recorder.sound(), performance.now());
  if (armed) {
    // Keys going: their clatter is not you talking. Listening starts afresh once they are still.
    if (performance.now() - typedAt < TYPING_QUIET_MS) {
      if (state !== 'waiting') speechStart = createSpeechStart();
      recorder.keepLast(PRE_ROLL_SECONDS);
      return;
    }
    if (state === 'waiting') {
      recorder.keepLast(PRE_ROLL_SECONDS);
      return;
    }
    // The pill has lost the keyboard and is on its way out: a sound now is not you answering it.
    if (!document.hasFocus()) {
      disarm();
      return;
    }
    armed = false;
    listening = true;
    pauseEnds = true;
    listenedAt = Date.now();
    missedTake = false;
    ask.classList.add('voice');
    window.naviChat?.beginVoice?.();
    return;
  }
  if (state === 'done') endTake();
}


// What she heard was said, and it is gone: the voice column thins away and she starts thinking.
function heard(): void {
  if (hearing !== null) clearTimeout(hearing);
  hearing = null;
}

window.naviChat?.onTranscript((text) => {
  heard();
  pending = text;
  input.value = '';
  closeAskQuietly();
  thinkSoon();
});

/** The microphone's dots, left of the triforce (NAV-104, made small 11 Dec 2026): grown each frame from what it hears. */
const WAVE_DOTS = 5;
const WAVE_MAX_H = 16;
const waveDots = Array.from({ length: WAVE_DOTS }, () => document.createElement('i'));
document.getElementById('wave')?.replaceChildren(...waveDots);
const waveNow = new Array<number>(WAVE_DOTS).fill(0);
let waveFrame: number | null = null;

function drawWave(): void {
  if (armed || (listening && pauseEnds)) hearForTalk();
  const shape = waveShape(recorder.sound(), WAVE_DOTS);
  waveDots.forEach((dot, i) => {
    // Quick to swell, slower to settle, so the dots breathe rather than flicker.
    const want = shape[i] ?? 0;
    const was = waveNow[i] ?? 0;
    const now = was + (want - was) * (want > was ? 0.5 : 0.18);
    waveNow[i] = now;
    dot.style.height = `${4 + now * (WAVE_MAX_H - 4)}px`;
    dot.style.opacity = String(0.35 + now * 0.65);
  });
  waveFrame = requestAnimationFrame(drawWave);
}

function startWave(): void {
  ask.classList.add('mic');
  waveNow.fill(0);
  if (waveFrame === null) waveFrame = requestAnimationFrame(drawWave);
}

/** Stops the dots. They keep their shape as the pill thins away. */
function stopWave(): void {
  if (waveFrame !== null) cancelAnimationFrame(waveFrame);
  waveFrame = null;
}

// Nothing worth sending: the pill opened to listen just folds back up, as if it were never asked.
/** The take ends unsent: nothing goes to main, and the pill is the text pill again. */
function dropTake(): void {
  if (!listening) return;
  listening = false;
  pauseEnds = false;
  speechStart = null;
  stopWave();
  void recorder.stop();
  // The column stays until `openAsk` widens it, so the summon key can tell it was just listening.
  status.textContent = '';
  dot.classList.remove('listening');
}
window.naviChat?.onVoiceDrop?.(() => {
  const was = listening;
  dropTake();
  // Dropped by main because the pill had already lost the keyboard: it goes, as a click away does.
  if (was && asking && !document.hasFocus()) {
    closeAsk();
    dismiss();
  }
});

window.naviChat?.onVoiceEmpty?.(() => {
  heard();
  // A take held long enough to have been meant, that still caught nothing: say so, rather than
  // fold away as if she never heard you ask. A quick accidental press still folds quietly.
  if (missedTake) notice('I didn’t catch that. Try again?', 3000);
  missedTake = false;
  closeAskQuietly();
  settle();
});

function closeAskQuietly(): void {
  disarm();
  asking = false;
  ask.classList.remove('shown');
  if (!held) input.value = '';
}

window.naviChat?.onListen((on) => {
  // A stop for a take that was never started (or already sent) has nothing to send back.
  if (on === listening) return;
  if (!on) {
    endTake();
    return;
  }
  // Held key: a take that ends when the key comes up. Over the open pill, its microphone is
  // already running, and what it kept from just before carries on into the take.
  armed = false;
  speechStart = null;
  listening = true;
  pauseEnds = false;
  listenedAt = Date.now();
  missedTake = false;
  void recorder.start().then(() => {
    if (listening && recorder.recording()) status.textContent = 'listening…';
  });
  // The box stays as it was, words and keyboard: you can still type while you hold it.
  openAsk();
  startWave();
  ask.classList.add('voice');
});

/**
 * The take is over. With nothing typed, the pill goes at once and what was heard goes to her, as
 * before. With words in the box, what was heard is written into the box after them instead, the
 * pill stays, and it is listening again: you send it all when you are ready.
 */
function endTake(): void {
  if (!listening) return;
  listening = false;
  pauseEnds = false;
  speechStart = null;
  stopWave();
  heard();
  const intoBox = asking && input.value.trim() !== '';
  if (intoBox) {
    ask.classList.remove('voice');
    void recorder.stop().then((wav) => {
      window.naviChat?.audio(wav, true);
      if (asking && !sendWhenHeard) arm();
    });
    return;
  }
  // Put away now: left up with its dots frozen while the take was transcribed, it looked as if
  // the key had not worked, and pressing it again started a new take. The window stays for her
  // answer (`hearing` holds it).
  closeAskQuietly();
  hearing = setTimeout(() => {
    hearing = null;
    settle();
  }, 30_000);
  void recorder.stop().then((wav) => {
    missedTake = wav === null && Date.now() - listenedAt >= MEANT_TAKE_MS;
    window.naviChat?.audio(wav);
  });
}

/** What was said, for the box: written after what was typed, never sent by itself. */
window.naviChat?.onVoiceDraft?.((text) => {
  if (text !== '' && asking) {
    const before = input.value.replace(/\s+$/, '');
    input.value = before === '' ? text : `${before} ${text}`;
    fit();
    input.setSelectionRange(input.value.length, input.value.length);
  }
  if (sendWhenHeard) {
    sendWhenHeard = false;
    send();
  }
});

ask.hidden = true;
window.naviChat?.ready();

// ---------------------------------------------------------------------------------------------
// The triforce: her three settings pages, lit by her three feelings (shared/triforce.ts)
// ---------------------------------------------------------------------------------------------


function showTriforce(levels: TriforceLevels): void {
  for (const el of pieces) {
    const light = pieceLight(levels[pieceOf(el)]);
    el.style.setProperty('--lit', String(light.opacity));
    el.style.setProperty('--sat', String(light.saturation));
  }
}

/** The empty triangle between the three: Diagnostics, which belongs to no feeling. */
const hollow = dot.querySelector<SVGElement>('.hollow');
const pageOf = (el: SVGElement): string => (el === hollow ? 'diagnostics' : PIECE_PAGE[pieceOf(el)]);

function pressPiece(el: SVGElement): void {
  // Only the pill's triforce opens pages, and not while it is listening: then it is a mark, as is
  // one that is thinning away: a click there was meant for her or for the desktop, and opened Diagnostics.
  if (!ask.classList.contains('shown') || ask.classList.contains('voice')) return;
  const r = ask.getBoundingClientRect();
  const at = el.getBoundingClientRect();
  const page = pageOf(el);
  // Set before the panel takes focus, so the blur that follows does not put the pill away.
  panelOpen = page;
  // The panel grows out of the piece pressed, so it says where that is.
  window.naviChat?.openPanel?.(
    page,
    { x: r.left, y: r.top, width: r.width, height: r.height },
    document.body.classList.contains('above') ? 'above' : 'below',
    { x: at.left + at.width / 2, y: at.top + at.height / 2 },
  );
}

for (const el of [...pieces, ...(hollow ? [hollow] : [])]) {
  // Pressing a piece must not take the caret out of the pill or submit the form.
  el.addEventListener('mousedown', (e) => e.preventDefault());
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    pressPiece(el);
  });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    pressPiece(el);
  });
}

window.naviChat?.onNeeds?.((needs) => {
  for (const el of pieces) el.classList.toggle('needs', needs[pieceOf(el)]);
});
window.naviChat?.onPanel?.((page) => {
  const closed = panelOpen !== null && page === null;
  panelOpen = page;
  // A click away from an open panel closes the panel, and the pill lost its focus to the panel
  // long before, so it hears no blur of its own: unless main hands the focus back (the click
  // stayed in Navi), that click was away from the pill too.
  if (closed) setTimeout(() => { if (!document.hasFocus()) clickedAway(); }, 150);
  for (const el of pieces) el.classList.toggle('open', PIECE_PAGE[pieceOf(el)] === page);
  hollow?.classList.toggle('open', page === 'diagnostics');
});
