/**
 * What Settings › Diagnostics shows of how she feels: the emotion, the Love Meter and the three
 * values, each as the number her state holds, so the owner can read them without opening
 * `emotion.json`. Display only: nothing here feeds back into her.
 */

import {
  DIMENSIONS,
  feelingWords,
  formatValue,
  LOVE_MAX,
  tintFor,
  type Dimension,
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

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const unit = (v: number, max: number): number => Math.max(0, Math.min(1, (v + max) / (2 * max)));

export function feelingsView(s: EmotionState): FeelingRow[] {
  const { r, g, b } = tintFor(s);
  return [
    { label: 'Feeling', value: cap(feelingWords(s)), detail: s.emotion },
    {
      label: 'Love Meter',
      value: `${formatValue(s.loveScore)} of ±${LOVE_MAX}`,
      detail: LEVEL_WORDS[s.relationshipLevel],
      fill: unit(s.loveScore, LOVE_MAX),
      color: '#ff9fc6',
    },
    ...DIMENSIONS.map((d): FeelingRow => ({
      label: DIMENSION_ROW[d].label,
      value: `${formatValue(s[d])} of ±10`,
      detail: s.levels[d] === 'high' ? 'High' : 'Low',
      fill: unit(s[d], 10),
      color: DIMENSION_ROW[d].color,
    })),
    { label: 'Colour', value: `rgb(${r}, ${g}, ${b})`, detail: 'red Power, green Courage, blue Wisdom', color: `rgb(${r}, ${g}, ${b})` },
  ];
}
