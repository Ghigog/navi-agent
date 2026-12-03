/**
 * The sounds of the gift: paper and a little light.
 *
 * Made on the fly from filtered noise, so there are no audio files to ship or license. Paper is
 * many tiny crackles of band-passed noise scattered over a moment, which is what a real rustle
 * is; a bump is a soft low thump under a few of them; she gets out with a faint shimmer.
 *
 * Quiet on purpose: this is a small thing in your hands, not a notification. A browser will not
 * start audio before a click, so anything asked for before then is skipped, not queued; the
 * Electron window allows it from the start.
 */

export interface Rustle {
  /** She hit the side. `force` 0..1. */
  bump(force: number): void;
  /** The seal lifts and the flap swings back. */
  flap(): void;
  /** Out she goes. */
  shimmer(): void;
  /** Paper sliding against paper: the letter coming out. */
  slide(): void;
  /** One fold opening. */
  unfold(): void;
}

const MASTER = 0.55;

export function createRustle(): Rustle {
  let ctx: AudioContext | null = null;
  let noise: AudioBuffer | null = null;
  let out: GainNode | null = null;

  const ready = (): AudioContext | null => {
    try {
      if (ctx === null) {
        ctx = new AudioContext();
        noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const data = noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        out = ctx.createGain();
        out.gain.value = MASTER;
        out.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') void ctx.resume();
      return ctx.state === 'running' ? ctx : null;
    } catch {
      return null;
    }
  };
  // The first click anywhere is what a browser needs; after it, everything plays.
  window.addEventListener('pointerdown', () => void ready(), { once: true, capture: true });

  /** One crackle: a few milliseconds of noise through a narrow band. */
  const grain = (c: AudioContext, at: number, dur: number, gain: number, freq: number, q = 1.2): void => {
    const src = c.createBufferSource();
    src.buffer = noise;
    const band = c.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = freq;
    band.Q.value = q;
    const env = c.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(gain, at + Math.min(0.004, dur / 4));
    env.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    src.connect(band).connect(env).connect(out!);
    src.start(at, Math.random() * 1.5, dur + 0.02);
  };

  /** Paper: crackles scattered over `dur`, densest where `shape` says. */
  const paper = (dur: number, loud: number, density = 90, shape: (x: number) => number = (x) => Math.sin(Math.PI * x)): void => {
    const c = ready();
    if (!c) return;
    const now = c.currentTime + 0.01;
    const n = Math.round(dur * density);
    for (let i = 0; i < n; i++) {
      const x = Math.random();
      const g = loud * shape(x) * (0.25 + Math.random() * 0.75);
      if (g < 0.004) continue;
      grain(c, now + x * dur, 0.008 + Math.random() * 0.03, g, 1800 + Math.random() * 5200, 0.8 + Math.random() * 2);
    }
  };

  const thump = (loud: number): void => {
    const c = ready();
    if (!c) return;
    const at = c.currentTime + 0.005;
    const src = c.createBufferSource();
    src.buffer = noise;
    const low = c.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 260;
    const env = c.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(loud, at + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, at + 0.09);
    src.connect(low).connect(env).connect(out!);
    src.start(at, Math.random(), 0.12);
  };

  return {
    bump(force) {
      const f = Math.max(0.15, Math.min(1, force));
      thump(0.5 * f);
      paper(0.12 + 0.08 * f, 0.05 * f, 120, (x) => Math.exp(-4 * x));
    },
    flap() {
      paper(0.55, 0.06, 110, (x) => Math.sin(Math.PI * Math.min(1, x * 1.3)));
    },
    shimmer() {
      const c = ready();
      if (!c) return;
      // A few soft high bells, rising: pentatonic, so any overlap is consonant.
      const notes = [1318.5, 1568, 1760, 2093, 2637];
      notes.forEach((hz, i) => {
        const at = c.currentTime + 0.02 + i * 0.075;
        const osc = c.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = hz;
        const env = c.createGain();
        env.gain.setValueAtTime(0, at);
        env.gain.linearRampToValueAtTime(0.035, at + 0.01);
        env.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
        osc.connect(env).connect(out!);
        osc.start(at);
        osc.stop(at + 1);
      });
    },
    slide() {
      const c = ready();
      if (!c) return;
      // A smooth hiss that rises as it comes free, with a little crackle on top.
      const at = c.currentTime + 0.01;
      const src = c.createBufferSource();
      src.buffer = noise;
      const band = c.createBiquadFilter();
      band.type = 'bandpass';
      band.Q.value = 0.9;
      band.frequency.setValueAtTime(1800, at);
      band.frequency.exponentialRampToValueAtTime(4200, at + 0.5);
      const env = c.createGain();
      env.gain.setValueAtTime(0, at);
      env.gain.linearRampToValueAtTime(0.05, at + 0.12);
      env.gain.exponentialRampToValueAtTime(0.0001, at + 0.6);
      src.connect(band).connect(env).connect(out!);
      src.start(at, Math.random(), 0.65);
      paper(0.5, 0.025, 60);
    },
    unfold() {
      // A crisp crackle that ends in the snap of the paper laying flat.
      paper(0.6, 0.07, 130, (x) => (x < 0.85 ? 0.5 + 0.5 * x : 1.4));
    },
  };
}
