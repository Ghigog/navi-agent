/**
 * The voices she can speak in, chosen by Nico by ear from Piper's samples (10 Dec 2026). Both are
 * many-speaker models, so a voice is a model file plus which speaker in it. The speaker is named
 * as the model's own config names it; its number is looked up from that config when she speaks,
 * with `speakerId` (the number the samples page showed) only as a fallback.
 */

export type VoiceId = 'british' | 'american' | 'babble';

/** Babble: her wordless chirps (`shared/babble.ts`), made on the spot. Nothing to download. */
export const BABBLE: VoiceId = 'babble';

export interface Voice {
  id: Exclude<VoiceId, 'babble'>;
  label: string;
  /** Stem of the `.onnx` file under `voices/`. */
  model: string;
  speaker: string;
  speakerId: number;
  /** Folder under piper-voices' `en/`. */
  path: string;
}

export const VOICES: readonly Voice[] = [
  { id: 'british', label: 'British', model: 'en_GB-vctk-medium', speaker: 'p276', speakerId: 11, path: 'en_GB/vctk/medium' },
  { id: 'american', label: 'American', model: 'en_US-libritts_r-medium', speaker: '1382', speakerId: 15, path: 'en_US/libritts_r/medium' },
];

export const DEFAULT_VOICE: VoiceId = 'british';

/** What the Voice row offers, in order: the Piper voices, then Babble. */
export const VOICE_CHOICES: ReadonlyArray<{ id: VoiceId; label: string }> = [
  ...VOICES.map((v) => ({ id: v.id, label: v.label })),
  { id: BABBLE, label: 'Babble' },
];

/** Whether her voice is Piper's at all: Babble needs no model and no piper. */
export function isBabble(id: string): boolean {
  return id === BABBLE;
}

export function voiceById(id: string): Voice {
  return VOICES.find((v) => v.id === id) ?? VOICES.find((v) => v.id === DEFAULT_VOICE)!;
}

const PIPER_VOICES = 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en';
const WHISPER = { file: 'ggml-base.en.bin', url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin' };

/** Her hearing, and the chosen voice's model and config (none for Babble). Paths are relative to the voice folder. */
export function voiceFiles(id: string): Array<{ file: string; url: string }> {
  if (isBabble(id)) return [WHISPER];
  const v = voiceById(id);
  return [
    WHISPER,
    { file: `voices/${v.model}.onnx`, url: `${PIPER_VOICES}/${v.path}/${v.model}.onnx` },
    { file: `voices/${v.model}.onnx.json`, url: `${PIPER_VOICES}/${v.path}/${v.model}.onnx.json` },
  ];
}

/** The speaker's number, from the model config's `speaker_id_map`; the remembered number if that fails. */
export function speakerNumber(voice: Voice, configJson: string | null): number {
  try {
    const map = (JSON.parse(configJson ?? '') as { speaker_id_map?: Record<string, unknown> }).speaker_id_map;
    const n = map?.[voice.speaker];
    if (typeof n === 'number' && Number.isInteger(n)) return n;
  } catch {
    // fall through
  }
  return voice.speakerId;
}
