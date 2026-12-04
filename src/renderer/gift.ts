/**
 * The gift: how she arrives.
 *
 * First run opens on an envelope of frosted glass with her light inside, fluttering about and
 * nudging the sides, drawn towards your pointer. Opening it lets her out: she rises from it and
 * the main process puts the real her on the desktop at that spot, from where she finds your
 * cursor on her own. Left in the envelope is a letter, which rises out and unfolds. Clicking
 * anywhere else puts it away, as does summoning her.
 *
 * There is no window around any of this: the envelope and the letter lie on the desktop, and
 * the page tells the main process when the pointer is over one of them (`solid`), so clicks
 * everywhere else reach whatever is underneath.
 *
 * She is her real self throughout, drawn by `fairy.ts` (via `her.ts`), not a stand-in.
 *
 * Only the theatre lives here. What she is told to say is `shared/letter.ts`; letting her out is
 * `release`, which the page calls with the point she left from.
 */

import { LETTER, letterParagraphs } from '../shared/letter.js';
import { mountHer } from './her.js';
import { createRustle, type Rustle } from './rustle.js';

export interface GiftOptions {
  /** She has left the envelope at this point in the page. */
  release(at: { x: number; y: number }): void;
  /** The pointer is over the envelope or the letter, so the page wants clicks there. */
  solid(on: boolean): void;
  reduceMotion: boolean;
  /** The summon key, as the letter should write it. */
  shortcut: string;
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const ease = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** Shows the envelope and resolves once the letter has been put away. */
export function openGift(opts: GiftOptions): Promise<void> {
  const gift = $('gift');
  const envelope = $('envelope');
  const light = $('light');
  const folded = $('folded');
  const paper = $('paper');
  const note = $('note');
  const body = $('note-body');

  writeLetter(body, opts.shortcut);
  document.body.classList.add('gifting');
  gift.hidden = false;

  // Same 100px as the overlay (`overlay.ts`'s SIZE): she has to be the same size the moment she
  // steps out, or the hand-off from this her to the real one on the desktop reads as two fairies.
  const her = mountHer($<HTMLCanvasElement>('light-her'), 100);
  // Your pointer near the envelope wakes her the way a hover does on the desktop.
  envelope.addEventListener('pointerenter', () => her.fairy.stir());
  const sound = createRustle();
  const stopFlutter = flutter(envelope, light, opts.reduceMotion, sound);

  // Clicks land on the page only over the envelope or the letter.
  let solid = false;
  const onPointer = (e: PointerEvent): void => {
    const over = [envelope, note].some((el) => {
      if (el.hidden || getComputedStyle(el).visibility === 'hidden') return false;
      const r = el.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    });
    if (over !== solid) opts.solid((solid = over));
  };
  window.addEventListener('pointermove', onPointer);

  return new Promise((done) => {
    let opened = false;
    let out = false;
    let leaving = false;
    /** Put away: a click anywhere off the letter, the window losing focus, or her summon key. */
    const leave = async (): Promise<void> => {
      if (!out || leaving) return;
      leaving = true;
      window.removeEventListener('pointermove', onPointer);
      opts.solid(false);
      gift.classList.add('leaving');
      await wait(opts.reduceMotion ? 0 : 700);
      gift.hidden = true;
      done();
    };
    window.addEventListener('blur', () => void leave());
    document.addEventListener('pointerdown', (e) => {
      if (!note.contains(e.target as Node)) void leave();
    });
    const open = async (): Promise<void> => {
      if (opened) return;
      opened = true;
      const from = stopFlutter();

      if (opts.reduceMotion) {
        const r = light.getBoundingClientRect();
        opts.release({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
        her.stop();
        envelope.hidden = true;
        paper.classList.add('shown');
        out = true;
        return;
      }

      // The seal lifts, the flap swings back.
      envelope.classList.add('open');
      sound.flap();
      setTimeout(() => envelope.classList.add('flap-behind'), 380);
      await wait(420);

      // She rises out of the pocket, clears it, and looks around once.
      her.fairy.react('kind');
      setTimeout(() => sound.shimmer(), 380);
      await escape(envelope, light, from);
      const r = light.getBoundingClientRect();
      opts.release({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      // She is out: from here, clicking away or summoning her puts the letter away.
      out = true;
      light.classList.add('gone');
      setTimeout(() => her.stop(), 300);
      await wait(500);

      // What she left behind comes out after her, and the envelope falls away.
      sound.slide();
      await rise(folded);
      envelope.classList.add('away');
      if (leaving) return;
      await unfold(paper, note, body, folded, sound);
    };
    envelope.addEventListener('click', () => void open());
    envelope.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        void open();
      }
    });
    envelope.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
  });
}

function writeLetter(into: HTMLElement, shortcut: string): void {
  const p = (text: string, cls?: string): HTMLParagraphElement => {
    const el = document.createElement('p');
    if (cls) el.className = cls;
    el.textContent = text;
    return el;
  };
  into.replaceChildren(
    p(LETTER.greeting, 'greet'),
    ...letterParagraphs(shortcut).map((t) => p(t)),
    p(LETTER.signoff, 'sign'),
  );
}

// ---------------------------------------------------------------------------------------------
// Inside the envelope
// ---------------------------------------------------------------------------------------------

/**
 * Her, in the envelope: wandering, with a quick flutter on top, and every so often darting for a
 * side. She cannot get through it. She hits it, bounces back, and the envelope answers: it rocks
 * away from the blow, the glass gives where she struck, and the paper inside rustles. Your
 * pointer draws her to it, and she presses against the glass on that side. Returns a stop that
 * leaves her where she is and reports where that is, in envelope coordinates.
 */
function flutter(envelope: HTMLElement, light: HTMLElement, still: boolean, sound: Rustle): () => { x: number; y: number } {
  const w = envelope.offsetWidth;
  const h = envelope.offsetHeight;
  const press = envelope.querySelector<HTMLElement>('#press');
  // The walls, as far as her centre can go: her wings are about this far out from it.
  const wall = { left: 44, right: w - 44, top: h * 0.42, bottom: h - 38 };
  const pos = { x: w / 2, y: h * 0.66 };
  const vel = { x: 0, y: 0 };
  let goal = { ...pos };
  let pointer: { x: number; y: number } | null = null;
  let near = false;
  let nextGoal = 0;
  let lastHit = 0;
  let running = true;
  let frame = 0;
  let then = performance.now();
  let rock: Animation | null = null;

  const place = (x: number, y: number, t: number): void => {
    const flick = still ? 0 : 1;
    const fx = (Math.sin(t / 97) * 1.6 + Math.sin(t / 41) * 0.8) * flick;
    const fy = (Math.cos(t / 83) * 2.2 + Math.sin(t / 37) * 0.9) * flick;
    const pulse = 1 + (near ? 0.06 : 0);
    light.style.transform = `translate(${x + fx}px, ${y + fy}px) scale(${pulse})`;
  };

  /** The envelope taking a blow from inside at (x, y), moving at `speed`. */
  const hit = (x: number, y: number, side: -1 | 1, speed: number, t: number): void => {
    if (t - lastHit < 220) return;
    lastHit = t;
    const force = Math.min(1, speed / 260);
    sound.bump(force);
    rock?.cancel();
    const tilt = side * (0.6 + 1.6 * force);
    const push = side * (1 + 3 * force);
    rock = envelope.animate(
      [
        { transform: 'none' },
        { transform: `translateX(${push}px) rotate(${tilt}deg) scaleX(${1 + 0.012 * force})`, offset: 0.18 },
        { transform: `translateX(${-push * 0.35}px) rotate(${-tilt * 0.35}deg)`, offset: 0.5 },
        { transform: `translateX(${push * 0.1}px) rotate(${tilt * 0.1}deg)`, offset: 0.78 },
        { transform: 'none' },
      ],
      { duration: 640, easing: 'ease-out' },
    );
    if (press) {
      press.style.left = `${x}px`;
      press.style.top = `${y}px`;
      press.animate(
        [
          { opacity: 0, transform: 'scale(0.6)' },
          { opacity: 0.5 + 0.5 * force, transform: 'scale(1)', offset: 0.15 },
          { opacity: 0, transform: 'scale(1.15)' },
        ],
        { duration: 700, easing: 'ease-out' },
      );
    }
  };

  const onMove = (e: PointerEvent): void => {
    const r = envelope.getBoundingClientRect();
    pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    near = e.clientX > r.left - 30 && e.clientX < r.right + 30 && e.clientY > r.top - 30 && e.clientY < r.bottom + 30;
    if (!near) pointer = null;
  };
  const onLeave = (): void => {
    pointer = null;
    near = false;
  };
  window.addEventListener('pointermove', onMove);
  document.addEventListener('pointerleave', onLeave);

  const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
  const tick = (t: number): void => {
    if (!running) return;
    const dt = Math.min(48, t - then) / 1000;
    then = t;

    if (t > nextGoal) {
      // Now and then she darts at a side, aiming past it; otherwise she wanders.
      const dart = Math.random() < 0.3 && pointer === null;
      if (dart) {
        const left = Math.random() < 0.5;
        goal = { x: left ? wall.left - 60 : wall.right + 60, y: wall.top + Math.random() * (wall.bottom - wall.top) };
        nextGoal = t + 900;
      } else {
        goal = { x: wall.left + Math.random() * (wall.right - wall.left), y: wall.top + Math.random() * (wall.bottom - wall.top) };
        nextGoal = t + 1400 + Math.random() * 1600;
      }
    }
    // Your pointer wins over wandering: she goes to the glass nearest it.
    const target = pointer ? { x: clamp(pointer.x, wall.left - 30, wall.right + 30), y: clamp(pointer.y, wall.top, wall.bottom) } : goal;
    const pull = pointer ? 7 : 3.4;
    vel.x += (target.x - pos.x) * pull * dt;
    vel.y += (target.y - pos.y) * pull * dt;
    const drag = Math.pow(0.05, dt);
    vel.x *= drag;
    vel.y *= drag;
    pos.x += vel.x * dt * 4;
    pos.y += vel.y * dt * 4;

    // The walls. She stops at them and bounces back; a hard enough blow moves the envelope.
    const sx = Math.abs(vel.x) * 4;
    if (pos.x < wall.left) {
      pos.x = wall.left;
      if (sx > 40) hit(pos.x - 30, pos.y, -1, sx, t);
      vel.x = Math.abs(vel.x) * 0.45;
      if (!pointer) goal = { x: w / 2, y: pos.y };
    } else if (pos.x > wall.right) {
      pos.x = wall.right;
      if (sx > 40) hit(pos.x + 30, pos.y, 1, sx, t);
      vel.x = -Math.abs(vel.x) * 0.45;
      if (!pointer) goal = { x: w / 2, y: pos.y };
    }
    if (pos.y < wall.top) {
      pos.y = wall.top;
      vel.y = Math.abs(vel.y) * 0.4;
    } else if (pos.y > wall.bottom) {
      pos.y = wall.bottom;
      vel.y = -Math.abs(vel.y) * 0.4;
    }
    place(pos.x, pos.y, t);
    frame = requestAnimationFrame(tick);
  };
  if (still) place(pos.x, pos.y, 0);
  else frame = requestAnimationFrame(tick);

  return () => {
    running = false;
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerleave', onLeave);
    rock?.cancel();
    return { ...pos };
  };
}

/** Up out of the pocket, then one small loop of delight above the envelope. */
async function escape(envelope: HTMLElement, light: HTMLElement, from: { x: number; y: number }): Promise<void> {
  const w = envelope.offsetWidth;
  const top = -64;
  const mid = { x: w / 2, y: envelope.offsetHeight * 0.32 };
  const at = (x: number, y: number, s = 1): string => `translate(${x}px, ${y}px) scale(${s})`;
  light.style.transform = at(from.x, from.y);
  // Behind the frosted front until she clears the opening.
  await light.animate([{ transform: at(from.x, from.y) }, { transform: at(mid.x, mid.y, 1.05) }], {
    duration: 520,
    easing: ease,
    fill: 'forwards',
  }).finished;
  light.classList.add('out');
  // Out of the inside and in front of the glass.
  if (light.parentElement) light.parentElement.style.zIndex = '6';
  const r = 16;
  const loop: Keyframe[] = [{ transform: at(mid.x, mid.y, 1.05), offset: 0 }];
  loop.push({ transform: at(w / 2, top, 1.2), offset: 0.45 });
  for (let i = 1; i <= 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    loop.push({ transform: at(w / 2 + Math.sin(a) * r, top - (1 - Math.cos(a)) * r * 0.8, 1.2), offset: 0.45 + (i / 8) * 0.55 });
  }
  await light.animate(loop, { duration: 1500, easing: 'ease-in-out', fill: 'forwards' }).finished;
}

/** The folded letter slides up out of the envelope it came in. */
async function rise(folded: HTMLElement): Promise<void> {
  await folded.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-46%)' }], {
    duration: 560,
    easing: ease,
    fill: 'forwards',
  }).finished;
  folded.classList.add('out');
}

// ---------------------------------------------------------------------------------------------
// The letter
// ---------------------------------------------------------------------------------------------

/**
 * Carries the folded letter to where the open one will be, then opens it the way a letter
 * opens: folded in thirds around the middle, the top third lifts up first, then the bottom
 * third comes down. Each flap carries the real text of its third on its face, so when it lands
 * the page under it takes over without a seam.
 */
async function unfold(paper: HTMLElement, note: HTMLElement, body: HTMLElement, folded: HTMLElement, sound: Rustle): Promise<void> {
  const third = Math.ceil(note.offsetHeight / 3);
  note.style.minHeight = `${third * 3}px`;

  const crease = (y: number): void => {
    const line = document.createElement('div');
    line.className = 'crease';
    line.style.top = `${y}px`;
    paper.append(line);
  };
  crease(third);
  crease(third * 2);

  const flap = (index: 0 | 2): { el: HTMLElement; shade: HTMLElement } => {
    const el = document.createElement('div');
    el.className = 'flap';
    el.style.top = `${index * third}px`;
    el.style.height = `${third}px`;
    el.style.transformOrigin = index === 0 ? '50% 100%' : '50% 0';
    const face = document.createElement('div');
    face.className = 'flap-face';
    const copy = body.cloneNode(true) as HTMLElement;
    copy.removeAttribute('id');
    copy.style.top = `${-index * third}px`;
    face.append(copy);
    const shade = document.createElement('div');
    shade.className = 'flap-shade';
    face.append(shade);
    const back = document.createElement('div');
    back.className = 'flap-back';
    el.append(face, back);
    paper.append(el);
    return { el, shade };
  };
  const bottom = flap(2);
  const top = flap(0);
  top.el.style.zIndex = '2';
  bottom.el.style.zIndex = '1';
  top.el.style.transform = 'rotateX(-180deg)';
  bottom.el.style.transform = 'rotateX(180deg)';
  note.style.clipPath = `inset(${third}px 0 ${third}px 0)`;
  note.style.boxShadow = 'none';

  // The envelope's folded sheet glides into the folded letter's place, then becomes it.
  folded.classList.add('gliding');
  const from = folded.getBoundingClientRect();
  const to = paper.getBoundingClientRect();
  const target = { left: to.left, top: to.top + third, width: to.width, height: third };
  await folded.animate(
    [
      { transform: 'translate(0, -46%)' },
      {
        transform: `translate(${target.left - from.left}px, ${target.top - from.top - from.height * 0.46}px) scale(${target.width / from.width}, ${target.height / from.height})`,
      },
    ],
    // Slow all the way in, so it settles rather than lands.
    { duration: 1200, easing: 'cubic-bezier(0.25, 0.1, 0.15, 1)', fill: 'forwards' },
  ).finished;
  // The sheet hands over to the letter by fading through it, not by swapping in one frame.
  paper.classList.add('shown');
  await Promise.all([
    paper.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' }).finished,
    folded.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'ease-in', fill: 'forwards' }).finished,
  ]);
  folded.style.visibility = 'hidden';
  await wait(200);

  const open = async (f: { el: HTMLElement; shade: HTMLElement }, start: string): Promise<void> => {
    sound.unfold();
    f.shade.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: 900, easing: ease, fill: 'forwards' });
    await f.el.animate([{ transform: start }, { transform: 'rotateX(0deg)' }], {
      duration: 900,
      easing: 'cubic-bezier(0.45, 0, 0.2, 1)',
      fill: 'forwards',
    }).finished;
  };
  await open(top, 'rotateX(-180deg)');
  note.style.clipPath = `inset(0 0 ${third}px 0)`;
  top.el.remove();
  await wait(140);
  await open(bottom, 'rotateX(180deg)');
  note.style.clipPath = '';
  bottom.el.remove();
  note.animate([{ boxShadow: '0 0 0 rgba(0,0,0,0)' }, { boxShadow: getComputedStyle(note).getPropertyValue('--paper-shadow') || 'none' }], {
    duration: 600,
    easing: ease,
  });
  note.style.boxShadow = '';
}
