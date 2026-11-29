import { describe, expect, it } from 'vitest';
import { createProvider } from '../../src/agent/client.js';
import { baseSettings, providerLoopCases } from './shared-cases.js';
import { startFakeServer, textReply } from './fake-server.js';
import { run } from '../../src/agent/loop.js';
import { ToolRegistry } from '../../src/agent/tools.js';

providerLoopCases('the Ollama provider', {
  settings: (u) => baseSettings({ provider: 'ollama', ollamaBaseUrl: u, ollamaModel: 'llama3.2:3b' }),
  deps: () => ({}),
  path: '/v1/chat/completions',
  model: 'llama3.2:3b',
});

describe('createProvider for Ollama', () => {
  it('is local, needs no key, and ignores a trailing slash on the base URL', async () => {
    const server = await startFakeServer([textReply('ok')]);
    try {
      const url = `${server.url}/`;
      const provider = createProvider(baseSettings({ provider: 'ollama', ollamaBaseUrl: url }));
      expect(provider).toMatchObject({ id: 'ollama', remote: false });

      await run({ provider, systemPrompt: 's', messages: [], registry: new ToolRegistry() });
      expect(server.requests[0]!.path).toBe('/v1/chat/completions');
    } finally {
      await server.close();
    }
  });
});
