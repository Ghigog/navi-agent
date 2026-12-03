import { describe, expect, it } from 'vitest';
import { needsFrom, NO_NEEDS, pieceLight, PIECE_PAGE, pillShade, triforceLevels } from '../src/shared/triforce.js';

describe('the triforce on the pill', () => {
  it('maps each piece to its page: power actions, wisdom interact, courage navi', () => {
    expect(PIECE_PAGE).toEqual({ power: 'actions', wisdom: 'interact', courage: 'navi' });
  });

  it('reads her three feelings and her love as 0..1', () => {
    expect(triforceLevels({ courage: -10, wisdom: 0, power: 10, loveScore: 1000 })).toEqual({ courage: 0, wisdom: 0.5, power: 1, love: 1 });
    expect(triforceLevels({ courage: 99, wisdom: -99, power: 0, loveScore: -1000 })).toEqual({ courage: 1, wisdom: 0, power: 0.5, love: 0 });
  });

  it('never lets a low feeling go fully dark', () => {
    expect(pieceLight(0).opacity).toBeGreaterThan(0.5);
    expect(pieceLight(1)).toEqual({ opacity: 1, saturation: 1 });
  });

  it('shades the pill from black to white with her love, ink to match', () => {
    expect(pillShade(0).glass).toBe('rgba(0, 0, 0, 0.8)');
    expect(pillShade(1).glass).toBe('rgba(255, 255, 255, 0.8)');
    expect(pillShade(0).ink).toMatch(/255/);
    expect(pillShade(1).ink).toMatch(/rgba\(0, 0, 0/);
  });

  it('glows courage until her mind is connected, and again for her voice', () => {
    const calm = { mindReady: true, voiceOn: false, voiceMissing: true, microphone: 'not-determined', seeScreen: false, screen: 'denied', halted: false, calendarLost: false };
    expect(needsFrom(calm)).toEqual({ courage: false, wisdom: false, power: false });
    expect(needsFrom({ ...calm, mindReady: false }).courage).toBe(true);
    const voice = needsFrom({ ...calm, voiceOn: true });
    expect(voice.courage).toBe(true);
    expect(voice.wisdom).toBe(true);
    expect(needsFrom({ ...calm, voiceOn: true, voiceMissing: false, microphone: 'granted' })).toEqual({ courage: false, wisdom: false, power: false });
    // She asks for the screen in conversation: only a refusal glows.
    expect(needsFrom({ ...calm, seeScreen: true, screen: 'not-determined' }).wisdom).toBe(false);
    expect(needsFrom({ ...calm, seeScreen: true }).wisdom).toBe(true);
    expect(needsFrom({ ...calm, halted: true }).power).toBe(true);
  });
});

describe('pieces she points to', () => {
  const calm = { mindReady: true, voiceOn: false, voiceMissing: false, microphone: 'granted', seeScreen: false, screen: 'granted', halted: false, calendarLost: false };
  it('asking them to add a connection lights power, and only power', () => {
    expect(needsFrom({ ...calm, asked: ['power'] })).toEqual({ power: true, wisdom: false, courage: false });
  });
  it('nothing asked, nothing lit', () => {
    expect(needsFrom(calm)).toEqual(NO_NEEDS);
  });
});
