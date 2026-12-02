/**
 * Getting her mind onto this computer: Ollama and her model, downloaded with one yes.
 *
 * Choosing "here" in Settings offers this when something is missing. Nothing downloads until the
 * person presses the button; the steps are only what is actually missing, so a person who has
 * Ollama already is only offered the model. Pure: the main process does the work
 * (`main/mind-setup.ts`) and reports progress in these terms.
 */

/** Ollama's own macOS build, as its download page links it. */
export const OLLAMA_APP_URL = 'https://ollama.com/download/Ollama-darwin.zip';
export const OLLAMA_DOWNLOAD_PAGE = 'https://ollama.com/download';

export type SetupStep = 'app' | 'start' | 'model' | 'voice';

/**
 * Her voice and her hearing: chosen by us, not the person, and fetched with her mind. Paths are
 * relative to the voice folder, laid out as `bin/` is, so either place resolves the same way.
 */
export const VOICE_FILES: ReadonlyArray<{ file: string; url: string }> = [
  { file: 'ggml-base.en.bin', url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin' },
  {
    file: 'voices/en_US-amy-medium.onnx',
    url: 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/amy/medium/en_US-amy-medium.onnx',
  },
  {
    file: 'voices/en_US-amy-medium.onnx.json',
    url: 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/amy/medium/en_US-amy-medium.onnx.json',
  },
];

export interface SetupFacts {
  /** Only macOS is installed for them; elsewhere the download page is opened instead. */
  platform: string;
  appInstalled: boolean;
  reachable: boolean;
  hasModel: boolean;
  /** Whether her mind runs here at all. When it does not, only her voice can be missing. */
  local?: boolean;
  /** Voice is on and her voice or hearing files are not on this computer yet. */
  voiceMissing?: boolean;
}

/** What is missing, in the order it has to happen. Empty means her mind is here. */
export function setupPlan(f: SetupFacts): SetupStep[] {
  const steps: SetupStep[] = [];
  if (f.local !== false) {
    if (!f.reachable) {
      if (!f.appInstalled) steps.push('app');
      steps.push('start');
    }
    if (!f.hasModel) steps.push('model');
  }
  if (f.voiceMissing) steps.push('voice');
  return steps;
}

/** The offer, in one sentence, naming only what will actually be fetched. */
export function setupOffer(plan: readonly SetupStep[], model: string, platform: string): string {
  if (plan.length === 0) return '';
  const voice = plan.includes('voice');
  const brain = plan.filter((step) => step !== 'voice');
  if (brain.length === 0) return 'She needs her voice and hearing to talk out loud. About 200 MB. Get them now?';
  const what = voice ? `her model, ${model}, and her voice` : `her model, ${model}`;
  if (brain.includes('app') && platform !== 'darwin') {
    return `To think on this computer she needs Ollama and ${what}. Install Ollama from its site, then come back here.`;
  }
  if (brain.includes('app')) {
    return `To think on this computer she needs Ollama and ${what}. It’s a large download. Get ${voice ? 'them all' : 'both'} now?`;
  }
  if (brain.includes('model')) {
    return brain.includes('start')
      ? `Ollama is installed but not running, and she still needs ${what}. Start it and download?`
      : `Ollama is running. She still needs ${what}. It’s a large download. Get ${voice ? 'them' : 'it'} now?`;
  }
  return voice ? 'Ollama is installed but not running, and she still needs her voice. Start it and download?' : 'Ollama is installed but not running. Start it?';
}

/** The button for the offer. */
export function setupAction(plan: readonly SetupStep[], platform: string): string {
  const voice = plan.includes('voice');
  if (plan.includes('app')) {
    if (platform !== 'darwin') return 'Open the Ollama site';
    return voice ? 'Download Ollama, her model and voice' : 'Download Ollama and her model';
  }
  if (plan.includes('model')) {
    if (plan.includes('start')) return 'Start Ollama and download';
    return voice ? 'Download her model and voice' : 'Download her model';
  }
  if (plan.includes('start')) return voice ? 'Start Ollama and download' : 'Start Ollama';
  return 'Download her voice';
}

export interface SetupProgress {
  step: SetupStep | 'done' | 'failed';
  /** 0..1 when the step can say how far it is, else null. */
  fraction: number | null;
  /** One short line for under the bar. */
  message: string;
}

/**
 * One line of Ollama's `/api/pull` stream, as progress. Ollama sends `{"status":"pulling <digest>",
 * "total":n,"completed":m}` per layer, plain statuses between, `{"status":"success"}` at the end,
 * and `{"error":"…"}` when it fails. Unparseable lines are skipped (null).
 */
export function pullProgress(line: string): { fraction: number | null; done: boolean; error: string | null } | null {
  let msg: { status?: unknown; total?: unknown; completed?: unknown; error?: unknown };
  try {
    msg = JSON.parse(line) as typeof msg;
  } catch {
    return null;
  }
  if (msg === null || typeof msg !== 'object') return null;
  if (typeof msg.error === 'string') return { fraction: null, done: false, error: msg.error };
  if (msg.status === 'success') return { fraction: 1, done: true, error: null };
  const total = typeof msg.total === 'number' ? msg.total : 0;
  const completed = typeof msg.completed === 'number' ? msg.completed : 0;
  return { fraction: total > 0 ? Math.min(1, completed / total) : null, done: false, error: null };
}
