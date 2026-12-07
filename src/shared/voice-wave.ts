/**
 * The voice pill's column of dots: what the microphone hears, as a shape.
 *
 * Loudness swells the dots, and pitch decides where along the column the swell sits: a low voice
 * fills the bottom, a high one the top. Pure numbers, so it is tested without a microphone.
 */

/** What one slice of the microphone sounds like. */
export interface Sound {
  /** How loud, from 0 (silence) to 1 (shouting into it). */
  level: number;
  /** The voice's pitch in Hz, or null when there is no clear one (silence, a hiss). */
  pitch: number | null;
}

/** The range a speaking voice covers; pitch is placed along the column within it. */
export const PITCH_LOW = 80;
export const PITCH_HIGH = 400;

/** Quiet speech sits around 0.02 RMS, loud speech near 0.3: a log scale between keeps both visible. */
const QUIET_RMS = 0.004;
const LOUD_RMS = 0.3;

export function measure(samples: Float32Array, rate: number): Sound {
  if (samples.length === 0 || rate <= 0) return { level: 0, pitch: null };
  let sum = 0;
  for (const s of samples) sum += s * s;
  const rms = Math.sqrt(sum / samples.length);
  const level = rms <= QUIET_RMS ? 0 : Math.min(1, Math.log(rms / QUIET_RMS) / Math.log(LOUD_RMS / QUIET_RMS));
  return { level, pitch: level > 0.08 ? pitchOf(samples, rate) : null };
}

/**
 * Autocorrelation over the speaking range: the lag at which the signal best matches itself is
 * one period. Every second sample is enough for a pill of dots, and halves the work.
 */
export function pitchOf(samples: Float32Array, rate: number): number | null {
  const step = 2;
  const minLag = Math.floor(rate / PITCH_HIGH);
  const maxLag = Math.min(Math.ceil(rate / PITCH_LOW), Math.floor(samples.length / 2));
  if (maxLag <= minLag) return null;
  let energy = 0;
  for (let i = 0; i < samples.length - maxLag; i += step) energy += samples[i]! * samples[i]!;
  if (energy === 0) return null;
  let best = 0;
  let bestLag = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let c = 0;
    for (let i = 0; i < samples.length - maxLag; i += step) c += samples[i]! * samples[i + lag]!;
    if (c > best) {
      best = c;
      bestLag = lag;
    }
  }
  // Too weak a match is noise, not a voice.
  return bestLag > 0 && best / energy > 0.3 ? rate / bestLag : null;
}

/** Where a pitch sits along the column: 0 is the bottom dot, 1 the top. Log, as the ear hears it. */
export function pitchPlace(pitch: number): number {
  const p = Math.min(PITCH_HIGH, Math.max(PITCH_LOW, pitch));
  return Math.log(p / PITCH_LOW) / Math.log(PITCH_HIGH / PITCH_LOW);
}

/**
 * How swollen each dot is, from 0 (a resting dot) to 1, top dot first. The swell is centred on
 * the pitch's place and as tall and as strong as the voice is loud; with no pitch it sits in the
 * middle.
 */
export function waveShape(sound: Sound, dots: number): number[] {
  const centre = 1 - (sound.pitch === null ? 0.5 : pitchPlace(sound.pitch));
  const spread = 0.16 + 0.22 * sound.level;
  return Array.from({ length: dots }, (_, i) => {
    const at = dots === 1 ? 0.5 : i / (dots - 1);
    const d = (at - centre) / spread;
    return Math.min(1, sound.level * Math.exp(-d * d));
  });
}
