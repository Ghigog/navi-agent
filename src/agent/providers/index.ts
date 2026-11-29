/**
 * Every provider id in the registry maps to a module here. Typed as a Record over `ProviderId`
 * so typecheck fails when a registry entry has no module.
 */

import { providerById, type ProviderId } from '../../shared/providers.js';
import type { Settings } from '../../shared/settings.js';
import type { Provider } from '../client.js';
import { anthropicProvider } from './anthropic.js';
import { ollamaProvider } from './ollama.js';
import { openaiProvider } from './openai.js';

/** Test seams: where the vendor lives and how to reach it. */
export interface ProviderDeps {
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
}

export type ProviderFactory = (settings: Settings, deps?: ProviderDeps) => Provider;

export const PROVIDER_FACTORIES: Record<ProviderId, ProviderFactory> = {
  anthropic: anthropicProvider,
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
  return factory(settings, deps);
}
