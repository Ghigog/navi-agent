/**
 * Puts her mind on this computer: downloads and installs Ollama, starts it, and pulls her model.
 *
 * Runs only when the person presses the button Settings shows (`shared/mind-setup.ts` decides
 * the offer). macOS only: Ollama's app is a zip that unpacks into Applications. Elsewhere the
 * download page is opened instead, because installing a server on Linux or Windows is theirs to
 * choose how. Every step reports progress; every failure says what failed, in a sentence.
 */

import { app, net, shell } from 'electron';
import { execFile } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { dirname } from 'node:path';
import { OLLAMA_APP_URL, OLLAMA_DOWNLOAD_PAGE, pullProgress, scopePlan, setupPlan, type SetupFacts, type SetupProgress, type SetupScope, type SetupStep } from '../shared/mind-setup.js';
import { installedPiper, piperEnv, voiceFile, voiceHome } from './exec.js';
import { voiceFiles } from '../shared/voices.js';
import { hasOllamaModel } from '../shared/onboarding.js';
import { ollamaModels, ollamaReachable } from './permissions.js';

const APP_DIRS = ['/Applications', join(homedir(), 'Applications')];

export interface MindSetupDeps {
  baseUrl(): string;
  model(): string;
  /** Her mind runs on this computer, so Ollama and her model are needed here. */
  local(): boolean;
  /** The voice she speaks in, so its files are the ones fetched. */
  voice(): string;
  progress(p: SetupProgress): void;
}

export interface MindSetup {
  facts(): Promise<SetupFacts>;
  /** Does whatever one part of the plan needs. Resolves true when that part is here. Never rejects. */
  run(scope: SetupScope): Promise<boolean>;
  /** The part being fetched right now, if any. */
  running(): SetupScope | null;
}

const sh = (cmd: string, args: string[], env?: Record<string, string>): Promise<void> =>
  new Promise((done, fail) =>
    execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024, ...(env ? { env: { ...process.env, ...env } } : {}) }, (err, _out, stderr) =>
      err ? fail(new Error(stderr.trim() || err.message)) : done(),
    ),
  );

const installedApp = (): string | null => APP_DIRS.map((d) => join(d, 'Ollama.app')).find((p) => existsSync(p)) ?? null;

export function createMindSetup(deps: MindSetupDeps): MindSetup {
  let busy: SetupScope | null = null;

  const facts = async (): Promise<SetupFacts> => {
    const local = deps.local();
    const reachable = local && (await ollamaReachable(deps.baseUrl()));
    return {
      platform: process.platform,
      appInstalled: process.platform === 'darwin' ? installedApp() !== null : reachable,
      reachable,
      hasModel: reachable && hasOllamaModel(await ollamaModels(deps.baseUrl()), deps.model()),
      local,
      // Piper counts as part of her voice: without it the files sit unused and she speaks in the Mac's.
      voiceMissing: voiceFiles(deps.voice()).some((f) => voiceFile(f.file) === null) || (process.platform !== 'win32' && installedPiper() === null),
    };
  };

  const say = (step: SetupProgress['step'], fraction: number | null, message: string): void =>
    deps.progress({ step, fraction, message });

  /** Streams a URL to a file, reporting each chunk as a fraction of the whole when it is known. */
  async function download(url: string, to: string, onProgress: (fraction: number | null) => void): Promise<void> {
    const response = await net.fetch(url);
    if (!response.ok || !response.body) throw new Error(`the download failed (${response.status})`);
    const total = Number(response.headers.get('content-length') ?? 0);
    await mkdir(dirname(to), { recursive: true });
    const partial = `${to}.part`;
    const file = createWriteStream(partial);
    let got = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.byteLength;
      if (!file.write(value)) await new Promise<void>((r) => file.once('drain', () => r()));
      onProgress(total > 0 ? got / total : null);
    }
    await new Promise<void>((r, f) => file.end((err?: Error | null) => (err ? f(err) : r())));
    // Renamed only once whole, so a cut-off download is never mistaken for her voice.
    await rename(partial, to);
  }

  /** Downloads the zip with progress, and unpacks it into the first Applications folder that takes it. */
  async function installApp(): Promise<void> {
    const zip = join(app.getPath('temp'), 'Ollama-darwin.zip');
    say('app', 0, 'Downloading Ollama…');
    await download(OLLAMA_APP_URL, zip, (f) => say('app', f, 'Downloading Ollama…'));
    say('app', null, 'Installing Ollama…');
    let lastError: unknown = null;
    for (const dir of APP_DIRS) {
      try {
        await mkdir(dir, { recursive: true });
        await sh('/usr/bin/ditto', ['-x', '-k', zip, dir]);
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
      }
    }
    await rm(zip, { force: true });
    if (lastError) throw new Error('Ollama could not be put in Applications');
  }

  async function start(): Promise<void> {
    say('start', null, 'Starting Ollama…');
    const where = installedApp();
    if (where) await sh('/usr/bin/open', [where]);
    for (let i = 0; i < 60; i++) {
      if (await ollamaReachable(deps.baseUrl())) return;
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error('Ollama didn’t start. Open it from Applications and try again');
  }

  async function pull(): Promise<void> {
    const model = deps.model();
    say('model', 0, `Downloading ${model}…`);
    const response = await net.fetch(`${deps.baseUrl().replace(/\/+$/, '')}/api/pull`, {
      method: 'POST',
      body: JSON.stringify({ model, stream: true }),
      headers: { 'content-type': 'application/json' },
    });
    if (!response.ok || !response.body) throw new Error(`Ollama would not download ${model} (${response.status})`);
    const reader = response.body.getReader();
    const text = new TextDecoder();
    let buffered = '';
    let finished = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffered += text.decode(value, { stream: true });
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) {
        const p = pullProgress(line);
        if (!p) continue;
        if (p.error) throw new Error(p.error);
        if (p.done) finished = true;
        else if (p.fraction !== null) say('model', p.fraction, `Downloading ${model}…`);
      }
    }
    if (!finished && !hasOllamaModel(await ollamaModels(deps.baseUrl()), model)) throw new Error(`${model} did not finish downloading`);
  }

  /** Her voice and hearing, into her own folder, one file after another as one bar; then piper to speak with. */
  async function fetchVoice(): Promise<void> {
    const missing = voiceFiles(deps.voice()).filter((f) => voiceFile(f.file) === null);
    say('voice', 0, 'Downloading her voice…');
    // One bar for the whole thing: the files take its first half when piper still has to follow.
    const needPiper = process.platform !== 'win32' && installedPiper() === null;
    const share = needPiper ? 0.5 : 1;
    for (const [i, f] of missing.entries()) {
      await download(f.url, join(voiceHome(), f.file), (fraction) =>
        say('voice', (share * (i + (fraction ?? 0))) / missing.length, 'Downloading her voice…'),
      );
    }
    if (needPiper) await installPiper(missing.length > 0 ? share : 0);
  }

  /**
   * Piper, in a Python environment of her own inside her voice folder. The person's own Python is
   * not used: a Mac's is often 3.9 (too old for onnxruntime's Mac builds) or brand new (too new),
   * and pip then gives up with ResolutionImpossible. uv, one small download, fetches a Python 3.12
   * of its own into her folder and installs piper-tts into it; nothing outside her folder changes.
   */
  async function installPiper(from: number): Promise<void> {
    const at = (f: number): number => from + (1 - from) * f;
    const triple = `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-${process.platform === 'darwin' ? 'apple-darwin' : 'unknown-linux-gnu'}`;
    const tools = join(voiceHome(), 'tools');
    const uv = join(tools, `uv-${triple}`, 'uv');
    const env = piperEnv();
    const uvEnv = { UV_PYTHON_INSTALL_DIR: join(voiceHome(), 'python'), UV_CACHE_DIR: join(voiceHome(), 'cache') };
    const fail = (err: unknown): Error =>
      new Error(`Her voice could not be set up: ${(err instanceof Error ? err.message : String(err)).trim().split('\n').slice(-1)[0]}`);

    try {
      if (!existsSync(uv)) {
        const archive = join(tools, 'uv.tar.gz');
        await download(`https://github.com/astral-sh/uv/releases/latest/download/uv-${triple}.tar.gz`, archive, (f) =>
          say('voice', at(0.2 * (f ?? 0)), 'Setting up her voice…'),
        );
        await sh('/usr/bin/tar', ['-xzf', archive, '-C', tools]);
        await rm(archive, { force: true });
      }
      await rm(env, { recursive: true, force: true });
      say('voice', at(0.3), 'Setting up her voice…');
      await sh(uv, ['venv', '--no-config', '--python', '3.12', '--managed-python', env], uvEnv);
      say('voice', at(0.6), 'Setting up her voice…');
      await sh(uv, ['pip', 'install', '--no-config', '--python', join(env, 'bin', 'python'), 'piper-tts'], uvEnv);
      say('voice', at(1), 'Setting up her voice…');
    } catch (err) {
      await rm(env, { recursive: true, force: true });
      throw fail(err);
    }
    if (installedPiper() === null) throw fail(new Error('piper did not install'));
  }

  return {
    facts,
    running: () => busy,
    async run(scope) {
      if (busy) return false;
      busy = scope;
      try {
        const f = await facts();
        const plan: SetupStep[] = scopePlan(setupPlan(f), scope);
        if (plan.includes('app') && f.platform !== 'darwin') {
          void shell.openExternal(OLLAMA_DOWNLOAD_PAGE);
          say('failed', null, 'The Ollama site is open. Install it, then come back.');
          return false;
        }
        if (plan.includes('app')) await installApp();
        if (plan.includes('start')) await start();
        if (plan.includes('model')) await pull();
        if (plan.includes('voice')) await fetchVoice();
        say('done', 1, 'Ready.');
        return true;
      } catch (err) {
        say('failed', null, `${err instanceof Error ? err.message : String(err)}.`.replace(/\.\.$/, '.'));
        return false;
      } finally {
        busy = null;
      }
    },
  };
}
