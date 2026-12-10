import { describe, expect, it } from 'vitest';
import { coerce, DEFAULTS } from '../src/shared/settings.js';
import { speakerNumber, voiceById, voiceFiles } from '../src/shared/voices.js';

describe('voices', () => {
  it('defaults to the British voice, and an unknown choice falls back to it', () => {
    expect(DEFAULTS.voice).toBe('british');
    expect(coerce({ voice: 'klingon' }).voice).toBe('british');
    expect(coerce({ voice: 'american' }).voice).toBe('american');
    // A settings file from before the choice existed carries voiceName, which is dropped.
    expect(coerce({ voiceName: 'en_US-hfc_female-medium' }).voice).toBe('british');
  });

  it('fetches hearing plus the chosen voice’s model and config', () => {
    expect(voiceFiles('british').map((f) => f.file)).toEqual([
      'ggml-base.en.bin',
      'voices/en_GB-vctk-medium.onnx',
      'voices/en_GB-vctk-medium.onnx.json',
    ]);
    expect(voiceFiles('american')[1]!.url).toBe(
      'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/libritts_r/medium/en_US-libritts_r-medium.onnx',
    );
  });

  it('finds the speaker’s number in the model config, or uses the remembered one', () => {
    const v = voiceById('british');
    expect(speakerNumber(v, JSON.stringify({ speaker_id_map: { p225: 0, p276: 42 } }))).toBe(42);
    expect(speakerNumber(v, JSON.stringify({ speaker_id_map: { p225: 0 } }))).toBe(11);
    expect(speakerNumber(v, 'not json')).toBe(11);
    expect(speakerNumber(v, null)).toBe(11);
  });
});
