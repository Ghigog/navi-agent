/**
 * The fairy renderer — canvas, carried over from the NAV-94 spike (`spike/fairy.js`).
 *
 * ADR 0001 measured this against FairyVisuals.gd's 520 lines of Godot drawing: mean frame
 * 0.208 ms, p99 0.6 ms, ~28x headroom against a 60fps budget on CPU raster with no GPU.
 * Rendering was never a reason to stay in Godot.
 *
 * The look is the redesign's: a pearl of light with four hairline wings, a small soft halo.
 * Mood is carried by the light rather than a wash of colour over the
 * screen, and she settles (dims, slows) when nothing has needed her for a while.
 */

import { type Rgb } from '../shared/emotion.js';
import { bodyState, INITIAL_BODY, reduceBody, type BodyModel, type BodyState } from '../shared/body.js';
import { flutterFor, IDLE_PARAMS, RESTING_WINGS, JOLT_MS, joltAt, LOOK_LEAN, rockAt, squashAt, stepBody, targetFor, wobble, type BodyParams } from '../shared/body-motion.js';
import type { WireEvent } from '../shared/protocol.js';
import { EMOJI_GROW_MS, EMOJI_HOLD_MS, EMOJI_RISE, EMOJI_SHRINK_MS, EMOJI_TOTAL_MS, glowAt, GLOW_TOTAL_MS, type Reaction } from '../shared/emoji.js';

/** How far out from her centre the pointing arrow sits — just past the halo, still in-window. */
export const POINTER_TIP = 29;

/**
 * She settles after this long with nothing happening: dimmer, slower wings, slower breath.
 * Anything that stirs her (a hover, a summons, a mood change, work, a flight) wakes her at once.
 */
export const DOZE_AFTER_MS = 45_000;
/** Drowsy (`shared/room.ts`: the Mac leaves her little room), she settles after only this long. */
export const DROWSY_DOZE_AFTER_MS = 5_000;
/** Drowsy, her wings beat this much slower. */
export const DROWSY_BEAT = 0.7;

/** Opacity while fully settled. Low enough to read past, high enough to find. */
export const DOZING_OPACITY = 0.6;

/**
 * Design units to CSS pixels. The geometry below is the redesign's (a 100-unit box centred on
 * her core, see the Navi redesign canvas) drawn at 0.8x, so her halo ends just inside the
 * pointing arrow's tip.
 */
const K = 0.8;

// The tint is computed in shared/emotion.ts so the main process can derive it too, without
// pulling the canvas renderer into its bundle. Re-exported here because this is where callers
// have always looked for it.
export { emotionColor, type Rgb } from '../shared/emotion.js';

export interface StatusLight extends Rgb {
  pulsing: boolean;
}

export interface Fairy {
  draw(t: number, dt: number): void;
  setTint(c: Rgb): void;
  setStatusLight(c: StatusLight | null): void;
  /**
   * Where she is pointing, relative to the centre of this window, or null when she is not
   * (NAV-103). The main process does the subtraction — see `main/follow.ts`'s `onFlight` — so
   * this never needs to know where its own window is on screen, which it cannot find out.
   */
  setPointer(relative: { x: number; y: number } | null): void;
  /**
   * Pops a floating emoji above her head (emotions.md §9.2). The caller decides when
   * (`trackEmoji`), because it is the side that remembers what she felt last.
   */
  showEmoji(char: string): void;
  /**
   * A brief glow (kind) or dim (mean) when she is spoken to that way (emotions.md §9.1). Her tint
   * is not changed: when it has played out she is at the brightness her Love Meter gives.
   */
  react(reaction: Reaction): void;
  /** Something wants her attention (a hover, a summons): wake her if she has settled. */
  stir(): void;
  /** An event from core that may change her body: asleep, waking, thinking, looking, dazed (NAV-158). */
  bodyEvent(event: WireEvent): void;
  /** Which way she is looking, as a vector from her centre, while a look tool runs; null for none. */
  setLook(relative: { x: number; y: number } | null): void;
  /** How fast her window is moving across the screen, in px/s: her wings beat with it. */
  setSpeed(pxPerSec: number): void;
  /**
   * The cursor landed on her (`shared/touch.ts`): she is shoved the way it was going and springs
   * back. `direction` is a unit vector in screen terms; `force` is 1 for a hard blow.
   */
  impact(direction: { x: number; y: number }, force: number): void;
  /** She is being stroked, or it has stopped: she rocks under it and glows a little. */
  setStroked(on: boolean): void;
  /** Her body state on the last frame drawn. */
  body(): BodyState;
  /**
   * She has dozed off (or is asleep) and nothing is playing: her wings are folded and nothing
   * on her moves faster than her breath, so a few frames a second draws her faithfully.
   */
  resting(): boolean;
}

/**
 * Her wings, one side's worth (the other is mirrored): the angle out from straight up that the
 * wing rests at, its length and greatest half-width, in design units. The lower pair beats a
 * little behind the upper, as an insect's hindwings do.
 */
const WINGS = [
  { angle: 40, len: 27, half: 8.5, lag: 0 },
  { angle: 118, len: 18, half: 6, lag: 0.7 },
] as const;

/** How far behind the wing its motion-blur echo trails, in radians of the beat. */
const ECHO_LAG = 0.85;

/**
 * One wing, pointing up from her core with its leading edge on the left: a rounded paddle,
 * widest towards the tip, with a straighter leading edge and a fuller trailing one. Pointed,
 * symmetric shapes read as petals rather than wings.
 */
function wingPath(c: CanvasRenderingContext2D, len: number, half: number): void {
  c.beginPath();
  c.moveTo(0, 0);
  c.bezierCurveTo(-0.25 * half, -0.3 * len, -0.75 * half, -0.7 * len, -0.55 * half, -0.95 * len);
  c.bezierCurveTo(-0.35 * half, -1.08 * len, 0.55 * half, -1.05 * len, 0.85 * half, -0.8 * len);
  c.bezierCurveTo(1.15 * half, -0.5 * len, 0.55 * half, -0.12 * len, 0, 0);
  c.closePath();
}

const DEG = Math.PI / 180;

/**
 * The emotion tint, split into a hue she glows in and how strongly she glows. `emotionColor`
 * darkens the whole colour as fondness drops, which painted straight onto a light would make
 * her muddy; here the hue stays luminous and the darkness becomes a fainter glow instead.
 */
export function lightFor(tint: Rgb): { hue: Rgb; glow: number } {
  const peak = Math.max(tint.r, tint.g, tint.b);
  if (peak < 8) return { hue: { r: 200, g: 205, b: 220 }, glow: 0.35 };
  // Lifted towards white a little, so a pure primary still reads as light rather than paint.
  const lift = (v: number): number => Math.round(255 * (0.25 + 0.75 * (v / peak)));
  return {
    hue: { r: lift(tint.r), g: lift(tint.g), b: lift(tint.b) },
    glow: Math.max(0.35, Math.min(1, peak / 255)),
  };
}

export interface FairyOptions {
  dpr?: number;
  size?: number;
  tint?: Rgb;
  /** Read each frame. Defaults to the system's prefers-reduced-motion. */
  reducedMotion?: () => boolean;
}

export function createFairy(canvas: HTMLCanvasElement, opts: FairyOptions = {}): Fairy {
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) throw new Error('2d canvas context unavailable');

  const dpr = opts.dpr ?? globalThis.devicePixelRatio ?? 1;
  const size = opts.size ?? 100;

  // Two sizes, and they are not the same number. The backing store is in device pixels, so it
  // scales with dpr; the element must still lay out at `size` CSS pixels.
  //
  // Setting only the first is the bug this comment exists to prevent. A canvas with no CSS size
  // lays out at its attribute size, so on a Retina display she became a 400px element inside a
  // 200px window and all you saw was her top-left quarter. It is invisible at dpr 1 — which is
  // every test, and every headless run — and obvious on the first real display.
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  ctx.scale(dpr, dpr);

  const cx = size / 2;
  const cy = size / 2;

  let tint: Rgb = opts.tint ?? { r: 168, g: 204, b: 255 };
  let statusLight: StatusLight | null = null;
  let pointer: { x: number; y: number } | null = null;
  /** The emoji currently playing, with the timestamp it started at. */
  let emoji: { char: string; startedAt: number } | null = null;
  /** The glow or dim currently playing (emotions.md §9.1), started the same way. */
  let reaction: { kind: Reaction; startedAt: number } | null = null;

  /** The blow she is still moving from, started on the next frame like an emoji. */
  let blow: { x: number; y: number; force: number; startedAt: number } | null = null;
  /** When the stroke she is under began, or null. `soothed` eases after it, 0..1. */
  let strokedAt: number | null = null;
  let soothed = 0;

  /** Set by anything that wakes her; turned into a timestamp on the next frame. */
  let stirred = true;
  let lastStir = 0;
  /** 0 = fully settled, 1 = fully awake. Eased, so she never snaps between the two. */
  let awake = 1;
  let beatPhase = 0;
  let body: BodyModel = INITIAL_BODY;
  let params: BodyParams = IDLE_PARAMS;
  let state: BodyState = 'idle';
  let look: { x: number; y: number } | null = null;
  let lastT = 0;
  const reduced = opts.reducedMotion ?? ((): boolean => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  let breathPhase = 0;
  /** The speed main last reported, and the flutter drawn, which chases it so a beat never jumps. */
  let speed = 0;
  let flutter = 0;
  /** Whether the last frame had her settling or settled, and nothing playing. */
  let dozing = false;

  const rgba = (c: Rgb, a: number): string => `rgba(${c.r},${c.g},${c.b},${a.toFixed(3)})`;

  function draw(t: number, dt: number): void {
    const c = ctx!;
    // A newly-requested emoji starts on the first frame that draws it, whatever the loop's clock
    // happens to be at.
    if (emoji !== null && emoji.startedAt === Number.NEGATIVE_INFINITY) emoji.startedAt = t;
    if (reaction !== null && reaction.startedAt === Number.NEGATIVE_INFINITY) reaction.startedAt = t;
    if (reaction !== null && t - reaction.startedAt >= GLOW_TOTAL_MS) reaction = null;
    if (blow !== null && blow.startedAt === Number.NEGATIVE_INFINITY) blow.startedAt = t;
    if (blow !== null && t - blow.startedAt >= JOLT_MS) blow = null;
    if (strokedAt === Number.NEGATIVE_INFINITY) strokedAt = t;
    soothed += ((strokedAt !== null ? 1 : 0) - soothed) * Math.min(1, dt / 350);
    if (stirred) {
      lastStir = t;
      stirred = false;
    }

    // Settling. Work, a flight or an emoji keep her awake for as long as they last.
    lastT = t;
    state = bodyState(body, t);
    const reducedMotion = reduced();
    let dir: { x: number; y: number } | null = null;
    if (look !== null) {
      const d = Math.hypot(look.x, look.y);
      if (d > 0) dir = { x: look.x / d, y: look.y / d };
    }
    const busy = statusLight !== null || pointer !== null || emoji !== null || reaction !== null || blow !== null || strokedAt !== null;
    // Asleep she never stirs, whatever else is going on.
    // Drowsy (the Mac leaves her little room), she nods off within seconds of being left.
    const dozeAfter = body.drowsy ? DROWSY_DOZE_AFTER_MS : DOZE_AFTER_MS;
    const target = state !== 'asleep' && (busy || t - lastStir < dozeAfter) ? 1 : 0;
    // Dozing, her wings fold behind her as they do in sleep; they open again the moment she stirs.
    const want = targetFor(state, dir, reducedMotion);
    params = stepBody(params, target === 0 ? { ...want, ...RESTING_WINGS } : want, dt, state);
    dozing = target === 0;
    // Waking is quick (a quarter second); settling takes a few seconds so it is never noticed.
    const ease = Math.min(1, dt / (target > awake ? 250 : 3000));
    awake += (target - awake) * ease;

    // Her wings beat with her speed: a slow, wide hover in place, quickening as she flies faster.
    // Speeding up is quick and easing off slower, so she keeps beating a moment after she stops.
    const flap = reducedMotion ? 0 : flutterFor(speed);
    flutter += (flap - flutter) * Math.min(1, dt / (flap > flutter ? 120 : 400));
    const flurry = awake * flutter;
    // The rate scales the whole beat, capped so a quick beat is still a beat at the active rate.
    const beatHz = Math.min(11, (1.2 + awake * 1.8 + flurry * 7) * params.wingRate) * (body.drowsy ? DROWSY_BEAT : 1);
    beatPhase += (dt / 1000) * beatHz * Math.PI * 2;
    const amp = (0.35 + awake * 0.2 + flurry * 0.45) * (0.25 + 0.75 * params.wingOpen);

    breathPhase += dt * (0.00084 + 0.00053 * awake) * params.breathRate;
    const breathe = 1.03 - 0.03 * Math.cos(breathPhase);

    // She hovers rather than hangs: a slow drift, and a small lift on each downstroke.
    const hover = 0.4 + 0.6 * awake;
    const shake = state === 'dazed' && body.dazedAt !== null ? wobble(t - body.dazedAt) : { dx: 0, tilt: 0 };
    // Touched: shoved along the blow and back, and rocking under a stroke. With reduced motion
    // she stays put and only the glow of a stroke shows.
    const feels = state !== 'asleep' && !reducedMotion;
    const jolt = blow !== null && feels ? joltAt(t - blow.startedAt, blow.force) : 0;
    const flat = blow !== null && feels ? squashAt(t - blow.startedAt, blow.force) : 0;
    const rock = strokedAt !== null && feels ? rockAt(t - strokedAt) : 0;
    const bx = cx + Math.sin(t * 0.0013) * 1.4 * K / 1.6 * hover + (params.lookX * LOOK_LEAN + shake.dx + rock + (blow?.x ?? 0) * jolt) * K;
    const by = cy + (Math.sin(t * 0.0021) * 2 + Math.sin(beatPhase) * 0.8 * amp) * (K / 1.6) * hover + (params.lookY * LOOK_LEAN + (blow?.y ?? 0) * jolt) * K;

    const lit = lightFor(tint);
    // Her colour drains towards a cool grey as she dims, and her glow weakens with it.
    const GREY = { r: 150, g: 160, b: 185 };
    const mixC = (a: number, b: number): number => Math.round(a + (b - a) * params.dim);
    // Spoken to kindly she brightens towards white for a moment; meanly, she drains towards the
    // same grey. `flash` is 0 outside that moment, which leaves her exactly as her tint has her.
    const flash = reaction === null ? 0 : glowAt(reaction.kind, t - reaction.startedAt);
    const toward = flash > 0 ? 255 : null;
    const flashC = (v: number, grey: number): number => Math.round(v + ((toward ?? grey) - v) * Math.abs(flash) * (flash > 0 ? 0.45 : 0.6));
    const hue = {
      r: flashC(mixC(lit.hue.r, GREY.r), GREY.r),
      g: flashC(mixC(lit.hue.g, GREY.g), GREY.g),
      b: flashC(mixC(lit.hue.b, GREY.b), GREY.b),
    };
    const glow = lit.glow * (1 - 0.4 * params.dim) * (1 + (flash > 0 ? 0.7 : 0.5) * flash) * (1 + 0.3 * soothed);

    c.clearRect(0, 0, size, size);
    c.save();
    c.globalAlpha = (DOZING_OPACITY + (1 - DOZING_OPACITY) * awake) * params.opacity;
    c.translate(bx, by);
    c.rotate(shake.tilt + rock * 0.03);
    if (flat > 0 && blow !== null) {
      // Flattened along the blow and a touch wider across it.
      const a = Math.atan2(blow.y, blow.x);
      c.rotate(a);
      c.scale(1 - flat, 1 + flat * 0.5);
      c.rotate(-a);
    }
    c.translate(-bx, -by);

    // Halo: small and soft, so the text under her stays readable.
    const haloR = 36 * K * breathe;
    const halo = c.createRadialGradient(bx, by, 0, bx, by, haloR);
    halo.addColorStop(0, rgba(hue, 0.34 * glow));
    halo.addColorStop(0.42, rgba(hue, 0.12 * glow));
    halo.addColorStop(1, rgba(hue, 0));
    c.fillStyle = halo;
    c.beginPath();
    c.arc(bx, by, haloR, 0, Math.PI * 2);
    c.fill();

    // Wings. Each beat sweeps the wing forward around its root while it turns edge-on (so it
    // narrows), with a faint echo trailing behind it: at these speeds that reads as a blur of
    // movement, which is what makes her flutter rather than flap.
    for (const w of WINGS) {
      const len = w.len * K * (0.6 + 0.4 * params.wingOpen);
      const half = w.half * K;
      for (const side of [-1, 1]) {
        for (const echo of [true, false]) {
          const theta = beatPhase - w.lag - (echo ? ECHO_LAG : 0);
          const sweep = amp * 13 * Math.sin(theta);
          const squash = 1 - amp * 0.62 * (0.5 - 0.5 * Math.cos(theta));
          // A glint as the wing turns flat to you.
          const sheen = (echo ? 0.3 : 1) * (0.7 + 0.4 * squash);

          c.save();
          c.translate(bx, by);
          c.rotate(side * (w.angle * (0.2 + 0.8 * params.wingOpen) + sweep) * DEG);
          c.scale(side * squash, 1);

          const fill = c.createLinearGradient(0, 0, 0, -len);
          fill.addColorStop(0, rgba(hue, 0.5 * sheen));
          fill.addColorStop(0.6, `rgba(255,255,255,${(0.17 * sheen).toFixed(3)})`);
          fill.addColorStop(1, `rgba(255,255,255,${(0.07 * sheen).toFixed(3)})`);
          wingPath(c, len, half);
          c.fillStyle = fill;
          c.fill();

          if (!echo) {
            // A faint dark under-edge: invisible on a dark desktop, and what keeps her wings
            // from vanishing over a white page.
            c.lineWidth = 1.4 * K;
            c.strokeStyle = 'rgba(28,36,64,0.16)';
            c.stroke();
            // A thin-film edge: cyan on the leading side, pink on the trailing one.
            const edge = c.createLinearGradient(-half, 0, half, 0);
            edge.addColorStop(0, 'rgba(159,243,255,0.75)');
            edge.addColorStop(0.5, 'rgba(255,255,255,0.85)');
            edge.addColorStop(1, 'rgba(255,196,238,0.75)');
            c.lineWidth = 0.55 * K;
            c.strokeStyle = edge;
            c.stroke();
            // Two veins.
            c.beginPath();
            c.moveTo(0, 0);
            c.quadraticCurveTo(0.1 * half, -0.5 * len, 0.05 * half, -0.9 * len);
            c.moveTo(0, 0);
            c.quadraticCurveTo(0.5 * half, -0.4 * len, 0.7 * half, -0.72 * len);
            c.lineWidth = 0.35 * K;
            c.strokeStyle = 'rgba(255,255,255,0.22)';
            c.stroke();
          }
          c.restore();
        }
      }
    }

    // Status ring (pale = thinking, purple = acting on the machine, grey = away). Drawn as a
    // dashed orbit that turns while it pulses: far more visible than a dot, and NAV-91 needs the
    // purple one seen whenever a write is in flight.
    if (statusLight) {
      const alpha = statusLight.pulsing ? 0.55 + Math.abs(Math.sin(t * 0.006)) * 0.45 : 0.9;
      c.save();
      c.translate(bx, by);
      c.rotate(-16 * DEG);
      c.setLineDash([5 * K, 3.4 * K]);
      c.lineDashOffset = statusLight.pulsing ? -t * 0.02 : 0;
      c.lineWidth = 0.8 * K;
      c.lineCap = 'round';
      c.strokeStyle = rgba(statusLight, alpha);
      c.beginPath();
      c.ellipse(0, 0, 15 * K, 5 * K, 0, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }

    // Pearl: a white heart, the mood hue at its rim, and one specular glint.
    const coreR = 8.5 * K * breathe;
    const core = c.createRadialGradient(bx, by, 0, bx, by, coreR);
    core.addColorStop(0, 'rgba(255,255,255,1)');
    core.addColorStop(0.38, 'rgba(255,255,255,1)');
    core.addColorStop(0.72, rgba(hue, 0.95));
    core.addColorStop(1, rgba(hue, 0));
    c.fillStyle = core;
    c.beginPath();
    c.arc(bx, by, coreR, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.9)';
    c.beginPath();
    c.arc(bx - 2.3 * K, by - 2.6 * K, 1.4 * K, 0, Math.PI * 2);
    c.fill();

    c.restore();

    // The pointing arrow (NAV-103): a slim dart just past the halo, aimed the way she is
    // travelling, fading out as she arrives — an arrow at the destination points at itself.
    if (pointer) {
      const distance = Math.hypot(pointer.x, pointer.y);
      const strength = Math.min(1, distance / 120);
      if (strength > 0.02) {
        const angle = Math.atan2(pointer.y, pointer.x);
        c.save();
        c.translate(cx, cy);
        c.rotate(angle);
        c.globalAlpha = strength;
        c.fillStyle = rgba(hue, 0.9);
        c.beginPath();
        c.moveTo(POINTER_TIP, 0);
        c.lineTo(POINTER_TIP - 7, -3);
        c.lineTo(POINTER_TIP - 4.75, 0);
        c.lineTo(POINTER_TIP - 7, 3);
        c.closePath();
        c.fill();
        c.restore();
      }
    }

    // The floating emoji (emotions.md §9.2): grow, hold one second, shrink, gone. She has no
    // face, so this and her colour are the whole of how a mood reaches the user — and colour
    // alone is a few degrees of hue nobody notices while reading.
    if (emoji) {
      const age = t - emoji.startedAt;
      if (age >= EMOJI_TOTAL_MS) {
        emoji = null;
      } else {
        // Overshoot slightly on the way in, so it pops rather than inflates.
        const scale =
          age < EMOJI_GROW_MS
            ? 1.12 * (1 - Math.pow(1 - age / EMOJI_GROW_MS, 3))
            : age < EMOJI_GROW_MS + EMOJI_HOLD_MS
              ? 1
              : 1 - (age - EMOJI_GROW_MS - EMOJI_HOLD_MS) / EMOJI_SHRINK_MS;

        // Drifts up as it goes, which is what makes it read as escaping rather than blinking.
        const rise = EMOJI_RISE + (age / EMOJI_TOTAL_MS) * 10;

        c.save();
        c.globalAlpha = Math.max(0, Math.min(1, scale));
        c.translate(cx, cy - rise);
        c.scale(Math.max(0, scale), Math.max(0, scale));
        c.font = '16px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(emoji.char, 0, 0);
        c.restore();
      }
    }
  }

  return {
    draw,
    setTint: (c) => {
      tint = c;
      stirred = true;
    },
    setStatusLight: (c) => {
      statusLight = c;
      stirred = true;
    },
    setPointer: (relative) => {
      pointer = relative;
      stirred = true;
    },
    showEmoji: (char) => {
      // Started from the next frame's clock rather than `performance.now()`: the loop's `t` is
      // its own timeline, and mixing the two makes the animation start part-way through.
      emoji = { char, startedAt: Number.NEGATIVE_INFINITY };
      stirred = true;
    },
    react: (kind) => {
      reaction = { kind, startedAt: Number.NEGATIVE_INFINITY };
      stirred = true;
    },
    stir: () => {
      stirred = true;
    },
    bodyEvent: (event) => {
      const next = reduceBody(body, event, lastT);
      if (next === body) return;
      body = next;
      stirred = true;
    },
    setLook: (relative) => {
      look = relative;
    },
    setSpeed: (pxPerSec) => {
      speed = Number.isFinite(pxPerSec) && pxPerSec > 0 ? pxPerSec : 0;
      if (speed > 0) stirred = true;
    },
    impact: (direction, force) => {
      const d = Math.hypot(direction.x, direction.y);
      if (d === 0 || !Number.isFinite(d) || !Number.isFinite(force)) return;
      blow = { x: direction.x / d, y: direction.y / d, force, startedAt: Number.NEGATIVE_INFINITY };
      stirred = true;
    },
    setStroked: (on) => {
      if (on === (strokedAt !== null)) return;
      strokedAt = on ? Number.NEGATIVE_INFINITY : null;
      stirred = true;
    },
    body: () => bodyState(body, lastT),
    // Settled far enough that her wings have finished folding, and the flutter of a flight is gone.
    resting: () => dozing && awake < 0.05 && params.wingOpen < 0.05 && flutter < 0.01,
  };
}
