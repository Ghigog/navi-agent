/**
 * Whether you have started talking, and whether you have stopped: for the pill that opens ready
 * for either (her one key). Fed what the microphone hears each frame (`voice-wave.ts`'s `Sound`).
 *
 * Talking is a voice: loud enough over the room *and* with a pitch, held for a moment. A key
 * clicking has no pitch and is over in a few milliseconds, so typing never reads as talking;
 * the first key typed decides it is typing anyway.
 *
 * Pure numbers over time, so it is tested without a microphone.
 */

import type { Sound } from './voice-wave.js';

/** Voiced sound has to add up to this long before it is talking. */
export const START_MS = 180;
/** After talking, this long without a voice is the end of what was said. */
export const END_MS = 1400;
/** The quietest voice that counts, on `measure`'s 0–1 level, whatever the room. */
const MIN_LEVEL = 0.22;
/** How far over the room's own level a voice has to be. */
const OVER_ROOM = 0.15;

export type SpeechState = 'waiting' | 'talking' | 'done';

export interface SpeechStart {
  /** The state after hearing `sound` at time `now` (ms). */
  hear(sound: Sound, now: number): SpeechState;
}

export function createSpeechStart(): SpeechStart {
  let state: SpeechState = 'waiting';
  /** The room's level, followed slowly while nobody is talking. */
  let room = 0;
  let voicedMs = 0;
  let lastVoice = 0;
  let last: number | null = null;

  return {
    hear(sound, now) {
      const dt = last === null ? 0 : Math.max(0, Math.min(200, now - last));
      last = now;
      if (state === 'done') return state;
      const voiced = sound.pitch !== null && sound.level >= Math.max(MIN_LEVEL, room + OVER_ROOM);
      if (state === 'waiting') {
        if (voiced) voicedMs += dt;
        else {
          // Unvoiced moments wear the count down rather than zeroing it: a voice has gaps.
          voicedMs = Math.max(0, voicedMs - dt / 2);
          room += (sound.level - room) * Math.min(1, dt / 1000);
        }
        if (voicedMs >= START_MS) {
          state = 'talking';
          lastVoice = now;
        }
        return state;
      }
      if (voiced) lastVoice = now;
      else if (now - lastVoice >= END_MS) state = 'done';
      return state;
    },
  };
}
