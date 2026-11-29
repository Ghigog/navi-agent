/**
 * Photos and voice notes from the owner (EPIC-7-T5). A photo becomes image input; a voice note is
 * converted with ffmpeg and transcribed with the same whisper path the desktop uses. When she
 * cannot hear, the turn says so and she answers in her own voice rather than an error showing.
 * Plain Node, no Electron.
 */

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRunner } from '../main/runner.js';
import { createTranscriber, type Runner } from '../main/voice.js';
import type { SendFrame } from '../shared/protocol.js';
import type { BotApi, TelegramMessage } from './bot-api.js';

export const CANT_HEAR_TEXT = "(The owner sent a voice note, but you can't hear voice notes right now.)";

export interface WhisperPaths { whisper: string; model: string; ffmpeg: string }

export interface MediaOptions {
  api: BotApi;
  runner?: Runner;
  /** Where whisper, its model and ffmpeg are. Defaults to `bin/` and the env overrides. */
  paths?: () => WhisperPaths;
  exists?: (path: string) => boolean;
  log?: (line: string) => void;
}

export function defaultWhisperPaths(): WhisperPaths {
  const bin = resolve(process.cwd(), 'bin');
  return {
    whisper: process.env.NAVI_WHISPER_BIN || join(bin, 'whisper-cli'),
    model: process.env.NAVI_WHISPER_MODEL || join(bin, 'ggml-base.en.bin'),
    ffmpeg: 'ffmpeg',
  };
}

export interface Media {
  /** The `send` frame for a photo message. */
  photo(m: TelegramMessage): Promise<SendFrame>;
  /** The `send` frame for a voice note: the transcript, or a turn saying she couldn't hear. */
  voice(m: TelegramMessage): Promise<SendFrame>;
}

export function createMedia(opts: MediaOptions): Media {
  const { api, log = () => {}, exists = existsSync } = opts;
  const runner = opts.runner ?? createRunner();
  const paths = opts.paths ?? defaultWhisperPaths;

  async function download(fileId: string): Promise<Uint8Array> {
    const file = await api.getFile({ file_id: fileId });
    if (!file.file_path) throw new Error('Telegram gave no file path');
    return api.downloadFile(file.file_path);
  }

  /** ffmpeg is a bare command name by default, found on PATH; a path is checked on disk. */
  const present = (p: string): boolean => (p.includes('/') || p.includes('\\') ? exists(p) : true);

  async function transcribe(fileId: string): Promise<string> {
    const p = paths();
    if (!exists(p.whisper) || !exists(p.model) || !present(p.ffmpeg)) return '';
    const dir = mkdtempSync(join(tmpdir(), 'navi-voice-'));
    try {
      const input = join(dir, 'in.oga');
      const wav = join(dir, 'out.wav');
      writeFileSync(input, await download(fileId));
      const conv = await runner.run(p.ffmpeg, ['-y', '-i', input, '-ar', '16000', '-ac', '1', wav]);
      if (conv.code !== 0) {
        log(`telegram: ffmpeg exited ${conv.code}`);
        return '';
      }
      const result = await createTranscriber({ runner, whisper: p.whisper, model: p.model }).transcribe(wav);
      if (result.error) log(`telegram: ${result.error}`);
      return result.text;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  return {
    async photo(m) {
      const largest = (m.photo ?? []).reduce<NonNullable<TelegramMessage['photo']>[number] | null>(
        (best, s) => (best === null || s.width * s.height > best.width * best.height ? s : best),
        null,
      );
      if (!largest) return { t: 'send', text: m.caption?.trim() ?? '' };
      const bytes = await download(largest.file_id);
      return {
        t: 'send',
        text: m.caption?.trim() ?? '',
        images: [{ mime: 'image/jpeg', data: Buffer.from(bytes).toString('base64') }],
      };
    },

    async voice(m) {
      let text = '';
      try {
        text = m.voice ? await transcribe(m.voice.file_id) : '';
      } catch (err) {
        log(`telegram: voice note failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      return { t: 'send', text: text === '' ? CANT_HEAR_TEXT : text };
    },
  };
}
