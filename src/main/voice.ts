/**
 * Speaking and listening (NAV-104).
 *
 * The binaries are the ones the Godot build used and `setup_models.sh` still fetches: `piper`
 * for speech, `whisper-cli` for transcription, both run locally. ADR 0001's offline-first rule
 * covers voice too — a companion who needs a cloud account to say hello is not the product.
 *
 * Everything platform-shaped is a `Runner`, so this file has no Electron import and no
 * `child_process` import: a whole spoken reply, including a synthesiser that fails halfway
 * through it, runs under test with no audio hardware anywhere.
 *
 * The rule that shapes the error handling: **audio failures degrade to text**. Piper missing,
 * a voice model not downloaded, no microphone — none of it may cost the user their turn. The
 * same rule sentiment classification follows, for the same reason.
 */

import { createSentenceStream, type SentenceStream } from '../shared/speech.js';

export interface RunResult {
  code: number;
  stderr: string;
  stdout: string;
}

/** Running a program to completion, and being able to stop it. */
export interface Runner {
  run(command: string, args: readonly string[], opts?: { signal?: AbortSignal }): Promise<RunResult>;
}

export interface SpeakerPaths {
  /** The `piper` wrapper in `bin/`. */
  piper: string;
  /** The `.onnx` voice model. */
  voice: string;
  /**
   * The model's `.onnx.json` config. Piper looks for this beside the model by default, which
   * breaks the moment the two come from different places — the model downloaded into her voice
   * folder, its config still only bundled in `bin/`. Passed explicitly so that split is fine.
   */
  config?: string;
  /** Which speaker in a many-speaker model; left out for a single-speaker one. */
  speaker?(): number;
  /** Where a synthesised clip is written before it is played. Given a unique name per clip. */
  scratch(name: string): string;
}

export interface SpeakerDeps {
  runner: Runner;
  paths: SpeakerPaths;
  /** Plays a finished wav file. macOS has `afplay`; the seam is here so other platforms fit. */
  play(file: string, opts?: { signal?: AbortSignal }): Promise<void>;
  /** Removes a clip once it has been played. Failure here is not interesting. */
  cleanup?(file: string): Promise<void>;
  /**
   * Told once per failure, with something a person could act on. Wired to diagnostics (NAV-157):
   * she says nothing on a failure, and Settings says why.
   */
  onError?(message: string): void;
  /**
   * Whether she is actively speaking right now (NAV-182). Wired to the chat window, so her words
   * can be paced onto the screen against her own voice instead of a fixed reading speed.
   */
  onSpeaking?(active: boolean): void;
  /**
   * The n-th sentence of this reply (from 0) is starting to play now, and lasts about `ms`. The
   * screen reveals that sentence over exactly that time, so her words never run ahead of her
   * voice however long synthesis took (NAV-182).
   */
  onSentence?(index: number, ms: number): void;
  /** How long a synthesised clip plays, read from the file. Null when it cannot tell. */
  clipMs?(file: string): Promise<number | null>;
  /** 1.0 is the voice's own pace. Piper takes the reciprocal, which is easy to get backwards. */
  speed?: number;
  /**
   * Speaks a sentence aloud some other way (macOS: the system's own `say`), for when piper cannot
   * run at all. Piper is tried once per speaker; after it fails, every sentence goes here, so a
   * missing piper costs her voice's character, not her voice.
   */
  fallback?(text: string, opts: { signal?: AbortSignal; speed: number }): Promise<void>;
}

export interface Speaker {
  /**
   * Feeds streamed reply text in. Complete sentences are queued for speech as they finish; the
   * tail is spoken by `finish()`.
   */
  push(delta: string): void;
  /** End of reply: speaks whatever is left and resolves when the queue has drained. */
  finish(): Promise<void>;
  /** Stops immediately and forgets the queue. A cancelled turn stops her mid-word, as it should. */
  stop(): void;
  speaking(): boolean;
  /**
   * Mid-reply: speaks what has arrived so far, the unfinished tail too, and resolves once she is
   * audibly saying it (the first of it starts to play), not when she has finished. The reply goes
   * on; `finish()` still ends it.
   */
  talking?(): Promise<void>;
}

/** Anything past this is a model that has run away, and she should not read it aloud for a minute. */
export const MAX_SPOKEN_CHARS = 600;

/**
 * A guess at how long a sentence takes to say, for when the clip cannot say so itself (the
 * system voice): about 170 words a minute at speed 1, a little under `say`'s own 180.
 */
export function estimateSpeechMs(text: string, speed = 1): number {
  const words = text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
  return Math.max(400, (words / (170 * (speed > 0 ? speed : 1))) * 60_000);
}

export function createSpeaker(deps: SpeakerDeps): Speaker {
  const stream: SentenceStream = createSentenceStream();
  const queue: string[] = [];

  let draining: Promise<void> | null = null;
  let controller: AbortController | null = null;
  let clip = 0;
  /** Sentences of this reply played so far, failed ones included, so indexes match the text's. */
  let said = 0;
  // One message per reply, not one per sentence: a missing piper binary fails on every sentence
  // and would otherwise fill the chat window with the same line twenty times.
  let reported = false;
  /** Piper failed to run: the fallback speaks from now on. */
  let piperBroken = false;
  /** Waiting for her to be heard: told when a clip starts, or when there is nothing to hear. */
  let waiters: Array<() => void> = [];
  const heard = (): void => {
    const now = waiters;
    waiters = [];
    for (const w of now) w();
  };

  const fail = (message: string): void => {
    if (reported) return;
    reported = true;
    deps.onError?.(message);
  };

  /** A sentence turned into something playable, without having played any of it yet. */
  type Prepared =
    | { kind: 'file'; file: string; text: string }
    | { kind: 'fallback'; text: string }
    /** Could not be made: nothing is heard, but it still counts as one of the reply's sentences. */
    | { kind: 'failed' };

  /**
   * The slow part: synthesis takes a second or more a sentence. Kept apart from playing it so the
   * *next* sentence can be made ready while this one is still being heard, instead of a silence
   * before every single one of them.
   */
  const prepare = async (text: string): Promise<Prepared | null> => {
    const signal = controller?.signal;
    if (piperBroken) return { kind: 'fallback', text };
    const file = deps.paths.scratch(`navi-speech-${Date.now()}-${clip++}.wav`);

    // Piper's length_scale is time per unit of speech, so it is the reciprocal of rate: a speed
    // of 2 is a length scale of 0.5. Getting this backwards produces a Navi who slows down when
    // you ask her to hurry.
    const lengthScale = deps.speed !== undefined && deps.speed > 0 ? 1 / deps.speed : 1;

    const result = await deps.runner.run(
      deps.paths.piper,
      [
        '--model', deps.paths.voice,
        ...(deps.paths.config ? ['--config', deps.paths.config] : []),
        ...(deps.paths.speaker ? ['--speaker', String(deps.paths.speaker())] : []),
        '--output_file', file,
        '--length_scale', String(lengthScale),
        text,
      ],
      signal ? { signal } : {},
    );

    if (signal?.aborted === true) return null;

    if (result.code !== 0) {
      if (deps.fallback) {
        piperBroken = true;
        return { kind: 'fallback', text };
      }
      fail(
        `Navi could not speak: piper exited ${result.code}. ` +
          (result.stderr.trim() === '' ? 'Check bin/piper and the voice model.' : result.stderr.trim()),
      );
      return { kind: 'failed' };
    }

    return { kind: 'file', file, text };
  };

  /** Plays what `prepare` made ready. */
  const perform = async (p: Prepared): Promise<void> => {
    const signal = controller?.signal;
    const speed = deps.speed !== undefined && deps.speed > 0 ? deps.speed : 1;
    const index = said++;
    if (p.kind === 'failed') return;
    if (p.kind === 'fallback') {
      deps.onSentence?.(index, estimateSpeechMs(p.text, speed));
      heard();
      await deps.fallback?.(p.text, signal ? { signal, speed } : { speed });
      return;
    }
    const ms = (await deps.clipMs?.(p.file).catch(() => null)) ?? estimateSpeechMs(p.text, speed);
    if (signal?.aborted === true) {
      await deps.cleanup?.(p.file).catch(() => {});
      return;
    }
    deps.onSentence?.(index, ms);
    heard();
    await deps.play(p.file, signal ? { signal } : {});
    await deps.cleanup?.(p.file).catch(() => {});
  };

  const aborted = (): boolean => controller?.signal.aborted === true;

  /**
   * One sentence ahead at all times (NAV-182): without this, each sentence was synthesised only
   * after the last one had *finished playing*, so a second-long wait fell between every one of
   * them — more silence than speech, for a sentence that takes a couple of seconds to say.
   */
  const drain = async (): Promise<void> => {
    const next = (): Promise<Prepared | null> | null => (queue.length > 0 ? prepare(queue.shift()!) : null);
    let current = next();
    while (current !== null) {
      let ready: Prepared | null = null;
      try {
        ready = await current;
      } catch (err) {
        if (!aborted()) {
          fail(`Navi could not speak: ${err instanceof Error ? err.message : String(err)}`);
          ready = { kind: 'failed' };
        }
      }
      // Started now, when there already is one, so it has this sentence's playback to finish in.
      let following = aborted() ? null : next();
      if (ready !== null && !aborted()) {
        try {
          await perform(ready);
        } catch (err) {
          // Never rethrown. The turn belongs to the text; speech is an ornament on it.
          if (!aborted()) fail(`Navi could not speak: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      // Nothing was ready to get a head start on — but more may have arrived while this one
      // played (she is still mid-reply, the model still writing). Checked again now rather than
      // left for whatever `push` happens to arrive next: with nothing pending, this loop would
      // otherwise exit and report her as having stopped speaking when she has not.
      if (following === null && !aborted()) following = next();
      current = following;
    }
    draining = null;
    heard();
    deps.onSpeaking?.(false);
  };

  const enqueue = (sentences: readonly string[]): void => {
    for (const sentence of sentences) {
      if (sentence.length > MAX_SPOKEN_CHARS) {
        queue.push(sentence.slice(0, MAX_SPOKEN_CHARS));
        continue;
      }
      queue.push(sentence);
    }
    if (queue.length > 0 && draining === null) {
      controller ??= new AbortController();
      deps.onSpeaking?.(true);
      draining = drain();
    }
  };

  return {
    push(delta) {
      enqueue(stream.push(delta));
    },

    async finish() {
      const tail = stream.flush();
      if (tail !== null) enqueue([tail]);
      // Nothing in this reply was speakable (all code, say): the screen was told she would speak
      // when the turn started, and must hear that she will not, or it waits for her forever.
      if (draining === null) deps.onSpeaking?.(false);
      await draining;
      if (draining === null) said = 0;
      reported = false;
    },

    stop() {
      heard();
      stream.clear();
      queue.length = 0;
      controller?.abort();
      controller = null;
      said = 0;
      reported = false;
      deps.onSpeaking?.(false);
    },

    speaking: () => draining !== null,

    talking() {
      const tail = stream.flush();
      if (tail !== null) enqueue([tail]);
      if (draining === null) return Promise.resolve();
      return new Promise<void>((resolve) => waiters.push(resolve));
    },
  };
}

// ---------------------------------------------------------------------------
// Listening
// ---------------------------------------------------------------------------

export interface TranscriberDeps {
  runner: Runner;
  /** The `whisper-cli` binary. */
  whisper: string;
  /** The `.bin` GGML model. */
  model: string;
}

/**
 * Whisper's own chatter, which arrives on stdout mixed in with the transcript.
 *
 * `-np` suppresses most of it and does not suppress all of it, so this is the same filter
 * `STTService._clean_whisper_output` applied, carried across rather than rediscovered.
 */
const WHISPER_NOISE = /^(read_audio_data:|system_info:|whisper_|main:|read_wav:|ggml_)/;

/**
 * Bracketed non-speech, which whisper emits for silence and background noise. Left in, it
 * becomes a turn where the user asks Navi about "[BLANK_AUDIO]".
 */
const NON_SPEECH = /[[(](?:blank_audio|silence|music|inaudible|sound|noise)[^\])]*[\])]/gi;

export function cleanTranscript(stdout: string): string {
  return stdout
    .split('\n')
    .filter((line) => !WHISPER_NOISE.test(line.trim()))
    .join(' ')
    .replace(NON_SPEECH, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface Transcriber {
  /** The words in a wav file, or empty when there were none. Never throws. */
  transcribe(wav: string, opts?: { signal?: AbortSignal }): Promise<{ text: string; error?: string }>;
}

export function createTranscriber(deps: TranscriberDeps): Transcriber {
  return {
    async transcribe(wav, opts) {
      try {
        const result = await deps.runner.run(
          deps.whisper,
          ['-m', deps.model, '-f', wav, '-np', '-nt'],
          opts?.signal ? { signal: opts.signal } : {},
        );

        if (result.code !== 0) {
          return {
            text: '',
            error:
              `Navi could not hear that: whisper-cli exited ${result.code}. ` +
              (result.stderr.trim() === ''
                ? 'Check bin/whisper-cli and that the model has been downloaded.'
                : result.stderr.trim()),
          };
        }

        return { text: cleanTranscript(result.stdout) };
      } catch (err) {
        return { text: '', error: `Navi could not hear that: ${err instanceof Error ? err.message : String(err)}` };
      }
    },
  };
}
