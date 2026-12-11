/**
 * The microphone (NAV-104).
 *
 * It lives in a renderer because `getUserMedia` does, and in the *chat* renderer specifically
 * because the overlay is click-through and the settings window is not always open. The window
 * need not be visible: a hidden `BrowserWindow` still runs its scripts, so the talk key works
 * with the chat panel closed.
 *
 * Raw samples rather than `MediaRecorder`, which would give WebM/Opus and leave a decode
 * problem on the far side. `whisper-cli` reads 16 kHz mono WAV, `shared/wav.ts` writes exactly
 * that, and nothing in between needs a codec.
 */

import { downsample, encodeWav, WHISPER_RATE } from '../shared/wav.js';
import { measure, type Sound } from '../shared/voice-wave.js';

/** Shorter than this and it is a mis-press, not a sentence. Transcribing it wastes a second. */
export const MIN_TAKE_SECONDS = 0.35;

/** A runaway recording — the key pressed once and forgotten — is stopped rather than kept. */
export const MAX_TAKE_SECONDS = 60;

export interface Recorder {
  start(): Promise<void>;
  /** Returns the take as WAV bytes, or null when there was not enough of one. */
  stop(): Promise<Uint8Array | null>;
  /**
   * The take so far, without stopping it: a snapshot for a live partial transcript while she is
   * still speaking (NAV-104). Null when there is not enough of one yet.
   */
  peek(): Uint8Array | null;
  recording(): boolean;
  /** How the last slice sounded, for the voice pill's dots. Silence when not recording. */
  sound(): Sound;
  /**
   * Forgets all but the last `seconds` heard. The pill that opens ready for either listens before
   * anyone has said anything: this keeps the moment just before you started (so your first word
   * is not cut) without keeping the minute of silence before it.
   */
  keepLast(seconds: number): void;
}

/**
 * How long a finished take keeps the microphone open before it is actually released (NAV-182).
 * Releasing and reopening `getUserMedia` on every single press is what made a quick second press
 * of the talk key sometimes record nothing at all: macOS does not hand a stopped audio device
 * back instantly, so the next `start()` could race ahead of that and find no device yet — this
 * just keeps it warm long enough for a dictation that comes right back.
 */
const IDLE_RELEASE_MS = 8000;

/** How long the microphone has to open before the take is given up as failed. */
export const OPEN_TIMEOUT_MS = 5000;

/**
 * `microphone` says which input to open each time the device is opened: a `deviceId`, or null
 * for whatever macOS has chosen.
 */
export function createRecorder(
  onError?: (message: string) => void,
  microphone: () => Promise<string | null> = async () => null,
): Recorder {
  let context: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let chunks: Float32Array[] = [];
  let active = false;
  /** Set while `start()` is awaiting `getUserMedia`, so a `stop()` arriving mid-acquisition
   * waits for it instead of finding no context yet and reporting an empty take. */
  let starting: Promise<void> | null = null;
  let releaseTimer: ReturnType<typeof setTimeout> | null = null;
  let latest: Sound = { level: 0, pitch: null };

  const teardown = (): void => {
    if (releaseTimer !== null) clearTimeout(releaseTimer);
    releaseTimer = null;
    for (const track of stream?.getTracks() ?? []) track.stop();
    void context?.close().catch(() => {});
    context = null;
    stream = null;
    active = false;
  };

  /** Joins the chunks captured so far into one buffer, for `stop` and `peek` alike. */
  const join = (): Float32Array => {
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const joined = new Float32Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      joined.set(chunk, offset);
      offset += chunk.length;
    }
    return joined;
  };

  return {
    recording: () => active,
    keepLast(seconds) {
      if (context === null) return;
      const keep = seconds * context.sampleRate;
      let total = chunks.reduce((n, c) => n + c.length, 0);
      while (chunks.length > 1 && total - (chunks[0]?.length ?? 0) >= keep) total -= chunks.shift()?.length ?? 0;
    },
    sound: () => (active ? latest : { level: 0, pitch: null }),

    peek() {
      if (!active || context === null) return null;
      const rate = context.sampleRate;
      const joined = join();
      if (joined.length / rate < MIN_TAKE_SECONDS) return null;
      return encodeWav(downsample(joined, rate, WHISPER_RATE), WHISPER_RATE);
    },

    async start() {
      if (active) return;
      if (releaseTimer !== null) {
        // Still warm from the last take: reuse the open device rather than reopening it.
        clearTimeout(releaseTimer);
        releaseTimer = null;
      }
      if (starting !== null) await starting;
      chunks = [];
      if (context !== null) {
        active = true;
        return;
      }
      starting = (async () => {
        try {
          // Bounded: a microphone that never opens (a device another app holds, a permission
          // prompt left unanswered) held the take, and her, waiting with nothing sent.
          const deviceId = await microphone().catch(() => null);
          stream = await Promise.race([
            navigator.mediaDevices.getUserMedia({ audio: deviceId === null ? true : { deviceId: { exact: deviceId } } }),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('the microphone did not open')), OPEN_TIMEOUT_MS)),
          ]);
          context = new AudioContext();
          const source = context.createMediaStreamSource(stream);
          // Deprecated, and the replacement (AudioWorklet) needs a separate module file loaded
          // over a URL, which a file:// renderer cannot do without more machinery than this
          // deserves. Revisit when it actually stops working.
          const processor = context.createScriptProcessor(2048, 1, 1);

          processor.onaudioprocess = (event) => {
            if (!active) return;
            const slice = new Float32Array(event.inputBuffer.getChannelData(0));
            chunks.push(slice);
            latest = measure(slice, context?.sampleRate ?? WHISPER_RATE);
            if (chunks.length * 2048 > (context?.sampleRate ?? WHISPER_RATE) * MAX_TAKE_SECONDS) {
              active = false;
            }
          };

          source.connect(processor);
          // Through a silent gain node rather than straight to the speakers: a ScriptProcessor
          // does not run unless it is connected to the destination, and connecting it directly
          // would play the microphone back at the user.
          const mute = context.createGain();
          mute.gain.value = 0;
          processor.connect(mute);
          mute.connect(context.destination);

          active = true;
        } catch (err) {
          teardown();
          onError?.(
            err instanceof Error && err.name === 'NotAllowedError'
              ? 'Navi cannot hear you: microphone access was refused. Grant it in System Settings › Privacy & Security › Microphone.'
              : `Navi cannot hear you: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      })();
      await starting;
      starting = null;
    },

    async stop() {
      if (starting !== null) await starting;
      active = false;
      if (context === null) return null;
      const rate = context.sampleRate;

      const joined = join();
      chunks = [];
      // Kept open for a while rather than torn down on the spot: see `IDLE_RELEASE_MS`.
      releaseTimer = setTimeout(teardown, IDLE_RELEASE_MS);

      if (joined.length / rate < MIN_TAKE_SECONDS) return null;
      return encodeWav(downsample(joined, rate, WHISPER_RATE), WHISPER_RATE);
    },
  };
}
