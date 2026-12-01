import OpenAI from 'openai';
import type { Settings } from '../../shared/settings.js';
import type { Provider } from '../client.js';
import { chatCompletionsProvider } from './chat-completions.js';
import type { ProviderDeps } from './index.js';

export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';

/**
 * Groq: open models on fast hardware, behind an OpenAI-compatible endpoint. Cloud, not local —
 * what you say goes to Groq — but quick and cheap.
 *
 * Most of its models are text-only, and an image sent to one is a 400. Only a model whose name
 * says it can see is treated as able to.
 */
export function groqProvider(settings: Settings, deps: ProviderDeps = {}): Provider {
  const base = chatCompletionsProvider({
    id: 'groq',
    client: new OpenAI({
      apiKey: settings.groqApiKey,
      baseURL: deps.baseUrl ?? GROQ_BASE_URL,
      ...(deps.fetch !== undefined ? { fetch: deps.fetch } : {}),
    }),
    model: settings.groqModel,
    remote: true,
  });
  const sees = /vision|llama-4|scout|maverick|qwen3\.8/i.test(settings.groqModel);
  return { ...base, acceptsImages: async () => sees };
}
