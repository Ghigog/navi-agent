/**
 * The triforce on the chat pill: her three settings pages, worn as her three feelings.
 *
 * Power (top, red) is Actions, Wisdom (left, blue) is Interact, Courage (right, green) is Navi,
 * the same three dimensions her emotions are made of (emotions.md). Each piece is as bright as
 * that feeling is high, and glows when its page needs something from you. The pill itself is as
 * light as her love: black at the bottom of the meter, white at the top.
 *
 * Pure: the main process gathers the facts, the chat window draws what this returns.
 */

import { LOVE_MAX, LOVE_MIN, type EmotionState } from './emotion.js';

export type Piece = 'courage' | 'wisdom' | 'power';
export const PIECES: readonly Piece[] = ['power', 'wisdom', 'courage'];

/** Each piece's Settings page. */
export const PIECE_PAGE: Record<Piece, 'navi' | 'interact' | 'actions'> = {
  courage: 'navi',
  wisdom: 'interact',
  power: 'actions',
};

/** Each piece's colour: the triangle's own, and the tint of the panel it opens. */
export const PIECE_COLOR: Record<Piece, string> = {
  power: '#f0574c',
  wisdom: '#4b8ff5',
  courage: '#36c46b',
};

/** Which piece a page belongs to. */
export const PAGE_PIECE: Record<string, Piece> = { navi: 'courage', interact: 'wisdom', actions: 'power' };

/** The three feelings and her love, each 0..1, as the emotion event carries them to the chat. */
export interface TriforceLevels {
  courage: number;
  wisdom: number;
  power: number;
  love: number;
}

/** 0..1, to two places: finer than a glow can show, and steady while her feelings drift. */
const unit = (v: number, lo: number, hi: number): number => Math.round(Math.min(1, Math.max(0, (v - lo) / (hi - lo))) * 100) / 100;

export function triforceLevels(state: Pick<EmotionState, 'courage' | 'wisdom' | 'power' | 'loveScore'>): TriforceLevels {
  return {
    courage: unit(state.courage, -10, 10),
    wisdom: unit(state.wisdom, -10, 10),
    power: unit(state.power, -10, 10),
    love: unit(state.loveScore, LOVE_MIN, LOVE_MAX),
  };
}

/** How a piece is lit: never dull, so a low feeling still reads as a jewel, only a dimmer one. */
export function pieceLight(level: number): { opacity: number; saturation: number } {
  const t = Math.min(1, Math.max(0, level));
  return { opacity: Math.round((0.55 + 0.45 * t) * 100) / 100, saturation: Math.round((0.45 + 0.55 * t) * 100) / 100 };
}

/** The pill's glass for her love: its grey from black to white, and ink that reads on it. */
export function pillShade(love: number): { glass: string; halo: string; ink: string; faint: string } {
  const t = Math.min(1, Math.max(0, love));
  const v = Math.round(255 * t);
  const dark = t < 0.55;
  return {
    glass: `rgba(${v}, ${v}, ${v}, 0.8)`,
    // The haze it feathers out into, in its own grey.
    halo: `rgba(${v}, ${v}, ${v}, 0.45)`,
    ink: dark ? 'rgba(255, 255, 255, 0.94)' : 'rgba(0, 0, 0, 0.86)',
    faint: dark ? 'rgba(255, 255, 255, 0.5)' : 'rgba(0, 0, 0, 0.36)',
  };
}

/** Which pieces glow because their page needs something. */
export type Needs = Record<Piece, boolean>;

/**
 * A piece glows only because she pointed to it (show_settings): a skill of hers, not an alarm.
 * Nothing about the settings themselves lights one, however unset they are. main/index.ts keeps
 * what she asked for and clears it once the pill that showed it closes, or its page is opened.
 */
export function needsFrom(asked: readonly Piece[]): Needs {
  return { courage: asked.includes('courage'), wisdom: asked.includes('wisdom'), power: asked.includes('power') };
}

export const NO_NEEDS: Needs = { courage: false, wisdom: false, power: false };
