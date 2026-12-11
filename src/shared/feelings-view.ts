/**
 * What Settings › Diagnostics shows of how she feels: the emotion, the Love Meter and the three
 * values, each as the number her state holds, so the owner can read them without opening
 * `emotion.json`. Display only: nothing here feeds back into her.
 */

import {
  DIMENSIONS,
  emotionPatterns,
  feelingWords,
  formatValue,
  LOVE_MAX,
  tintFor,
  type Dimension,
  type Emotion,
  type EmotionState,
  type RelationshipLevel,
} from './emotion.js';

export interface FeelingRow {
  label: string;
  value: string;
  /** Plain words under the number, when there are any. */
  detail?: string;
  /** 0..1, where the number sits on its own scale, for a bar. */
  fill?: number;
  /** CSS colour for the bar or swatch. */
  color?: string;
}

const LEVEL_WORDS: Record<RelationshipLevel, string> = {
  nemesis: 'Nemesis',
  enemy: 'Enemy',
  acquaintance: 'Acquaintance',
  friend: 'Friend',
  best_friend: 'Best friend',
};

/** The piece each value lights, as her tint mixes them (`emotionColor`). */
const DIMENSION_ROW: Record<Dimension, { label: string; color: string }> = {
  courage: { label: 'Courage', color: '#34c759' },
  wisdom: { label: 'Wisdom', color: '#0a84ff' },
  power: { label: 'Power', color: '#ff3b30' },
};

/**
 * Where a value sits on its range, in a word (Nico, 11 Dec 2026): min, low, mid, high and max start
 * at 0, 25, 50, 75 and 100%. Display only: when she herself counts a value High or Low is
 * `settle` in `shared/emotion.ts`, and it is not this.
 */
export function scaleLabel(share: number): 'min' | 'low' | 'mid' | 'high' | 'max' {
  if (share >= 1) return 'max';
  if (share >= 0.75) return 'high';
  if (share >= 0.5) return 'mid';
  if (share >= 0.25) return 'low';
  return 'min';
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const unit = (v: number, max: number): number => Math.max(0, Math.min(1, (v + max) / (2 * max)));

export function feelingsView(s: EmotionState): FeelingRow[] {
  return [
    { label: 'Feeling', value: cap(feelingWords(s)), detail: s.emotion },
    {
      label: 'Love Meter',
      value: `${formatValue(s.loveScore)} of ±${LOVE_MAX}`,
      detail: LEVEL_WORDS[s.relationshipLevel],
      fill: unit(s.loveScore, LOVE_MAX),
      color: '#ff9fc6',
    },
    ...DIMENSIONS.map((d): FeelingRow => {
      const share = unit(s[d], 10);
      return {
        label: DIMENSION_ROW[d].label,
        value: `${Math.round(share * 100)}%`,
        detail: cap(scaleLabel(share)),
        fill: share,
        color: DIMENSION_ROW[d].color,
      };
    }),
  ];
}

// --- The colour guide ------------------------------------------------------------------------

/**
 * Her colour wheel. Each value lights one channel of her glow (Power red, Courage green, Wisdom
 * blue), so each emotion, being a pattern of High and Low values, has a corner of the colour cube:
 * anger is red, fear magenta, happiness white. Looking down the cube's white-to-black axis puts six
 * of them round a hexagon; happiness and oblivion both land in the middle and differ only in how
 * lit she is, which is what `lightness` is for.
 *
 * Positions are on a unit hexagon, x right and y up, so a pure corner is at radius 1.
 */
export interface WheelMark {
  emotion: Emotion;
  /** The values that are High in it, which are the ones lit. */
  high: Dimension[];
  x: number;
  y: number;
  /** 0 or 1: all dark (oblivion) or all lit (happiness). Matters only at the middle. */
  lightness: number;
  color: string;
}

export interface WheelPoint {
  x: number;
  y: number;
  /** 0..1, how lit she is overall, the mean of the three channels. */
  lightness: number;
  /** Her colour without the Love Meter's dimming, which is what places her on the wheel. */
  color: string;
}

/** Each channel 0..1 from its value, as `emotionColor` lights it. */
const lit = (v: number): number => Math.max(0, Math.min(1, (v + 10) / 20));

/** The cube seen down its grey axis: red at 0°, yellow 60°, green 120°, cyan 180°, blue 240°, magenta 300°. */
function project(r: number, g: number, b: number): { x: number; y: number } {
  const round = (v: number): number => Math.round(v * 1000) / 1000;
  return { x: round(r - (g + b) / 2), y: round((Math.sqrt(3) / 2) * (g - b)) };
}

const rgb = (r: number, g: number, b: number): string =>
  `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;

/** The eight emotions, each at the colour its pattern of High values gives, from the emotion map itself. */
export function wheelMarks(): WheelMark[] {
  return emotionPatterns().map(({ emotion, low }) => {
    const on = (d: Dimension): number => (low.includes(d) ? 0 : 1);
    const [r, g, b] = [on('power'), on('courage'), on('wisdom')];
    return {
      emotion,
      high: DIMENSIONS.filter((d) => !low.includes(d)),
      ...project(r, g, b),
      lightness: (r + g + b) / 3,
      color: rgb(r, g, b),
    };
  });
}

/** Where her colour sits on the wheel now. */
export function wheelPoint(s: Pick<EmotionState, Dimension>): WheelPoint {
  const [r, g, b] = [lit(s.power), lit(s.courage), lit(s.wisdom)];
  return { ...project(r, g, b), lightness: Math.round(((r + g + b) / 3) * 1000) / 1000, color: rgb(r, g, b) };
}

export interface FeelingsGuide {
  rows: FeelingRow[];
  marks: WheelMark[];
  point: WheelPoint;
  /** What she feels, so the wheel can mark it, whichever corner her colour is nearest. */
  emotion: Emotion;
  /** Her glow as it is drawn, Love Meter dimming and all: `rgb(r, g, b)`. */
  glow: string;
}

export function feelingsGuide(s: EmotionState): FeelingsGuide {
  const { r, g, b } = tintFor(s);
  return { rows: feelingsView(s), marks: wheelMarks(), point: wheelPoint(s), emotion: s.emotion, glow: `rgb(${r}, ${g}, ${b})` };
}
