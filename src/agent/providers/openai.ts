import OpenAI from 'openai';
import type { Settings } from '../../shared/settings.js';
import type { Provider } from '../client.js';
import { chatCompletionsProvider } from './chat-completions.js';
import type { ProviderDeps } from './index.js';

export function openaiProvider(settings: Settings, deps: ProviderDeps = {}): Provider {
  return chatCompletionsProvider({
    id: 'openai',
    client: new OpenAI({
      apiKey: settings.openaiApiKey,
      ...(deps.baseUrl !== undefined ? { baseURL: deps.baseUrl } : {}),
      ...(deps.fetch !== undefined ? { fetch: deps.fetch } : {}),
    }),
    model: settings.openaiModel,
    remote: true,
  });
}
