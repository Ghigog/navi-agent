/**
 * The model providers Navi can talk to, in one list. Settings, first run, the settings window
 * and the core all read it, so adding a vendor is an entry here plus its module in the core.
 *
 * Pure, with no Node or Electron imports: the renderer bundles this file.
 */

import type { Settings } from './settings.js';

export interface ProviderEntry {
  id: string;
  label: string;
  /** Local runs on the user's machine and works offline; cloud needs a key and a network. */
  kind: 'local' | 'cloud';
  /** The setting that names this provider's model. */
  modelSetting: keyof Settings;
  defaultModel: string;
  /** The setting holding this provider's API key. Absent for providers that need none. */
  keySetting?: keyof Settings;
  keyPlaceholder?: string;
  /** Where a person gets a key. */
  keyUrl?: string;
  /** Environment variable that overrides the stored key on a headless core. */
  envKey?: string;
}

export const PROVIDERS = [
  {
    id: 'ollama',
    label: 'Ollama',
    kind: 'local',
    modelSetting: 'ollamaModel',
    defaultModel: 'gemma4:e2b-it-q4_K_M',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'cloud',
    modelSetting: 'openaiModel',
    defaultModel: 'gpt-4o-mini',
    keySetting: 'openaiApiKey',
    keyPlaceholder: 'sk-…',
    keyUrl: 'https://platform.openai.com/api-keys',
    envKey: 'OPENAI_API_KEY',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    kind: 'cloud',
    modelSetting: 'anthropicModel',
    defaultModel: 'claude-sonnet-5-5',
    keySetting: 'anthropicApiKey',
    keyPlaceholder: 'sk-ant-…',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    envKey: 'ANTHROPIC_API_KEY',
  },
  {
    id: 'groq',
    label: 'Groq',
    kind: 'cloud',
    modelSetting: 'groqModel',
    defaultModel: 'openai/gpt-oss-120b',
    keySetting: 'groqApiKey',
    keyPlaceholder: 'gsk_…',
    keyUrl: 'https://console.groq.com/keys',
    envKey: 'GROQ_API_KEY',
  },
] as const satisfies readonly ProviderEntry[];

export type ProviderId = (typeof PROVIDERS)[number]['id'];

export const providerById = (id: string, providers: readonly ProviderEntry[] = PROVIDERS): ProviderEntry | undefined =>
  providers.find((p) => p.id === id);

/** Whether a key is saved for this provider. Providers that need no key always have one. */
export function hasApiKey(settings: Settings, id: string, providers: readonly ProviderEntry[] = PROVIDERS): boolean {
  const key = providerById(id, providers)?.keySetting;
  return key === undefined ? true : settings[key] !== '';
}

/**
 * Which cloud vendor pressing "Cloud" in Settings should select: the configured one, else the
 * first with a saved key. Undefined when neither exists, so nothing is saved until one is picked.
 */
export function cloudProviderToSelect(
  configured: string,
  hasKey: Partial<Record<string, boolean>>,
  providers: readonly ProviderEntry[] = PROVIDERS,
): string | undefined {
  const cloud = providers.filter((p) => p.kind === 'cloud');
  return (cloud.find((p) => p.id === configured) ?? cloud.find((p) => hasKey[p.id]))?.id;
}
