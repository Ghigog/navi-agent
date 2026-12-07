import { PROVIDERS, providerById, type ProviderEntry, type ProviderId } from './providers.js';

/**
 * What first run has to establish, and whether it has (NAV-92).
 *
 * Pure, and separate from the window that shows it, because "is Navi actually usable yet?" is a
 * question the whole app asks — the chat window asks it when a turn fails, the settings window
 * asks it to decide what to warn about — and it should have exactly one answer.
 *
 * The rule the whole flow is built on: **no silent failure**. Every unmet requirement has a
 * visible cause and a next step. Navi's first run has to clear three hurdles that all fail
 * quietly by default — no model provider, no Screen Recording, no Accessibility — and a fairy
 * who floats there doing nothing without saying why is the outcome this ticket exists to
 * prevent.
 */

/**
 * A permission, as the checklist sees it.
 *
 * `unknown` is not `denied`. macOS reports "not determined" until something asks, and telling a
 * user they have refused a permission they have never been offered is its own kind of lying.
 */
export type PermissionState = 'granted' | 'denied' | 'unknown' | 'not-required';

export interface Permissions {
  /** Global shortcuts — Navi's own accessibility trust, not `navi-helper`'s. */
  accessibility: PermissionState;
  /** Screen capture. Without it, NAV-103's tools have nothing to look at. */
  screen: PermissionState;
  /** The talk key. Only needed when voice input is on. */
  microphone: PermissionState;
  /**
   * `navi-helper`'s own accessibility trust (NAV-90). A separate executable, so macOS tracks it
   * separately from Navi's own `accessibility` grant above — granting one does not grant the
   * other, and this is genuinely a second row for the user to find in the same System Settings
   * pane, not a duplicate of the first.
   */
  helperAccessibility: PermissionState;
}

export interface ProviderReadiness {
  provider: ProviderId;
  /** A key is saved, for the cloud path. */
  hasKey: boolean;
  /** Something is answering on the Ollama port, for the local path. */
  ollamaReachable: boolean;
}

/**
 * Deep links into System Settings.
 *
 * The pane identifiers are Apple's and are not guessable; they are also not stable forever, so
 * they live in one place rather than being sprinkled through the renderer. A link that opens
 * the wrong pane is better than no link — the user is at least in the right application — but
 * a link that opens nothing is a dead end, which is the failure mode this ticket forbids.
 */
export const SETTINGS_PANES = {
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  // Same pane as `accessibility` — `navi-helper` gets its own row within it, not a pane of its own.
  helperAccessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
} as const;

export type PermissionKind = keyof typeof SETTINGS_PANES;

/**
 * What each permission is for, in the user's terms rather than the API's.
 *
 * Users are right to hesitate at "allow this app to control your computer". The way to earn it
 * is to say what it actually does, so each of these names a capability the user asked for
 * rather than a category Apple invented.
 */
export const PERMISSION_COPY: Record<PermissionKind, { title: string; why: string }> = {
  screen: {
    title: 'Screen Recording',
    why: 'Lets Navi see what is on your screen when you ask her about it. Without it she will tell you she cannot see, rather than guessing.',
  },
  accessibility: {
    title: 'Accessibility',
    why: 'Lets her summon key work while you are in another app. Without it the key does nothing and never says why.',
  },
  microphone: {
    title: 'Microphone',
    why: 'Lets you talk to her instead of typing. Only needed if you turn the talk key on.',
  },
  helperAccessibility: {
    title: 'Accessibility for navi-helper',
    why: 'Lets her read what is on screen as real buttons and fields, and click or type for you, instead of only describing and pointing. If navi-helper is not in the list, click + and choose it from the Finder window Navi just opened.',
  },
};

export interface OnboardingState {
  provider: ProviderReadiness;
  permissions: Permissions;
  /** Whether the user has voice input turned on, which is what makes the mic row matter. */
  wantsVoiceInput: boolean;
}

/** A requirement, with the reason it is not met and what to do about it. */
export interface Blocker {
  kind: 'provider' | PermissionKind;
  /** What Navi cannot do. Written to be shown to the user as-is. */
  message: string;
  /** Whether it stops her working at all, as opposed to costing her one capability. */
  fatal: boolean;
}

/**
 * Everything standing between the user and a working Navi, worst first.
 *
 * A provider is fatal: without one she cannot say a word. The permissions are not — she is a
 * companion who can hold a conversation without being able to see, and refusing to start until
 * every box is ticked would be a worse product than one that says what it is missing.
 */
export function blockers(state: OnboardingState): Blocker[] {
  const out: Blocker[] = [];

  const entry = providerById(state.provider.provider);
  if (entry?.kind === 'cloud' && !state.provider.hasKey) {
    out.push({
      kind: 'provider',
      message: `Navi has no ${entry.label} key, so she cannot answer. Add one in Settings, or switch to Ollama to run locally.`,
      fatal: true,
    });
  }
  if (state.provider.provider === 'ollama' && !state.provider.ollamaReachable) {
    out.push({
      kind: 'provider',
      message: 'Navi cannot reach Ollama, so she cannot answer. Start it, or add an OpenAI key in Settings.',
      fatal: true,
    });
  }

  if (state.permissions.screen === 'denied') {
    out.push({
      kind: 'screen',
      message: 'Screen Recording is off, so Navi cannot see your screen. She will say so rather than guess.',
      fatal: false,
    });
  }
  if (state.permissions.accessibility === 'denied') {
    out.push({
      kind: 'accessibility',
      message: 'Accessibility is off, so her summon key will not work while another app has focus. Right-click her and choose Chat to open it.',
      fatal: false,
    });
  }
  if (state.wantsVoiceInput && state.permissions.microphone === 'denied') {
    out.push({
      kind: 'microphone',
      message: 'The microphone is off, so the talk key cannot hear you. Typing still works.',
      fatal: false,
    });
  }
  if (state.permissions.helperAccessibility === 'denied') {
    out.push({
      kind: 'helperAccessibility',
      message: 'Accessibility for navi-helper is off, so Navi cannot read or act on other apps yet. She can still see a screenshot and point.',
      fatal: false,
    });
  }

  return out;
}

/** Whether she can hold a conversation at all. Everything else is a capability, not a pulse. */
export function usable(state: OnboardingState): boolean {
  return !blockers(state).some((b) => b.fatal);
}

/**
 * First run leads with the cloud path.
 *
 * An always-on agent that calls tools (MCP, screen, desktop) needs a strong tool-calling model,
 * and the small models that fit on most machines are not that. Local Ollama stays fully
 * supported and private; this only decides which card is shown first and tagged, never which
 * one is the lesser option.
 */
export const RECOMMENDED_PATH = 'cloud' as const;

/** Which first-run path a provider belongs to, from the registry. Unknown ids read as local. */
export function pathOf(id: string, providers: readonly ProviderEntry[] = PROVIDERS): 'local' | 'cloud' {
  return providerById(id, providers)?.kind === 'cloud' ? 'cloud' : 'local';
}

/** One segment of the cloud card's vendor picker. */
export interface VendorOption {
  id: string;
  label: string;
}

/** The vendors the picker offers: every cloud entry in the registry, in registry order. */
export function cloudVendors(providers: readonly ProviderEntry[] = PROVIDERS): VendorOption[] {
  return providers.filter((p) => p.kind === 'cloud').map((p) => ({ id: p.id, label: p.label }));
}

/** What the cloud card says once a vendor is chosen. */
export interface VendorCopy {
  label: string;
  keyPlaceholder: string;
  keyUrl: string | undefined;
  keyHost: string;
  defaultModel: string;
  /** The red privacy line. Names the vendor, because "the cloud" is not who receives it. */
  privacy: string;
}

export function vendorCopy(entry: ProviderEntry, hasKey: boolean): VendorCopy {
  let keyHost = '';
  try {
    keyHost = entry.keyUrl ? new URL(entry.keyUrl).host : '';
  } catch {
    keyHost = entry.keyUrl ?? '';
  }
  return {
    label: entry.label,
    keyPlaceholder: hasKey ? '•••••••••••••• saved' : (entry.keyPlaceholder ?? ''),
    keyUrl: entry.keyUrl,
    keyHost,
    defaultModel: entry.defaultModel,
    privacy: `On this path, what you type and every screenshot I take of your screen is sent to ${entry.label}. That is the trade.`,
  };
}

// ---- The local model (NAV-153). ----

/** The Ollama server version the model bake-off ran on. Older servers may lack the model or its tool format. */
export const BAKEOFF_OLLAMA_VERSION = '0.40.2';

/** Ollama defaults Navi has shipped before. A stored one is left alone; Settings suggests the new one. */
export const PREVIOUS_OLLAMA_DEFAULTS: readonly string[] = ['llama3.2:3b'];

/** The local default, from the registry. */
export const ollamaDefault = (providers: readonly ProviderEntry[] = PROVIDERS): string =>
  providerById('ollama', providers)?.defaultModel ?? '';

/** Negative when `a` is older than `b`. Pre-release suffixes ("0.40.2-rc1") are ignored. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] =>
    (v.trim().replace(/^v/, '').split(/[-+]/)[0] ?? '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * One plain line when the Ollama server is older than the one the bake-off ran on, else null.
 * An unknown version (no answer, or a server without `/api/version`) is not reported as old.
 */
export function ollamaVersionNote(version: string | null | undefined): string | null {
  if (!version || !/^v?\d+(\.\d+)*/.test(version.trim())) return null;
  if (compareVersions(version, BAKEOFF_OLLAMA_VERSION) >= 0) return null;
  return `Your Ollama is ${version.trim()}; Navi was tested on ${BAKEOFF_OLLAMA_VERSION}. Update it from ollama.com/download if her model will not load or use tools.`;
}

/** The Settings line beside a stored model that is an old default. Null when there is nothing to suggest. */
export function ollamaModelSuggestion(stored: string, providers: readonly ProviderEntry[] = PROVIDERS): string | null {
  const next = ollamaDefault(providers);
  const model = stored.trim();
  if (next === '' || model === next || !PREVIOUS_OLLAMA_DEFAULTS.includes(model)) return null;
  return `Suggested: ${next}, which can see and use tools (ollama pull ${next}).`;
}

/**
 * An Electron accelerator as macOS writes it in menus: "Shift+Command+N" is "⇧⌘N". First run
 * names the real key rather than "your summon key", because a new user does not know theirs.
 */
export function keyLabel(accelerator: string): string {
  const symbols: Record<string, string> = {
    command: '⌘', cmd: '⌘', commandorcontrol: '⌘', cmdorctrl: '⌘', super: '⌘', meta: '⌘',
    shift: '⇧', alt: '⌥', option: '⌥', altgr: '⌥', control: '⌃', ctrl: '⌃',
    space: 'Space', return: '↩', enter: '↩', tab: '⇥', escape: '⎋', esc: '⎋',
  };
  return accelerator
    .split('+')
    .map((part) => symbols[part.trim().toLowerCase()] ?? part.trim().toUpperCase())
    .join('')
    .replace(/(.)Space$/, '$1 Space');
}

/**
 * Whether a model of this name is among those Ollama has. `gemma4:e2b` and `gemma4:e2b` match, and
 * so do `llama3` and `llama3:latest`, which is how Ollama lists an untagged pull.
 */
export function hasOllamaModel(models: readonly string[], want: string): boolean {
  const norm = (m: string): string => m.trim().toLowerCase().replace(/:latest$/, '');
  const w = norm(want);
  return w !== '' && models.some((m) => norm(m) === w);
}

export interface MindFacts {
  /** Where her brain lives: somewhere else is connected the moment it answers, and is not ours to judge. */
  home: 'here' | 'elsewhere';
  provider: ProviderReadiness;
  ollamaModels: readonly string[];
  /** The model she is set to think with locally. */
  ollamaModel: string;
}

/**
 * Whether her mind is connected: she can answer if spoken to. Until it is, the summon key opens
 * Settings at her brain instead of a chat she could not reply in (the letter's "connect her mind").
 */
export function mindReady(f: MindFacts): boolean {
  if (f.home === 'elsewhere') return true;
  const entry = providerById(f.provider.provider);
  if (entry?.kind === 'cloud') return f.provider.hasKey;
  return f.provider.ollamaReachable && hasOllamaModel(f.ollamaModels, f.ollamaModel);
}
