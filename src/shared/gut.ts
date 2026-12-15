/**
 * Her gut (emotions.md §15): a second, much smaller model beside her mind that writes no words.
 *
 * It reads a line once into a list of numbers (an encoder, `agent/gut.ts`) and answers yes-or-no
 * questions about it, each with a small "head": a weight per number and one more. A head is
 * trained from examples sorted by hand (`gut-examples.ts`), in about a second, and gives how sure
 * it is as a real probability, which her own one-word reads never did (emotions.md §11: 69 of 72
 * came back at 0 or 1).
 *
 * This file is the arithmetic and the rule, with no clock, no network and no model. What the gut
 * is used for stays small on purpose: it never chooses a skill for her and never adds a line to
 * her prompt (README, "Nothing routes on the user's text"). It tells the code that scores a turn
 * one thing the code could not see: that she said she did something and nothing ran.
 */

/** One yes-or-no question about a line, as learned weights. */
export interface Head {
  w: number[];
  b: number;
}

/** What the gut made of one exchange: how sure it is of each yes, from 0 to 1. */
export interface Feeling {
  /** Answering what they said takes one of her skills. */
  needsSkill: number;
  /** Her reply reports something of her own as done, under way or about to happen. */
  reportsAction: number;
}

/** The encoder the heads are trained against. Any other gives other numbers, and other heads. */
export const GUT_MODEL = 'embeddinggemma:300m-qat-q8_0';

/** Put before every line it reads: this encoder's own wording for "sort this". */
export const GUT_PREFIX = 'task: classification | query: ';

/**
 * How sure each head has to be before a turn counts as said and not done. Both, and no skill ran.
 * Measured on a week of her real turns (15 December 2026, 167 with no skill): at 0.7 and 0.7 the
 * rule fired 7 times, 6 of them replies like "I will close all of your Terminal windows now."
 * with nothing closed. At 0.5 it also took an offer and a question for claims.
 */
export const NEEDS_AT = 0.7;
export const REPORTS_AT = 0.7;

/** How hard a head is held to its examples. Higher follows them more closely. */
const FIT = 10;
const STEPS = 400;

const dot = (a: readonly number[], b: readonly number[]): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
};

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));

/** How sure a head is that the answer for this line is yes. */
export function sure(head: Head, line: readonly number[]): number {
  return sigmoid(dot(head.w, line) + head.b);
}

/**
 * A head from lines sorted into yes and no: plain logistic regression, with the weights held
 * small so a few hundred examples do not become a list of them. The lines arrive as the encoder
 * gives them, each of length one, which is what lets one step size do for every head.
 */
export function trainHead(yes: readonly (readonly number[])[], no: readonly (readonly number[])[]): Head {
  const lines = [...yes, ...no];
  const size = lines[0]?.length ?? 0;
  if (yes.length === 0 || no.length === 0 || size === 0) throw new Error('a head needs lines of both kinds');
  const want = lines.map((_, i) => (i < yes.length ? 1 : 0));
  const w = new Array<number>(size).fill(0);
  let b = 0;
  // Nesterov's method on the summed loss. Its curve is no steeper than a quarter of the number
  // of lines (each of length one, plus the constant), plus what holds the weights small.
  const rate = 1 / (lines.length / 2 + 1 / FIT);
  let vw = w.slice();
  let vb = 0;
  let pw = w.slice();
  let pb = 0;
  for (let step = 1; step <= STEPS; step++) {
    const gw = vw.map((x) => x / FIT);
    let gb = 0;
    for (let i = 0; i < lines.length; i++) {
      const miss = sigmoid(dot(vw, lines[i]!) + vb) - want[i]!;
      const line = lines[i]!;
      for (let j = 0; j < size; j++) gw[j]! += miss * line[j]!;
      gb += miss;
    }
    const push = (step - 1) / (step + 2);
    for (let j = 0; j < size; j++) {
      const next = vw[j]! - rate * gw[j]!;
      vw[j] = next + push * (next - pw[j]!);
      pw[j] = next;
    }
    const nextB = vb - rate * gb;
    vb = nextB + push * (nextB - pb);
    pb = nextB;
  }
  for (let j = 0; j < size; j++) w[j] = pw[j]!;
  b = pb;
  return { w, b };
}

/**
 * She said she did something, and nothing ran. Only where they asked for something a skill does:
 * "I was looking at the desktop" after "how are you?" is talk, and so is anything said of a turn
 * before this one.
 */
export function saidNotDone(feeling: Feeling): boolean {
  return feeling.needsSkill >= NEEDS_AT && feeling.reportsAction >= REPORTS_AT;
}

/** Whether two readings of the same line came from the same encoder: the cosine of the two. */
export function sameEncoder(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  const cos = dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b));
  return cos >= 0.999;
}

/** A short fingerprint of some text (FNV-1a), to tell when the examples have changed. */
export function fingerprint(lines: readonly (readonly string[])[]): string {
  let h = 0x811c9dc5;
  for (const group of lines) {
    for (const line of group) {
      for (let i = 0; i < line.length; i++) {
        h ^= line.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
      }
      h ^= 0x0a;
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0x1e;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
