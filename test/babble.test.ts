import { describe, expect, it } from 'vitest';
import { babble, BABBLE_RATE, MAX_BABBLE_SYLLABLES, noise, SOUNDS, syllables, voiceMood } from '../src/shared/babble.js';
import { BABBLE, VOICE_CHOICES, voiceFiles } from '../src/shared/voices.js';
import { coerce } from '../src/shared/settings.js';
import { createSpeaker } from '../src/main/voice.js';

const seconds = (s: Float32Array): number => s.length / BABBLE_RATE;
const peak = (s: Float32Array): number => s.reduce((a, b) => Math.max(a, Math.abs(b)), 0);

describe('her mood in her voice', () => {
  it('is higher and quicker happy and fond, lower and slower sad and wary', () => {
    const up = voiceMood({ courage: 1, wisdom: 0.8, power: 1, love: 1 });
    const down = voiceMood({ courage: 0, wisdom: 0.3, power: 0, love: 0 });
    expect(up.pitch).toBeGreaterThan(down.pitch);
    expect(up.pace).toBeGreaterThan(down.pace);
    expect(up.bright).toBeGreaterThan(down.bright);
  });
  it('is a middle voice when nothing is known', () => {
    expect(voiceMood(null)).toEqual(voiceMood({ courage: 0.5, wisdom: 0.5, power: 0.5, love: 0.5 }));
  });
});

describe('babble', () => {
  it('chirps once per syllable, roughly', () => {
    expect(syllables('fairy').length).toBe(2);
    expect(syllables('make').length).toBe(1);
    expect(syllables('hmm').length).toBe(1);
    expect(syllables('beautiful').length).toBe(3);
  });
  it('says the same sentence the same way twice', () => {
    expect(babble('Hello there, you.')).toEqual(babble('Hello there, you.'));
  });
  it('is longer for more words, slower when sad, and never clips', () => {
    const short = babble('Hi.');
    const long = babble('I was thinking about what you said earlier today.');
    expect(seconds(long)).toBeGreaterThan(seconds(short));
    const sad = babble('I was thinking about it.', voiceMood({ courage: 0, power: 0, love: 0, wisdom: 0.5 }));
    const glad = babble('I was thinking about it.', voiceMood({ courage: 1, power: 1, love: 1, wisdom: 0.5 }));
    expect(seconds(sad)).toBeGreaterThan(seconds(glad));
    expect(peak(long)).toBeLessThanOrEqual(1);
    expect(long.some(Number.isNaN)).toBe(false);
  });
  it('makes nothing of nothing speakable, and stops a runaway sentence', () => {
    expect(babble('...').length).toBe(0);
    const runaway = babble('la '.repeat(500));
    expect(seconds(runaway)).toBeLessThan((MAX_BABBLE_SYLLABLES / voiceMood().pace) * 2);
  });
  it('is quicker at a faster voice speed', () => {
    expect(seconds(babble('One two three four five.', voiceMood(), 2))).toBeLessThan(seconds(babble('One two three four five.')));
  });
});

describe('her sounds', () => {
  it('can each be made soft or loud, short or long', () => {
    for (const sound of SOUNDS) {
      const soft = noise({ sound, loud: false, long: false });
      const loud = noise({ sound, loud: true, long: true });
      expect(soft.length).toBeGreaterThan(0);
      expect(seconds(loud)).toBeGreaterThan(seconds(soft));
      expect(peak(loud)).toBeGreaterThan(peak(soft));
      expect(peak(loud)).toBeLessThanOrEqual(1);
      expect(loud.some(Number.isNaN)).toBe(false);
    }
  });
});

describe('Babble as a voice', () => {
  it('is the third choice, after British and American', () => {
    expect(VOICE_CHOICES.map((v) => v.label)).toEqual(['British', 'American', 'Babble']);
    expect(coerce({ voice: BABBLE }).voice).toBe(BABBLE);
  });
  it('needs nothing downloaded to speak: only her hearing', () => {
    expect(voiceFiles(BABBLE).every((f) => !f.file.startsWith('voices/'))).toBe(true);
  });
  it('makes each sentence in code instead of running piper', async () => {
    const rendered: string[] = [];
    const played: string[] = [];
    const ran: string[] = [];
    const speaker = createSpeaker({
      runner: { run: async (c) => (ran.push(c), { code: 0, stdout: '', stderr: '' }) },
      paths: { piper: '/bin/piper', voice: '/v.onnx', scratch: (n) => `/tmp/${n}` },
      play: async (f) => void played.push(f),
      render: async (text) => void rendered.push(text),
    });
    speaker.push('Hello there. How are you?');
    await speaker.finish();
    expect(rendered).toEqual(['Hello there.', 'How are you?']);
    expect(played).toHaveLength(2);
    expect(ran).toEqual([]);
  });
});
