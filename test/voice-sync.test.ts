/**
 * Her words on screen keep pace with her voice (NAV-182): the screen reveals each sentence only
 * when it starts playing, over that clip's real length.
 */

import { describe, expect, it } from 'vitest';
import { createSentenceStream, sentenceEnds } from '../src/shared/speech.js';
import { encodeWav, wavDurationMs, WAV_HEADER_BYTES } from '../src/shared/wav.js';
import { createSpeaker, estimateSpeechMs, type Runner } from '../src/main/voice.js';

describe('sentenceEnds', () => {
  it('splits the written reply exactly where the speaker does', () => {
    const text = 'Hello there. It is 3.5 degrees, e.g. cold! **Bring** a coat\nAnd a hat';
    const stream = createSentenceStream();
    const spoken = [...stream.push(text)];
    const tail = stream.flush();
    if (tail !== null) spoken.push(tail);
    const ends = sentenceEnds(text);
    expect(ends).toHaveLength(spoken.length);
    expect(text.slice(0, ends[0])).toBe('Hello there.');
    expect(ends[ends.length - 1]).toBe(text.length);
  });

});

describe('wavDurationMs', () => {
  it('reads the length of a clip from its header and size', () => {
    const wav = encodeWav(new Float32Array(16000 * 2), 16000);
    expect(wavDurationMs(wav.subarray(0, WAV_HEADER_BYTES), wav.length)).toBeCloseTo(2000);
  });

  it('is null for something that is not a wav', () => {
    expect(wavDurationMs(new Uint8Array(44), 1000)).toBeNull();
  });
});

describe('speaker sentence clock', () => {
  const ok: Runner = { run: async () => ({ code: 0, stdout: '', stderr: '' }) };

  it('says which sentence starts playing, and for how long, before it plays', async () => {
    const events: string[] = [];
    const speaker = createSpeaker({
      runner: ok,
      paths: { piper: 'p', voice: 'v', scratch: (n) => n },
      clipMs: async () => 1500,
      onSentence: (i, ms) => events.push(`say ${i} ${ms}`),
      play: async () => {
        events.push('play');
      },
    });
    speaker.push('One. Two. ');
    speaker.push('Three.');
    await speaker.finish();
    expect(events).toEqual(['say 0 1500', 'play', 'say 1 1500', 'play', 'say 2 1500', 'play']);
  });

  it('counts a sentence that failed, so the rest still line up with the text', async () => {
    const seen: number[] = [];
    let n = 0;
    const speaker = createSpeaker({
      runner: { run: async () => ({ code: n++ === 1 ? 1 : 0, stdout: '', stderr: '' }) },
      paths: { piper: 'p', voice: 'v', scratch: (x) => x },
      onSentence: (i) => seen.push(i),
      play: async () => {},
    });
    speaker.push('One. Two. Three.');
    await speaker.finish();
    expect(seen).toEqual([0, 2]);
  });

  it('starts counting again for the next reply', async () => {
    const seen: number[] = [];
    const speaker = createSpeaker({
      runner: ok,
      paths: { piper: 'p', voice: 'v', scratch: (x) => x },
      onSentence: (i) => seen.push(i),
      play: async () => {},
    });
    speaker.push('One. Two.');
    await speaker.finish();
    speaker.stop();
    speaker.push('Again.');
    await speaker.finish();
    expect(seen).toEqual([0, 1, 0]);
  });

  it('tells the screen she will not speak when nothing in the reply was speakable', async () => {
    const speaking: boolean[] = [];
    const speaker = createSpeaker({
      runner: ok,
      paths: { piper: 'p', voice: 'v', scratch: (x) => x },
      onSpeaking: (a) => speaking.push(a),
      play: async () => {},
    });
    speaker.push('🙂');
    await speaker.finish();
    expect(speaking).toEqual([false]);
  });

  it('estimates a sentence by its words and speed when its clip cannot say', () => {
    expect(estimateSpeechMs('one two three four five six seven eight nine ten', 1)).toBeCloseTo(3529, 0);
    expect(estimateSpeechMs('one two three four five six seven eight nine ten', 2)).toBeCloseTo(1765, 0);
  });
});
