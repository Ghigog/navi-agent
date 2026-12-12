/**
 * Every provider id in the registry maps to a module here. Typed as a Record over `ProviderId`
 * so typecheck fails when a registry entry has no module.
 */

import { providerById, type ProviderId } from '../../shared/providers.js';
import type { Settings } from '../../shared/settings.js';
import type { Provider, StreamStats } from '../client.js';
import { anthropicProvider } from './anthropic.js';
import { groqProvider } from './groq.js';
import { ollamaProvider } from './ollama.js';
import { openaiProvider } from './openai.js';

/** Test seams: where the vendor lives and how to reach it. */
export interface ProviderDeps {
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  /** Told what every finished request cost, by providers that report it (Ollama only). */
  onUsage?: (stats: StreamStats) => void;
}

export type ProviderFactory = (settings: Settings, deps?: ProviderDeps) => Provider;

export const PROVIDER_FACTORIES: Record<ProviderId, ProviderFactory> = {
  anthropic: anthropicProvider,
  groq: groqProvider,
  ollama: ollamaProvider,
  openai: openaiProvider,
};

export function createProvider(settings: Settings, deps?: ProviderDeps): Provider {
  const entry = providerById(settings.provider);
  const factory = (PROVIDER_FACTORIES as Record<string, ProviderFactory | undefined>)[settings.provider];
  if (entry === undefined || factory === undefined) throw new Error(`Unknown provider "${settings.provider}".`);
  if (entry.keySetting !== undefined && settings[entry.keySetting] === '') {
    throw new Error(`No ${entry.label} key is set. Add one in Settings, or switch back to Ollama.`);
  }
  // A Claude subscription token (from `claude setup-token`) is for Claude Code, not the API, and
  // the API answers it with a bare 401. Say what it is and what to use instead.
  if (settings.provider === 'anthropic' && settings.anthropicApiKey.startsWith('sk-ant-oat')) {
    throw new Error(
      'That Anthropic key is a Claude subscription token (sk-ant-oat…), which only works in Claude Code. ' +
        'Navi needs an API key (sk-ant-api…) from console.anthropic.com.',
    );
  }
  return factory(settings, deps);
}
