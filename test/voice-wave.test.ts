import { describe, expect, it } from 'vitest';
import { measure, pitchOf, pitchPlace, waveShape } from '../src/shared/voice-wave.js';

const tone = (hz: number, amp: number, rate = 48_000, n = 2048): Float32Array =>
  Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));

describe('voice wave', () => {
  it('silence is a resting column', () => {
    const s = measure(new Float32Array(2048), 48_000);
    expect(s).toEqual({ level: 0, pitch: null });
    expect(waveShape(s, 9).every((w) => w === 0)).toBe(true);
  });

  it('louder is bigger', () => {
    expect(measure(tone(200, 0.3), 48_000).level).toBeGreaterThan(measure(tone(200, 0.03), 48_000).level);
  });

  it('finds the pitch of a voice-like tone', () => {
    expect(pitchOf(tone(150, 0.2), 48_000)).toBeCloseTo(150, -1);
    expect(pitchOf(tone(300, 0.2), 48_000)).toBeCloseTo(300, -1);
  });

  it('a higher voice swells higher up the column', () => {
    const peak = (w: number[]): number => w.indexOf(Math.max(...w));
    const low = waveShape({ level: 0.8, pitch: 90 }, 13);
    const high = waveShape({ level: 0.8, pitch: 350 }, 13);
    // Index 0 is the top dot.
    expect(peak(high)).toBeLessThan(peak(low));
    expect(pitchPlace(80)).toBe(0);
    expect(pitchPlace(400)).toBe(1);
  });
});
