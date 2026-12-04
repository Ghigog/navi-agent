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
    file: 'voices/en_US-hfc_female-medium.onnx',
    url: 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/hfc_female/medium/en_US-hfc_female-medium.onnx',
  },
  {
    file: 'voices/en_US-hfc_female-medium.onnx.json',
    url: 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/hfc_female/medium/en_US-hfc_female-medium.onnx.json',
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
  /** Her voice or hearing files are not on this computer yet. */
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

/** The offer, in one sentence, naming only what will actually be fetched. Her voice is offered on its own. */
export function setupOffer(plan: readonly SetupStep[], model: string, platform: string): string {
  if (plan.length === 0) return '';
  if (plan.includes('app') && platform !== 'darwin') {
    return `To think on this computer she needs Ollama and her model, ${model}. Install Ollama from its site, then come back here.`;
  }
  if (plan.includes('app')) return `To think on this computer she needs Ollama and her model, ${model}. It’s a large download. Get both now?`;
  if (plan.includes('model')) {
    return plan.includes('start')
      ? `Ollama is installed but not running, and she still needs her model, ${model}. Start it and download the model?`
      : `Ollama is running. She still needs her model, ${model}. It’s a large download. Get it now?`;
  }
  if (plan.includes('start')) return 'Ollama is installed but not running. Start it?';
  return VOICE_OFFER;
}

/** The button for the offer. */
export function setupAction(plan: readonly SetupStep[], platform: string): string {
  if (plan.includes('app')) return platform === 'darwin' ? 'Download Ollama and her model' : 'Open the Ollama site';
  if (plan.includes('model')) return plan.includes('start') ? 'Start Ollama and download' : 'Download her model';
  if (plan.includes('start')) return 'Start Ollama';
  return 'Download her voice';
}

/** Her voice and hearing, offered in their own section. */
export const VOICE_OFFER = 'Her voice to speak, and her hearing to listen. About 200 MB.';
export const VOICE_READY = 'Her voice and hearing are on this computer.';

/** Which part a press fetches: her mind (Ollama and the model) or her voice. */
export type SetupScope = 'mind' | 'voice';

/** The steps of a plan that belong to one scope. */
export function scopePlan(plan: readonly SetupStep[], scope: SetupScope): SetupStep[] {
  return plan.filter((step) => (scope === 'voice') === (step === 'voice'));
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
