import { describe, expect, it } from 'vitest';
import { createProvider } from '../../src/agent/client.js';
import { baseSettings, providerLoopCases } from './shared-cases.js';

providerLoopCases('the OpenAI provider', {
  settings: () => baseSettings({ provider: 'openai', openaiApiKey: 'sk-fake', openaiModel: 'gpt-4o-mini' }),
  // The SDK appends /chat/completions to the injected base URL.
  deps: (url) => ({ baseUrl: `${url}/v1` }),
  path: '/v1/chat/completions',
  model: 'gpt-4o-mini',
});

describe('createProvider for OpenAI', () => {
  it('is remote, and says so', () => {
    const p = createProvider(baseSettings({ provider: 'openai', openaiApiKey: 'sk-fake' }));
    expect(p).toMatchObject({ id: 'openai', remote: true, model: 'gpt-4o-mini' });
  });

  it('refuses without a key rather than failing at request time', () => {
    expect(() => createProvider(baseSettings({ provider: 'openai' }))).toThrow('No OpenAI key is set');
  });
});
