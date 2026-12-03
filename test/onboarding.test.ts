/**
 * First run (NAV-92).
 *
 * The ticket's rule is "no silent failure anywhere in this flow", and these are the tests that
 * hold it: every unmet requirement produces a message with a next step in it, and a permission
 * nobody has been asked for is never reported as one they refused.
 */

import { describe, expect, it } from 'vitest';
import {
  BRAIN_ANSWERS, BRAIN_QUESTION, brainChoicePatch, brainHome, brainStatement, describeBrainCheck, MODEL_SET_ELSEWHERE_COPY, MOVING_COPY,
  TOO_SLOW_COPY, type ModelInfo,
} from '../src/shared/brain.js';
import { PROVIDERS, type ProviderEntry } from '../src/shared/providers.js';
import {
  blockers,
  PERMISSION_COPY,
  cloudVendors,
  pathOf,
  RECOMMENDED_PATH,
  vendorCopy,
  SETTINGS_PANES,
  usable,
  type OnboardingState,
  BAKEOFF_OLLAMA_VERSION,
  compareVersions,
  ollamaDefault,
  ollamaModelSuggestion,
  ollamaVersionNote,
  PREVIOUS_OLLAMA_DEFAULTS,
  keyLabel,
} from '../src/shared/onboarding.js';
import { DEFAULTS } from '../src/shared/settings.js';

const ready: OnboardingState = {
  provider: { provider: 'ollama', hasKey: false, ollamaReachable: true },
  permissions: { accessibility: 'granted', screen: 'granted', microphone: 'granted', helperAccessibility: 'granted' },
  wantsVoiceInput: false,
};

const state = (over: Partial<OnboardingState>): OnboardingState => ({ ...ready, ...over });

describe('blockers', () => {
  it('finds nothing wrong with a working setup', () => {
    expect(blockers(ready)).toEqual([]);
    expect(usable(ready)).toBe(true);
  });

  it('says so when there is no provider at all, rather than letting her fail mutely', () => {
    const dead = state({ provider: { provider: 'ollama', hasKey: false, ollamaReachable: false } });
    const [first] = blockers(dead);

    expect(first?.kind).toBe('provider');
    expect(first?.fatal).toBe(true);
    expect(usable(dead)).toBe(false);
    // A next step, not just a diagnosis.
    expect(first?.message).toMatch(/Start it|add an OpenAI key/i);
  });

  it('says so when the cloud path has no key', () => {
    const keyless = state({ provider: { provider: 'openai', hasKey: false, ollamaReachable: false } });
    expect(blockers(keyless)[0]?.message).toMatch(/no OpenAI key/i);
  });

  it('does not mind an unreachable Ollama when the user is on the cloud path', () => {
    const cloud = state({ provider: { provider: 'openai', hasKey: true, ollamaReachable: false } });
    expect(blockers(cloud)).toEqual([]);
  });

  it('treats a denied permission as a lost capability, not a dead app', () => {
    const blind = state({
      permissions: { accessibility: 'granted', screen: 'denied', microphone: 'granted', helperAccessibility: 'granted' },
    });
    const [first] = blockers(blind);

    expect(first?.kind).toBe('screen');
    expect(first?.fatal).toBe(false);
    // She is still a companion who can hold a conversation.
    expect(usable(blind)).toBe(true);
    // And the message promises the honest refusal NAV-103 actually implements.
    expect(first?.message).toMatch(/say so rather than guess/i);
  });

  it('never reports a permission nobody has been asked for as refused', () => {
    // macOS says "not determined" until something tries. Telling a user they have denied a
    // permission they were never offered is its own kind of lying.
    const fresh = state({
      permissions: { accessibility: 'unknown', screen: 'unknown', microphone: 'unknown', helperAccessibility: 'unknown' },
    });
    expect(blockers(fresh)).toEqual([]);
  });

  it('only mentions the microphone to someone who turned the talk key on', () => {
    const denied = { accessibility: 'granted', screen: 'granted', microphone: 'denied', helperAccessibility: 'granted' } as const;

    expect(blockers(state({ permissions: denied }))).toEqual([]);
    expect(blockers(state({ permissions: denied, wantsVoiceInput: true }))[0]?.kind).toBe('microphone');
  });

  it('treats a denied helper accessibility grant as a lost capability, not a dead app (NAV-90)', () => {
    const noHands = state({
      permissions: { accessibility: 'granted', screen: 'granted', microphone: 'granted', helperAccessibility: 'denied' },
    });
    const [first] = blockers(noHands);

    expect(first?.kind).toBe('helperAccessibility');
    expect(first?.fatal).toBe(false);
    expect(usable(noHands)).toBe(true);
  });

  it('puts what stops her working first', () => {
    const bad = state({
      provider: { provider: 'ollama', hasKey: false, ollamaReachable: false },
      permissions: { accessibility: 'denied', screen: 'denied', microphone: 'denied', helperAccessibility: 'denied' },
      wantsVoiceInput: true,
    });
    expect(blockers(bad)[0]?.fatal).toBe(true);
    expect(blockers(bad)).toHaveLength(5);
  });
});

const extra: ProviderEntry = {
  id: 'acme',
  label: 'Acme',
  kind: 'cloud',
  modelSetting: 'openaiModel',
  defaultModel: 'acme-1',
  keySetting: 'openaiApiKey',
  keyUrl: 'https://acme.example/keys',
};

describe('first-run paths', () => {
  it('recommends cloud', () => {
    expect(RECOMMENDED_PATH).toBe('cloud');
  });

  it('reads each provider\'s path from the registry', () => {
    expect(pathOf('ollama')).toBe('local');
    expect(pathOf('openai')).toBe('cloud');
    expect(pathOf('acme', [...PROVIDERS, extra])).toBe('cloud');
  });
});

describe('cloud vendor picker', () => {
  it('offers one segment per cloud entry and never the local one', () => {
    const ids = cloudVendors().map((v) => v.id);
    expect(ids).toEqual(PROVIDERS.filter((p) => p.kind === 'cloud').map((p) => p.id));
    expect(ids).not.toContain('ollama');
  });

  it('shows a new registry entry with no other change', () => {
    expect(cloudVendors([...PROVIDERS, extra]).map((v) => v.label)).toContain('Acme');
  });

  it('swaps the copy to the chosen vendor', () => {
    const openai = vendorCopy(PROVIDERS[1], false);
    expect(openai.keyPlaceholder).toBe('sk-…');
    expect(openai.defaultModel).toBe('gpt-4o-mini');
    expect(openai.keyHost).toBe('platform.openai.com');
    expect(openai.privacy).toContain('sent to OpenAI');
  });

  it('shows a saved key as saved', () => {
    expect(vendorCopy(PROVIDERS[1], true).keyPlaceholder).toBe('•••••••••••••• saved');
  });
});

describe('the copy the user reads', () => {
  it('explains each permission by what it lets her do, not by its API name', () => {
    for (const [kind, copy] of Object.entries(PERMISSION_COPY)) {
      expect(copy.why.length).toBeGreaterThan(40);
      expect(copy.why).not.toContain('AXIsProcessTrusted');
      expect(copy.title).not.toBe(kind);
    }
  });

  it('has a System Settings pane for every permission it shows', () => {
    for (const kind of Object.keys(PERMISSION_COPY)) {
      expect(SETTINGS_PANES[kind as keyof typeof SETTINGS_PANES]).toMatch(
        /^x-apple\.systempreferences:com\.apple\.preference\.security\?Privacy_/,
      );
    }
  });
});

// NAV-165: where her brain lives. The user is never asked which machine is which.
describe('where her brain lives', () => {
  const local: ModelInfo = { provider: 'ollama', label: 'Ollama', kind: 'local', model: 'm' };
  const hosted: ModelInfo = { provider: 'openai', label: 'OpenAI', kind: 'cloud', model: 'm' };

  it('covers both answers', () => {
    expect(Object.keys(BRAIN_ANSWERS)).toEqual(['here', 'elsewhere']);
    expect(BRAIN_ANSWERS.here.title).toBe('On this computer');
    expect(BRAIN_ANSWERS.elsewhere.title).toBe('Somewhere else');
    expect(brainHome(brainChoicePatch('here')?.coreUrl ?? '')).toBe('here');
    expect(brainHome(brainChoicePatch('elsewhere', 'ws://100.64.0.2:7420')?.coreUrl ?? '')).toBe('elsewhere');
  });

  it('never names a machine in any copy', () => {
    const everything = [
      BRAIN_QUESTION, BRAIN_ANSWERS.here.title, BRAIN_ANSWERS.here.detail, BRAIN_ANSWERS.elsewhere.title, BRAIN_ANSWERS.elsewhere.detail,
      MOVING_COPY, MODEL_SET_ELSEWHERE_COPY, TOO_SLOW_COPY,
      ...(['ok', 'too_slow', 'unreachable'] as const).map((verdict) =>
        describeBrainCheck({ kind: 'local', verdict, loadMs: 1, firstTokenMs: 1, tokensPerSecond: 1 })),
      describeBrainCheck({ kind: 'hosted', verdict: 'ok', reachable: true }),
      describeBrainCheck({ kind: 'hosted', verdict: 'unreachable', reachable: false }),
      ...[false, true].flatMap((telegram) => (['here', 'elsewhere'] as const).flatMap((home) => [local, hosted].flatMap((model) => {
        const s = brainStatement({ home, model, telegram });
        return [...s.keeps, ...s.leaves].map((l) => l.text).concat(s.nothingLeaves ?? []);
      }))),
    ];
    for (const text of everything) expect(text).not.toMatch(/NUC|Mac|server/i);
  });

  it('points moving her at import-userdata and attempts no move itself', () => {
    expect(MOVING_COPY).toContain('import-userdata');
  });
});

describe('the local model (NAV-153)', () => {
  it('ships one default, the same in the registry and the settings', () => {
    expect(DEFAULTS.ollamaModel).toBe(ollamaDefault());
    expect(PREVIOUS_OLLAMA_DEFAULTS).not.toContain(ollamaDefault());
  });

  it('compares versions by number, not by string', () => {
    expect(compareVersions('0.9.0', '0.40.2')).toBeLessThan(0);
    expect(compareVersions('0.40.2', '0.40.2')).toBe(0);
    expect(compareVersions('v0.41.0-rc1', '0.40.2')).toBeGreaterThan(0);
    expect(compareVersions('1.0', '0.40.2')).toBeGreaterThan(0);
  });

  it('says plainly when Ollama is older than the one the bake-off ran on', () => {
    const note = ollamaVersionNote('0.31.1');
    expect(note).toContain('0.31.1');
    expect(note).toContain(BAKEOFF_OLLAMA_VERSION);
    expect(note).toMatch(/Update it/);
  });

  it('says nothing for the same or a newer server, or one that does not say', () => {
    expect(ollamaVersionNote(BAKEOFF_OLLAMA_VERSION)).toBeNull();
    expect(ollamaVersionNote('0.50.0')).toBeNull();
    expect(ollamaVersionNote(null)).toBeNull();
    expect(ollamaVersionNote('')).toBeNull();
    expect(ollamaVersionNote('unknown')).toBeNull();
  });

  it('suggests the new default beside a stored old one, without changing it', () => {
    const line = ollamaModelSuggestion(PREVIOUS_OLLAMA_DEFAULTS[0] ?? '');
    expect(line).toContain(`ollama pull ${ollamaDefault()}`);
    expect(line?.split('\n')).toHaveLength(1);
  });

  it('suggests nothing for the current default or a model the user chose', () => {
    expect(ollamaModelSuggestion(ollamaDefault())).toBeNull();
    expect(ollamaModelSuggestion('qwen2.5:7b-instruct')).toBeNull();
    expect(ollamaModelSuggestion('')).toBeNull();
  });
});

describe('keyLabel', () => {
  it('writes the default summon key the way a Mac menu does', () => {
    expect(keyLabel(DEFAULTS.hotkey)).toBe('⇧⌘N');
  });

  it('keeps a named key readable', () => {
    expect(keyLabel('Control+Alt+Space')).toBe('⌃⌥ Space');
    expect(keyLabel('CommandOrControl+k')).toBe('⌘K');
  });
});
