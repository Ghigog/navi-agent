import { describe, expect, it } from 'vitest';
import { hasOllamaModel, mindReady } from '../src/shared/onboarding.js';
import { pullProgress, setupAction, setupOffer, setupPlan } from '../src/shared/mind-setup.js';

const facts = (over: Partial<Parameters<typeof setupPlan>[0]> = {}) => ({
  platform: 'darwin', appInstalled: false, reachable: false, hasModel: false, ...over,
});

describe('connecting her mind', () => {
  it('is connected only when she could answer', () => {
    const base = { home: 'here' as const, ollamaModel: 'gemma4:e2b', ollamaModels: [] as string[] };
    expect(mindReady({ ...base, provider: { provider: 'ollama', hasKey: false, ollamaReachable: false } })).toBe(false);
    expect(mindReady({ ...base, provider: { provider: 'ollama', hasKey: false, ollamaReachable: true } })).toBe(false);
    expect(mindReady({ ...base, ollamaModels: ['gemma4:e2b'], provider: { provider: 'ollama', hasKey: false, ollamaReachable: true } })).toBe(true);
    expect(mindReady({ ...base, provider: { provider: 'openai', hasKey: true, ollamaReachable: false } })).toBe(true);
    expect(mindReady({ ...base, provider: { provider: 'openai', hasKey: false, ollamaReachable: false } })).toBe(false);
    expect(mindReady({ ...base, home: 'elsewhere', provider: { provider: 'ollama', hasKey: false, ollamaReachable: false } })).toBe(true);
  });

  it('reads an untagged pull as :latest', () => {
    expect(hasOllamaModel(['llama3:latest'], 'llama3')).toBe(true);
    expect(hasOllamaModel(['gemma4:e2b'], 'gemma4:e4b')).toBe(false);
  });
});

describe('getting her mind onto this computer', () => {
  it('fetches only what is missing, in order', () => {
    expect(setupPlan(facts())).toEqual(['app', 'start', 'model']);
    expect(setupPlan(facts({ appInstalled: true }))).toEqual(['start', 'model']);
    expect(setupPlan(facts({ reachable: true }))).toEqual(['model']);
    expect(setupPlan(facts({ reachable: true, hasModel: true }))).toEqual([]);
  });

  it('asks before anything downloads, and names the model', () => {
    const offer = setupOffer(setupPlan(facts()), 'gemma4:e2b', 'darwin');
    expect(offer).toContain('gemma4:e2b');
    expect(offer).toMatch(/\?$/);
    expect(setupAction(setupPlan(facts()), 'linux')).toBe('Open the Ollama site');
  });

  it('never names a machine', () => {
    for (const plan of [['app', 'start', 'model'], ['start', 'model'], ['model'], ['start']] as const) {
      for (const platform of ['darwin', 'linux']) expect(setupOffer(plan, 'm', platform)).not.toMatch(/\bMac\b|NUC|server/);
    }
  });

  it('reads Ollama’s pull stream', () => {
    expect(pullProgress('{"status":"pulling abc","total":200,"completed":50}')).toEqual({ fraction: 0.25, done: false, error: null });
    expect(pullProgress('{"status":"verifying sha256 digest"}')).toEqual({ fraction: null, done: false, error: null });
    expect(pullProgress('{"status":"success"}')?.done).toBe(true);
    expect(pullProgress('{"error":"pull model manifest: file does not exist"}')?.error).toContain('manifest');
    expect(pullProgress('not json')).toBeNull();
  });
});

describe('her voice, fetched with her mind', () => {
  const ready = { platform: 'darwin', appInstalled: true, reachable: true, hasModel: true };

  it('adds the voice step only when voice is on and its files are missing', () => {
    expect(setupPlan({ ...ready, voiceMissing: true })).toEqual(['voice']);
    expect(setupPlan({ ...ready, voiceMissing: false })).toEqual([]);
  });

  it('asks only for her voice when her mind is elsewhere', () => {
    const elsewhere = { platform: 'darwin', appInstalled: false, reachable: false, hasModel: false, local: false };
    expect(setupPlan(elsewhere)).toEqual([]);
    expect(setupPlan({ ...elsewhere, voiceMissing: true })).toEqual(['voice']);
  });

  it('names the voice in the offer and the button', () => {
    expect(setupOffer(['voice'], 'gemma3:4b', 'darwin')).toMatch(/voice and hearing/);
    expect(setupAction(['voice'], 'darwin')).toBe('Download her voice');
    expect(setupOffer(['model', 'voice'], 'gemma3:4b', 'darwin')).toContain('gemma3:4b, and her voice');
    expect(setupAction(['model', 'voice'], 'darwin')).toBe('Download her model and voice');
    expect(setupAction(['app', 'start', 'model', 'voice'], 'darwin')).toBe('Download Ollama, her model and voice');
  });
});
