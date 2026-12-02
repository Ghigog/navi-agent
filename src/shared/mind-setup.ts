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

export type SetupStep = 'app' | 'start' | 'model';

export interface SetupFacts {
  /** Only macOS is installed for them; elsewhere the download page is opened instead. */
  platform: string;
  appInstalled: boolean;
  reachable: boolean;
  hasModel: boolean;
}

/** What is missing, in the order it has to happen. Empty means her mind is here. */
export function setupPlan(f: SetupFacts): SetupStep[] {
  const steps: SetupStep[] = [];
  if (!f.reachable) {
    if (!f.appInstalled) steps.push('app');
    steps.push('start');
  }
  if (!f.hasModel) steps.push('model');
  return steps;
}

/** The offer, in one sentence, naming only what will actually be fetched. */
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
  return 'Ollama is installed but not running. Start it?';
}

/** The button for the offer. */
export function setupAction(plan: readonly SetupStep[], platform: string): string {
  if (plan.includes('app')) return platform === 'darwin' ? 'Download Ollama and her model' : 'Open the Ollama site';
  if (plan.includes('model')) return plan.includes('start') ? 'Start Ollama and download' : 'Download her model';
  return 'Start Ollama';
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
