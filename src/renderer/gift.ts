/**
 * The gift: how she arrives.
 *
 * First run opens on an envelope of frosted glass with her light inside, fluttering about and
 * nudging the sides, drawn towards your pointer. Opening it lets her out: she rises from it and
 * the main process puts the real her on the desktop at that spot, from where she finds your
 * cursor on her own. Left in the envelope is a letter, which rises out, unfolds, and asks one
 * thing of you before the setup begins: that you'll look after her.
 *
 * She is her real self throughout, drawn by `fairy.ts` (via `her.ts`), not a stand-in.
 *
 * Only the theatre lives here. What she is told to say is `shared/letter.ts`; letting her out is
 * `release`, which the page calls with the point she left from.
 */

import { LETTER } from '../shared/letter.js';
import { mountHer } from './her.js';

export interface GiftOptions {
  /** She has left the envelope at this point in the page. */
  release(at: { x: number; y: number }): void;
  /** Your promise, as the button you pressed: it goes up as smoke like any answer. */
  promised(from: HTMLElement): void;
  reduceMotion: boolean;
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const ease = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** Shows the envelope and resolves once the letter is read and the promise made. */
export function openGift(opts: GiftOptions): Promise<void> {
  const gift = $('gift');
  const envelope = $('envelope');
  const light = $('light');
  const folded = $('folded');
  const hint = $('hint');
  const paper = $('paper');
  const note = $('note');
  const body = $('note-body');
  const promise = $<HTMLButtonElement>('promise');

  writeLetter(body);
  promise.textContent = LETTER.promise;
  document.body.classList.add('gifting');
  gift.hidden = false;

  const her = mountHer($<HTMLCanvasElement>('light-her'), 120);
  // Your pointer near the envelope wakes her the way a hover does on the desktop.
  envelope.addEventListener('pointerenter', () => her.fairy.stir());
  const stopFlutter = flutter(envelope, light, opts.reduceMotion);
  const hintTimer = setTimeout(() => hint.classList.add('on'), opts.reduceMotion ? 0 : 3200);

  return new Promise((done) => {
    let opened = false;
    const open = async (): Promise<void> => {
      if (opened) return;
      opened = true;
      clearTimeout(hintTimer);
      hint.classList.add('off');
      const from = stopFlutter();

      if (opts.reduceMotion) {
        const r = light.getBoundingClientRect();
        opts.release({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
        her.stop();
        envelope.hidden = true;
        paper.classList.add('shown');
        promise.classList.add('on');
        return;
      }

      // The seal lifts, the flap swings back.
      envelope.classList.add('open');
      setTimeout(() => envelope.classList.add('flap-behind'), 380);
      await wait(420);

      // She rises out of the pocket, clears it, and looks around once.
      her.fairy.react('kind');
      await escape(envelope, light, from);
      const r = light.getBoundingClientRect();
      opts.release({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      light.classList.add('gone');
      setTimeout(() => her.stop(), 300);
      await wait(500);

      // What she left behind comes out after her, and the envelope falls away.
      await rise(folded);
      envelope.classList.add('away');
      await unfold(paper, note, body, folded);
      await wait(1400);
      promise.classList.add('on');
      promise.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
    };
    envelope.addEventListener('click', () => void open());
    envelope.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        void open();
      }
    });
    promise.addEventListener('click', async () => {
      opts.promised(promise);
      promise.classList.remove('on');
      gift.classList.add('leaving');
      await wait(opts.reduceMotion ? 0 : 700);
      gift.hidden = true;
      document.body.classList.remove('gifting');
      done();
    });
    envelope.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
  });
}

function writeLetter(into: HTMLElement): void {
  const p = (text: string, cls?: string): HTMLParagraphElement => {
    const el = document.createElement('p');
    if (cls) el.className = cls;
    el.textContent = text;
    return el;
  };
  into.replaceChildren(
    p(LETTER.greeting, 'greet'),
    ...LETTER.paragraphs.map((t) => p(t)),
    p(LETTER.signoff, 'sign'),
    p(LETTER.postscript, 'ps'),
  );
}

// ---------------------------------------------------------------------------------------------
// Inside the envelope
// ---------------------------------------------------------------------------------------------

/**
 * Her, in the envelope: wandering, with a quick flutter on top, bumping a side now and then
 * (the envelope gives a little), and drifting to whichever side your pointer is. Returns a stop
 * that leaves her where she is and reports where that is, in envelope coordinates.
 */
function flutter(envelope: HTMLElement, light: HTMLElement, still: boolean): () => { x: number; y: number } {
  const w = envelope.offsetWidth;
  const h = envelope.offsetHeight;
  // Inside the pocket, below the flap's point, clear of the edges.
  const box = { left: 58, right: w - 58, top: h * 0.64, bottom: h - 46 };
  const pos = { x: w / 2, y: h * 0.7 };
  const vel = { x: 0, y: 0 };
  let goal = { ...pos };
  let pointer: { x: number; y: number } | null = null;
  let near = false;
  let nextGoal = 0;
  let running = true;
  let frame = 0;
  let then = performance.now();

  const place = (x: number, y: number, t: number): void => {
    const flick = still ? 0 : 1;
    const fx = Math.sin(t / 97) * 1.6 * flick + Math.sin(t / 41) * 0.8 * flick;
    const fy = Math.cos(t / 83) * 2.2 * flick + Math.sin(t / 37) * 0.9 * flick;
    const pulse = 1 + (near ? 0.08 : 0) + Math.sin(t / 420) * 0.03 * flick;
    light.style.transform = `translate(${x + fx}px, ${y + fy}px) scale(${pulse})`;
  };

  const onMove = (e: PointerEvent): void => {
    const r = envelope.getBoundingClientRect();
    pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    near = e.clientX > r.left - 30 && e.clientX < r.right + 30 && e.clientY > r.top - 30 && e.clientY < r.bottom + 30;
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
      // Every so often she darts for a side and bumps it; otherwise she wanders.
      const bump = Math.random() < 0.28 && pointer === null;
      if (bump) {
        const left = Math.random() < 0.5;
        goal = { x: left ? box.left - 8 : box.right + 8, y: box.top + Math.random() * (box.bottom - box.top) };
        setTimeout(() => {
          if (!running) return;
          envelope.classList.remove('nudge-l', 'nudge-r');
          void envelope.offsetWidth;
          envelope.classList.add(left ? 'nudge-l' : 'nudge-r');
        }, 380);
        nextGoal = t + 700;
      } else {
        goal = {
          x: box.left + Math.random() * (box.right - box.left),
          y: box.top + Math.random() * (box.bottom - box.top),
        };
        nextGoal = t + 1400 + Math.random() * 1600;
      }
    }
    // Your pointer wins over wandering: she presses towards it.
    const target = pointer
      ? { x: clamp(pointer.x, box.left, box.right), y: clamp(pointer.y, box.top, box.bottom) }
      : { x: clamp(goal.x, box.left - 8, box.right + 8), y: goal.y };
    const pull = pointer ? 7 : 3.2;
    vel.x += (target.x - pos.x) * pull * dt;
    vel.y += (target.y - pos.y) * pull * dt;
    vel.x *= Math.pow(0.04, dt);
    vel.y *= Math.pow(0.04, dt);
    pos.x += vel.x * dt * 4;
    pos.y += vel.y * dt * 4;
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
    envelope.classList.remove('nudge-l', 'nudge-r');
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
async function unfold(paper: HTMLElement, note: HTMLElement, body: HTMLElement, folded: HTMLElement): Promise<void> {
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
    { duration: 900, easing: ease, fill: 'forwards' },
  ).finished;
  paper.classList.add('shown');
  folded.style.visibility = 'hidden';
  await wait(260);

  const open = async (f: { el: HTMLElement; shade: HTMLElement }, start: string): Promise<void> => {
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
