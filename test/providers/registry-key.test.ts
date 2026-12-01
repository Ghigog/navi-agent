import { describe, expect, it } from 'vitest';
import { createProvider } from '../../src/agent/providers/index.js';
import { DEFAULTS } from '../../src/shared/settings.js';

describe('an Anthropic subscription token in the API key field', () => {
  it('is named for what it is, instead of reaching the API for a bare 401', () => {
    const settings = { ...DEFAULTS, provider: 'anthropic' as const, anthropicApiKey: 'sk-ant-oat01-x' };
    expect(() => createProvider(settings)).toThrow(/subscription token.*API key/s);
  });

  it('lets a real API key through', () => {
    const settings = { ...DEFAULTS, provider: 'anthropic' as const, anthropicApiKey: 'sk-ant-api03-x' };
    expect(() => createProvider(settings)).not.toThrow();
  });
});
