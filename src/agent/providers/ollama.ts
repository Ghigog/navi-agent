import OpenAI from 'openai';
import type { Settings } from '../../shared/settings.js';
import type { Provider } from '../client.js';
import { chatCompletionsProvider } from './chat-completions.js';
import type { ProviderDeps } from './index.js';

/** Talks to Ollama's OpenAI-compatible `/v1` endpoint: the path the daily driver already uses. */
export function ollamaProvider(settings: Settings, deps: ProviderDeps = {}): Provider {
  const base = chatCompletionsProvider({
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

  let vision: Promise<boolean> | undefined;
  const ask = async (signal?: AbortSignal): Promise<boolean> => {
    try {
      const res = await (deps.fetch ?? fetch)(`${settings.ollamaBaseUrl.replace(/\/+$/, '')}/api/show`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: settings.ollamaModel }),
        ...(signal ? { signal } : {}),
      });
      if (!res.ok) return false;
      const info = (await res.json()) as { capabilities?: unknown };
      // Older Ollama reports no capabilities: keep today's behaviour and assume it can see.
      return Array.isArray(info.capabilities) ? info.capabilities.includes('vision') : true;
    } catch {
      return false;
    }
  };

  // Asked at most once per provider, and only when an image is about to be sent.
  return { ...base, acceptsImages: (signal) => (vision ??= ask(signal)) };
}
