/**
 * Babble: her own wordless voice, made on the spot (Nico, 10 Dec 2026).
 *
 * Two uses, one synth. When "Babble" is her chosen voice, each syllable of what she says becomes
 * a short pitched chirp, so a reply is heard as a run of little sounds in the rhythm of the words.
 * And whatever voice is chosen, the sounds she makes when she is touched (a squeak, a yelp, a
 * coo) come from here too: those are not words, so no word voice could make them.
 *
 * Nothing is recorded or copied from anywhere. A chirp is a handful of harmonics shaped by two
 * vowel resonances (the vowel of the syllable it stands for), with a quick rise and a softer
 * fall, and a breath of noise for consonants and sighs. Her feelings move it: bolder and fonder,
 * she is higher; with more energy, quicker; happier, brighter.
 *
 * Pure arithmetic over samples, no Web Audio: it runs in the main process (and is written to a
 * wav the same way a Piper sentence is), in a test, and later on the phone. Seeded, so the same
 * text sounds the same twice: a word is "said" the same way each time.
 */

import type { TriforceLevels } from './triforce.js';

/** Samples per second. Plenty for a voice whose top resonance sits under 5 kHz. */
export const BABBLE_RATE = 22050;

/** How her feelings colour the sound. */
export interface VoiceMood {
  /** Her middle pitch, in Hz. */
  pitch: number;
  /** Syllables a second. */
  pace: number;
  /** 0..1: how many upper harmonics are heard. */
  bright: number;
}

const clamp01 = (n: number): number => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5);

/**
 * Her mood from the triforce (each 0..1). Courage and love lift her pitch, power quickens her,
 * love and wisdom brighten her. Sad and wary she is lower, slower and duller; first guesses.
 */
export function voiceMood(levels?: Partial<TriforceLevels> | null): VoiceMood {
  const c = clamp01(levels?.courage ?? 0.5);
  const w = clamp01(levels?.wisdom ?? 0.5);
  const p = clamp01(levels?.power ?? 0.5);
  const l = clamp01(levels?.love ?? 0.5);
  return {
    pitch: 560 * 2 ** ((c - 0.5) * 0.7 + (l - 0.5) * 0.35),
    pace: 7.5 + (p - 0.5) * 5 + (c - 0.5) * 2,
    bright: Math.min(1, Math.max(0, 0.25 + 0.45 * l + 0.2 * w + 0.1 * c)),
  };
}

/** The vowel a chirp is shaped like: two resonances, raised for a small creature. */
type Vowel = 'a' | 'e' | 'i' | 'o' | 'u';
const FORMANTS: Record<Vowel, [number, number]> = {
  a: [1000, 1500],
  e: [650, 2400],
  i: [400, 2900],
  o: [650, 1100],
  u: [450, 950],
};

/** A small deterministic random source (mulberry32), so a word always sounds the same. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** One sound to make: a pitch contour over a vowel, with how much breath and how loud. */
interface Chirp {
  ms: number;
  /** Pitch at the start and end, as multiples of her middle pitch. */
  from: number;
  to: number;
  vowel: Vowel;
  /** 0..1 */
  gain: number;
  /** 0..1: breath mixed in, all the way to a whisper at 1. */
  breath: number;
  /** A burst of noise this long before the voiced part: a consonant. */
  onsetMs?: number;
  /** Depth of a wobble in pitch, as a fraction, and its rate in Hz. */
  wobble?: number;
  wobbleHz?: number;
  /** Fraction of the chirp the rise takes; the rest falls away. */
  attack?: number;
}

/** Renders chirps one after another, with the silences between them, into one stream. */
function render(parts: ReadonlyArray<Chirp | { gapMs: number }>, mood: VoiceMood, seed: number): Float32Array {
  const rate = BABBLE_RATE;
  const total = parts.reduce(
    (n, p) => n + ('gapMs' in p ? Math.round((p.gapMs * rate) / 1000) : Math.round(((p.onsetMs ?? 0) * rate) / 1000) + Math.round((p.ms * rate) / 1000)),
    0,
  );
  const out = new Float32Array(Math.max(1, total));
  const random = seeded(seed);
  let at = 0;
  // Low-passed noise for breath, carried across chirps so it never clicks.
  let lp = 0;
  for (const part of parts) {
    if ('gapMs' in part) {
      at += Math.round((part.gapMs * rate) / 1000);
      continue;
    }
    const onset = Math.round(((part.onsetMs ?? 0) * rate) / 1000);
    for (let i = 0; i < onset && at + i < out.length; i++) {
      const env = Math.sin((Math.PI * i) / Math.max(1, onset));
      const n = random() * 2 - 1;
      out[at + i] = n * 0.12 * part.gain * env;
    }
    at += onset;
    const n = Math.round((part.ms * rate) / 1000);
    const [f1, f2] = FORMANTS[part.vowel];
    const attack = Math.max(0.02, Math.min(0.9, part.attack ?? 0.15));
    const harmonics = 2 + Math.round(6 * mood.bright);
    let phase = 0;
    for (let i = 0; i < n && at + i < out.length; i++) {
      const t = i / Math.max(1, n - 1);
      let f0 = mood.pitch * (part.from + (part.to - part.from) * t);
      if (part.wobble) f0 *= 1 + part.wobble * Math.sin(2 * Math.PI * (part.wobbleHz ?? 6) * (i / rate));
      phase += (2 * Math.PI * f0) / rate;
      let voiced = 0;
      let norm = 0;
      for (let k = 1; k <= harmonics; k++) {
        const fk = f0 * k;
        if (fk > rate / 2.2) break;
        // How strongly this harmonic is heard: near either resonance of the vowel, and less the higher it is.
        const w = (Math.exp(-(((fk - f1) / 350) ** 2)) + 0.7 * Math.exp(-(((fk - f2) / 500) ** 2)) + 0.15) / k ** (1.2 - 0.6 * mood.bright);
        voiced += w * Math.sin(phase * k);
        norm += w;
      }
      voiced = norm > 0 ? voiced / norm : 0;
      lp += 0.35 * (random() * 2 - 1 - lp);
      const sample = (1 - part.breath) * voiced + part.breath * lp * 1.6;
      const env = t < attack ? Math.sin((Math.PI / 2) * (t / attack)) : Math.cos((Math.PI / 2) * ((t - attack) / (1 - attack))) ** 1.5;
      out[at + i] = Math.max(-1, Math.min(1, sample * part.gain * env * 0.9));
    }
    at += n;
  }
  return out;
}

const VOWEL_OF: Record<string, Vowel> = { a: 'a', e: 'e', i: 'i', o: 'o', u: 'u', y: 'i' };

/** The syllables of one word, roughly: each run of vowels is one, with the consonants before it. */
export function syllables(word: string): Array<{ vowel: Vowel; onset: string }> {
  const out: Array<{ vowel: Vowel; onset: string }> = [];
  const lower = word.toLowerCase();
  const re = /([^aeiouy]*)([aeiouy]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(lower)) !== null) out.push({ onset: m[1] ?? '', vowel: VOWEL_OF[m[2]![0]!] ?? 'a' });
  // A silent final "e" is not a syllable of its own ("make", "the" stays one).
  if (out.length > 1 && /[^aeiouy]e$/.test(lower) && out[out.length - 1]!.vowel === 'e' && out[out.length - 1]!.onset.length > 0) out.pop();
  // A word with no vowels ("hmm", "123") still gets one chirp.
  if (out.length === 0 && /[a-z0-9]/i.test(word)) out.push({ onset: '', vowel: /\d/.test(word) ? 'e' : 'u' });
  return out;
}

/** Longest babble for one sentence; past this a model has run away and nobody wants to hear it. */
export const MAX_BABBLE_SYLLABLES = 80;
/** Loudest sample of a babbled sentence. */
const SPEECH_PEAK = 0.7;

/**
 * A sentence of hers as babble. Each syllable is a chirp on its vowel, at a pitch that wanders
 * around hers; a word gets a little gap, a comma more, a full stop more again. A question rises
 * at the end, and an exclamation is louder and higher.
 */
export function babble(text: string, mood: VoiceMood = voiceMood(), speed = 1): Float32Array {
  const pace = mood.pace * (Number.isFinite(speed) && speed > 0 ? speed : 1);
  const beat = 1000 / pace;
  const random = seeded(hash(text));
  const trimmed = text.trim();
  const asking = /\?["')\]]*$/.test(trimmed);
  const exclaiming = /!["')\]]*$/.test(trimmed);
  const parts: Array<Chirp | { gapMs: number }> = [];
  const tokens = trimmed.match(/[\p{L}\p{N}']+|[.,;:!?…—-]/gu) ?? [];
  let count = 0;
  let lastWord = -1;
  tokens.forEach((t, i) => {
    if (/[\p{L}\p{N}]/u.test(t)) lastWord = i;
  });
  for (const [i, token] of tokens.entries()) {
    if (count >= MAX_BABBLE_SYLLABLES) break;
    if (!/[\p{L}\p{N}]/u.test(token)) {
      parts.push({ gapMs: /[,;:—-]/.test(token) ? beat * 1.2 : beat * 2 });
      continue;
    }
    // Every word starts somewhere near her pitch and drifts; the same word, the same way.
    const word = seeded(hash(token.toLowerCase()));
    let level = 0.85 + word() * 0.4;
    const syl = syllables(token);
    for (const [j, s] of syl.entries()) {
      if (count++ >= MAX_BABBLE_SYLLABLES) break;
      const last = i === lastWord && j === syl.length - 1;
      const step = (word() - 0.5) * 0.25;
      let from = level;
      let to = level + step;
      if (last && asking) to = from * 1.35;
      else if (last) to = from * 0.85;
      if (exclaiming) {
        from *= 1.12;
        to *= 1.12;
      }
      const plosive = /[ptkbdgcq]/.test(s.onset);
      const hiss = /[sfzhx]|sh|ch|th/.test(s.onset);
      parts.push({
        ms: beat * (0.6 + 0.25 * random()) * (last ? 1.4 : 1),
        from,
        to,
        vowel: s.vowel,
        gain: (exclaiming ? 0.85 : 0.65) * (0.85 + 0.15 * random()),
        breath: 0.04,
        ...(hiss ? { onsetMs: beat * 0.18 } : plosive ? { onsetMs: beat * 0.05 } : {}),
        attack: 0.12,
      });
      parts.push({ gapMs: beat * 0.12 });
      level = to;
    }
    parts.push({ gapMs: beat * 0.35 });
  }
  if (count === 0) return new Float32Array(0);
  parts.push({ gapMs: 60 });
  const out = render(parts, mood, hash(text));
  // About as loud as a spoken sentence: chirps on dull vowels otherwise come out faint.
  let peak = 0;
  for (const s of out) peak = Math.max(peak, Math.abs(s));
  if (peak > 0) for (let i = 0; i < out.length; i++) out[i] = out[i]! * (SPEECH_PEAK / peak);
  return out;
}

/** The sounds she can make that are not words. */
// No gasp: its breathy burst came out as a bark, and Nico could not stand it (15 Dec 2026).
export const SOUNDS = ['squeak', 'hum', 'yelp', 'coo', 'giggle', 'whimper', 'sigh'] as const;
export type Sound = (typeof SOUNDS)[number];

export interface Noise {
  sound: Sound;
  loud: boolean;
  long: boolean;
}

/** One of her sounds, soft or loud, short or long, in her mood's voice. */
export function noise(n: Noise, mood: VoiceMood = voiceMood()): Float32Array {
  const g = n.loud ? 0.95 : 0.4;
  const len = (short: number, long: number): number => (n.long ? long : short);
  // A loud sound is a brighter one: more of her comes through.
  const m: VoiceMood = n.loud ? { ...mood, bright: Math.min(1, mood.bright + 0.25) } : mood;
  const seed = hash(`${n.sound}${n.loud}${n.long}`);
  switch (n.sound) {
    case 'squeak':
      // Half as fast again as it was (110/260 ms; Nico, 15 Dec 2026): the same rise, over sooner.
      return render([{ ms: len(73, 173), from: 1.6, to: 2.3, vowel: 'i', gain: g, breath: 0.02, attack: 0.25 }], m, seed);
    case 'hum':
      return render([{ ms: len(420, 1000), from: 0.8, to: 0.75, vowel: 'u', gain: g * 0.8, breath: 0.03, wobble: 0.015, wobbleHz: 5, attack: 0.2 }], m, seed);
    case 'yelp':
      return render([{ ms: len(170, 380), from: 2.1, to: 1.0, vowel: 'a', gain: g, breath: 0.05, onsetMs: 8, attack: 0.06 }], m, seed);
    case 'coo':
      return render(
        [
          { ms: len(220, 380), from: 1.0, to: 0.9, vowel: 'o', gain: g * 0.85, breath: 0.08, attack: 0.3 },
          ...(n.long ? [{ ms: 360, from: 0.9, to: 1.15, vowel: 'u' as const, gain: g * 0.8, breath: 0.08, attack: 0.4 }] : []),
        ],
        m,
        seed,
      );
    case 'giggle': {
      const parts: Array<Chirp | { gapMs: number }> = [];
      const count = n.long ? 7 : 3;
      for (let i = 0; i < count; i++) {
        const top = 1.7 - i * 0.07;
        parts.push({ ms: 70, from: top, to: top * 0.92, vowel: i % 2 === 0 ? 'i' : 'e', gain: g * (1 - i * 0.05), breath: 0.25, onsetMs: 12, attack: 0.15 });
        parts.push({ gapMs: 45 });
      }
      return render(parts, m, seed);
    }
    case 'whimper':
      return render([{ ms: len(380, 900), from: 1.5, to: 1.05, vowel: 'i', gain: g * 0.7, breath: 0.15, wobble: 0.04, wobbleHz: 7, attack: 0.2 }], m, seed);
    case 'sigh':
      return render([{ ms: len(450, 1000), from: 1.05, to: 0.7, vowel: 'a', gain: g * 0.7, breath: 0.6, attack: 0.25 }], m, seed);
  }
}
