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

export interface NeedsFacts {
  /** Her mind answers: the model is here, or the key is set, or she lives somewhere else. */
  mindReady: boolean;
  voiceOn: boolean;
  /** Her voice and hearing files are not on this computer. */
  voiceMissing: boolean;
  microphone: string;
  seeScreen: boolean;
  /** Screen Recording. She asks for it herself in conversation, so only a refusal glows. */
  screen: string;
  /** The stop key was pressed and she has not been started again. */
  halted: boolean;
  /** The calendar was connected and has lost access. */
  calendarLost: boolean;
  /** Pieces she has pointed them to (show_settings), until they open that page. */
  asked?: readonly Piece[];
}

/**
 * Courage (Navi) when her mind is not connected, or voice is on without her voice. Wisdom
 * (Interact) when voice is on without the microphone, or the screen is on and macOS refused it. Power (Actions) when she
 * has been stopped, or a connection has lost access. And any piece she has pointed them to with
 * show_settings (asking them to add a connection lights power), until they open its page.
 */
export function needsFrom(f: NeedsFacts): Needs {
  const allowed = (state: string): boolean => state === 'granted';
  const asked = (piece: Piece): boolean => f.asked?.includes(piece) === true;
  return {
    courage: !f.mindReady || (f.voiceOn && f.voiceMissing) || asked('courage'),
    wisdom: (f.voiceOn && !allowed(f.microphone)) || (f.seeScreen && f.screen === 'denied') || asked('wisdom'),
    power: f.halted || f.calendarLost || asked('power'),
  };
}

export const NO_NEEDS: Needs = { courage: false, wisdom: false, power: false };
