import OpenAI from 'openai';
import type { Settings } from '../../shared/settings.js';
import type { Provider } from '../client.js';
import { chatCompletionsProvider } from './chat-completions.js';
import type { ProviderDeps } from './index.js';

/** Talks to Ollama's OpenAI-compatible `/v1` endpoint: the path the daily driver already uses. */
export function ollamaProvider(settings: Settings, deps: ProviderDeps = {}): Provider {
  return chatCompletionsProvider({
    id: 'ollama',
    client: new OpenAI({
      baseURL: deps.baseUrl ?? `${settings.ollamaBaseUrl.replace(/\/+$/, '')}/v1`,
      // Ollama ignores the key but the client requires one to be present.
      apiKey: 'ollama',
      ...(deps.fetch !== undefined ? { fetch: deps.fetch } : {}),
    }),
    model: settings.ollamaModel,
    remote: false,
  });
}
