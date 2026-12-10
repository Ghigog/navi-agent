/**
 * Running the voice binaries, and finding them (NAV-104).
 *
 * The only file that spawns a process. `main/voice.ts` decides *what* to run and what to do
 * when it fails; this decides how a process is run on this machine and where the binaries live,
 * which is the part that changes when the app is packaged.
 */

import { app } from 'electron';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRunner } from './runner.js';
import { femaleSystemVoice } from '../shared/system-voice.js';
import { speakerNumber, voiceById } from '../shared/voices.js';
import type { Runner, SpeakerPaths } from './voice.js';

export { createRunner };

/**
 * Where `bin/` is.
 *
 * Two answers, because they are genuinely different places. Running from source, the binaries
 * are the repository's own `bin/`, a level above `app/`. Packaged, they are unpacked beside the
 * app under `resources/`. Checked rather than assumed, so a missing one produces piper's own
 * "command not found" — a message with a next step in it — instead of a path that silently
 * points nowhere.
 */
export function binDir(): string {
  const candidates = [
    join(process.resourcesPath ?? '', 'bin'),
    resolve(app.getAppPath(), '..', 'bin'),
    resolve(app.getAppPath(), 'bin'),
  ];
  return candidates.find((dir) => dir !== 'bin' && existsSync(dir)) ?? candidates[1]!;
}

/** Where her voice and hearing are downloaded to (`main/mind-setup.ts`), laid out as `bin/` is. */
export function voiceHome(): string {
  return join(app.getPath('userData'), 'voice');
}

/** A voice or hearing file, downloaded or bundled, wherever it is; null when neither has it. */
export function voiceFile(relative: string): string | null {
  return [join(voiceHome(), relative), join(binDir(), relative)].find((p) => existsSync(p)) ?? null;
}

/**
 * Piper itself, installed into her voice folder with her voice (`main/mind-setup.ts`). The
 * `bin/piper` wrapper needs a Python that already has piper-tts, which a Mac does not have, so
 * without this she falls back to the Mac's own voice. Windows lays a venv out differently and is
 * not installed for.
 */
export function piperEnv(): string {
  return join(voiceHome(), 'piper');
}
export function installedPiper(): string | null {
  if (process.platform === 'win32') return null;
  const piper = join(piperEnv(), 'bin', 'piper');
  return existsSync(piper) ? piper : null;
}

export function speakerPaths(voiceId: string): SpeakerPaths {
  const dir = binDir();
  const chosen = voiceById(voiceId);
  const voice = `voices/${chosen.model}.onnx`;
  const config = `${voice}.json`;
  return {
    // Looked up each time, so piper installed after she started is used.
    get piper() {
      return installedPiper() ?? join(dir, 'piper');
    },
    // Looked up each time, so a voice downloaded after she started is found.
    get voice() {
      const model = voiceFile(voice) ?? join(dir, voice);
      // The piper actually installed here ignores --config and always wants "<model>.json" beside
      // the model file, so a model downloaded into her voice folder with its config only bundled
      // in bin/ fails to load at all. Copied into place once; a no-op on every call after.
      const beside = `${model}.json`;
      if (!existsSync(beside)) {
        const bundled = voiceFile(config);
        if (bundled !== null) copyFileSync(bundled, beside);
      }
      return model;
    },
    // Passed explicitly too, for a piper build that does honour it.
    get config() {
      return voiceFile(config) ?? join(dir, config);
    },
    // Read once, from the config the model came with: which speaker in it is hers.
    speaker: (() => {
      let n: number | null = null;
      return () => {
        if (n !== null) return n;
        const file = voiceFile(config);
        let json: string | null = null;
        try {
          json = file ? readFileSync(file, 'utf8') : null;
        } catch {
          json = null;
        }
        const found = speakerNumber(chosen, json);
        if (json !== null) n = found;
        return found;
      };
    })(),
    scratch: (name) => join(tmpdir(), name),
  };
}

export function whisperPaths(modelFile: string): { whisper: string; model: string } {
  const dir = binDir();
  return { whisper: join(dir, 'whisper-cli'), model: voiceFile(modelFile) ?? join(dir, modelFile) };
}

/**
 * The Mac's own voice, for when piper cannot run: `say` ships with macOS and plays as it speaks.
 * Its default pace is about 180 words a minute, scaled by her speed. Null off macOS.
 */
export function createSystemVoice(runner: Runner): ((text: string, opts: { signal?: AbortSignal; speed: number }) => Promise<void>) | null {
  if (process.platform !== 'darwin') return null;
  // The Mac's default voice is whatever the person set system-wide, often a man's. She is not.
  let voice: Promise<string | null> | null = null;
  const pick = (): Promise<string | null> =>
    (voice ??= runner.run('say', ['-v', '?']).then(
      (r) => (r.code === 0 ? femaleSystemVoice(r.stdout) : null),
      () => null,
    ));
  return async (text, { signal, speed }) => {
    const name = await pick();
    const args = [...(name ? ['-v', name] : []), '-r', String(Math.round(180 * speed)), '--', text];
    const result = await runner.run('say', args, signal ? { signal } : {});
    if (result.code !== 0 && result.code !== -1) throw new Error(`say exited ${result.code}: ${result.stderr.trim()}`);
  };
}

/**
 * Plays a finished clip.
 *
 * `afplay` ships with macOS, so there is nothing to install and nothing to bundle. Windows and
 * Linux are wanted eventually (CLAUDE.md, lasting decisions) and this is the one line that will need
 * them; the seam is `SpeakerDeps.play`, so nothing above here changes when they arrive.
 */
export function createPlayer(runner: Runner): (file: string, opts?: { signal?: AbortSignal }) => Promise<void> {
  const [command, prefix] =
    process.platform === 'darwin'
      ? ['afplay', [] as string[]]
      : process.platform === 'win32'
        ? ['powershell', ['-NoProfile', '-Command']]
        : ['aplay', ['-q']];

  return async (file, opts) => {
    const args =
      process.platform === 'win32'
        ? [...prefix, `(New-Object Media.SoundPlayer '${file}').PlaySync()`]
        : [...prefix, file];

    const result = await runner.run(command, args, opts ?? {});
    if (result.code !== 0 && result.code !== -1) {
      throw new Error(`${command} exited ${result.code}`);
    }
    if (result.code === -1 && result.stderr !== '') throw new Error(result.stderr);
  };
}
