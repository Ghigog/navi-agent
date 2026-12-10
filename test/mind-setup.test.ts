import { describe, expect, it } from 'vitest';
import { hasOllamaModel, mindReady } from '../src/shared/onboarding.js';
import { pullProgress, scopePlan, setupAction, setupOffer, setupPlan } from '../src/shared/mind-setup.js';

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

describe('her voice, fetched on its own', () => {
  const ready = { platform: 'darwin', appInstalled: true, reachable: true, hasModel: true };

  it('adds the voice step whenever its files are missing, mind or not', () => {
    expect(setupPlan({ ...ready, voiceMissing: true })).toEqual(['voice']);
    expect(setupPlan({ ...ready, voiceMissing: false })).toEqual([]);
    const elsewhere = { platform: 'darwin', appInstalled: false, reachable: false, hasModel: false, local: false };
    expect(setupPlan(elsewhere)).toEqual([]);
    expect(setupPlan({ ...elsewhere, voiceMissing: true })).toEqual(['voice']);
  });

  it('splits one plan into her mind and her voice', () => {
    const plan = setupPlan({ ...ready, hasModel: false, voiceMissing: true });
    expect(scopePlan(plan, 'mind')).toEqual(['model']);
    expect(scopePlan(plan, 'voice')).toEqual(['voice']);
  });

  it('never names the voice in the mind offer', () => {
    expect(setupOffer(['model'], 'gemma4:e2b', 'darwin')).not.toMatch(/voice/);
    expect(setupAction(['voice'], 'darwin')).toBe('Download her voice');
  });
});

describe('the voice offer', () => {
  it('offers the download only while the files are missing, and piper on its own once they are here', async () => {
    const { voiceOffer, voiceAction, VOICE_OFFER } = await import('../src/shared/mind-setup.js');
    expect(voiceOffer({ files: false, piper: false })).toBe(VOICE_OFFER);
    expect(voiceAction({ files: false, piper: true })).toBe('Download her voice');
    expect(voiceOffer({ files: true, piper: false })).toMatch(/already|downloaded/);
    expect(voiceOffer({ files: true, piper: false })).not.toMatch(/MB/);
    expect(voiceAction({ files: true, piper: false })).toBe('Set up her voice');
    expect(voiceOffer({ files: true, piper: true })).toBe('');
  });
});
