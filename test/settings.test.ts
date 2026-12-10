import { describe, expect, it } from 'vitest';
import {
  ambientEnabled,
  applyUpdate,
  coerce,
  CONTEXT_MAX,
  CONTEXT_MIN,
  DEFAULTS,
  FPS_MAX,
  FPS_MIN,
  SPEED_MAX,
  SPEED_MIN,
  view,
} from '../src/shared/settings.js';
import { cloudProviderToSelect, hasApiKey, providerById, PROVIDERS, type ProviderEntry } from '../src/shared/providers.js';

describe('coerce', () => {
  it('returns defaults for junk', () => {
    expect(coerce(null)).toEqual(DEFAULTS);
    expect(coerce('nonsense')).toEqual(DEFAULTS);
    expect(coerce(42)).toEqual(DEFAULTS);
  });

  it('keeps stored values that match the expected type', () => {
    expect(coerce({ ollamaModel: 'gemma4:e4b' }).ollamaModel).toBe('gemma4:e4b');
  });

  it('drops keys the current build does not know about', () => {
    const out = coerce({ enablePushToTalk: true }) as unknown as Record<string, unknown>;
    expect(out['enablePushToTalk']).toBeUndefined();
  });

  it('falls back to the default when a stored value has the wrong type', () => {
    // A settings file from an older build should degrade, not propagate a value the rest of
    // the app will misread.
    expect(coerce({ idleFps: 'fast' }).idleFps).toBe(DEFAULTS.idleFps);
  });

  it('does not mutate DEFAULTS', () => {
    coerce({ personality: 'Annoying' });
    expect(DEFAULTS.personality).toBe('');
  });
});

describe('coerce, as the validator for what the settings window sends back', () => {
  it('rejects a provider name the seam does not know', () => {
    // typeof is not enough here: 'banana' is as much a string as 'ollama', and createProvider
    // would quietly fall through to Ollama rather than say anything.
    expect(coerce({ provider: 'banana' }).provider).toBe(DEFAULTS.provider);
    expect(coerce({ provider: 'openai' }).provider).toBe('openai');
  });

  it('bounds the frame rates', () => {
    // ADR 0001's idle CPU result passed with little room. An unbounded number here is a way to
    // fail that bar from the settings window.
    expect(coerce({ idleFps: 9000 }).idleFps).toBe(FPS_MAX);
    expect(coerce({ idleFps: 0 }).idleFps).toBe(FPS_MIN);
    expect(coerce({ activeFps: -5 }).activeFps).toBe(FPS_MIN);
    expect(coerce({ idleFps: 24.6 }).idleFps).toBe(25);
    expect(coerce({ idleFps: Number.NaN }).idleFps).toBe(DEFAULTS.idleFps);
  });

  it('trims a pasted value', () => {
    // A trailing space on a URL is not a different server, it is a broken one.
    expect(coerce({ ollamaBaseUrl: '  http://localhost:11434 ' }).ollamaBaseUrl).toBe('http://localhost:11434');
  });
});

describe('applyUpdate', () => {
  const stored = { ...DEFAULTS, openaiApiKey: 'sk-secret', ollamaModel: 'gemma4:e4b' };

  it('changes only what the patch carries', () => {
    const next = applyUpdate(stored, { personality: 'Impatient' });
    expect(next.personality).toBe('Impatient');
    expect(next.ollamaModel).toBe('gemma4:e4b');
  });

  it('leaves a key a window that never saw one cannot name', () => {
    // The settings window is not sent the API key, so it never sends one back. A save from it
    // must not therefore erase one.
    expect(applyUpdate(stored, { provider: 'openai' }).openaiApiKey).toBe('sk-secret');
  });

  it('clears the key when the patch asks for it explicitly', () => {
    expect(applyUpdate(stored, { openaiApiKey: '' }).openaiApiKey).toBe('');
  });

  it('keeps the stored value when a patched one is the wrong type', () => {
    // A bad edit should cost the edit, not the setting.
    expect(applyUpdate(stored, { ollamaModel: 42 }).ollamaModel).toBe('gemma4:e4b');
  });

  it('ignores junk instead of wiping everything', () => {
    expect(applyUpdate(stored, null)).toEqual(stored);
    expect(applyUpdate(stored, 'nonsense')).toEqual(stored);
    expect(applyUpdate(stored, { nonsense: true })).toEqual(stored);
  });

  it('validates the patch, not just the stored file', () => {
    expect(applyUpdate(stored, { idleFps: 9000 }).idleFps).toBe(FPS_MAX);
    expect(applyUpdate(stored, { provider: 'banana' }).provider).toBe(DEFAULTS.provider);
  });
});

describe('Ollama context and keep-alive (NAV-146)', () => {
  it('defaults to 8192 tokens, kept loaded for thirty minutes', () => {
    expect(coerce({})).toMatchObject({ ollamaContext: 8192, ollamaKeepAlive: '30m' });
  });

  it('keeps the context window a whole number inside its bounds', () => {
    expect(coerce({ ollamaContext: 16384 }).ollamaContext).toBe(16384);
    expect(coerce({ ollamaContext: 4096.6 }).ollamaContext).toBe(4097);
    expect(coerce({ ollamaContext: 0 }).ollamaContext).toBe(CONTEXT_MIN);
    expect(coerce({ ollamaContext: 1e9 }).ollamaContext).toBe(CONTEXT_MAX);
    expect(coerce({ ollamaContext: Number.NaN }).ollamaContext).toBe(DEFAULTS.ollamaContext);
    expect(coerce({ ollamaContext: '16384' }).ollamaContext).toBe(DEFAULTS.ollamaContext);
  });

  it.each(['0', '45s', '1h30m', '1.5h', '-1m', ' 2h '])('keeps the duration "%s"', (value) => {
    expect(coerce({ ollamaKeepAlive: value }).ollamaKeepAlive).toBe(value.trim());
  });

  it.each(['', '30', '-1', 'forever', '30 m'])('falls back from "%s", which Ollama would refuse', (value) => {
    expect(coerce({ ollamaKeepAlive: value }).ollamaKeepAlive).toBe(DEFAULTS.ollamaKeepAlive);
  });

  it('keeps the previous duration when a patched one is mistyped', () => {
    const stored = { ...DEFAULTS, ollamaKeepAlive: '2h' };
    expect(applyUpdate(stored, { ollamaKeepAlive: '30' }).ollamaKeepAlive).toBe('2h');
    expect(applyUpdate(stored, { ollamaKeepAlive: ' 5m ' }).ollamaKeepAlive).toBe('5m');
  });
});

describe('core address and token', () => {
  const stored = { ...DEFAULTS, coreUrl: 'ws://nuc:7420', coreToken: 'tok-secret' };

  it('defaults to the local core with no token when nothing is stored', () => {
    const s = coerce({ provider: 'ollama' });
    expect(s.coreUrl).toBe('ws://127.0.0.1:7420');
    expect(s.coreToken).toBe('');
  });

  it('falls back to the default for a stored address that is not ws://', () => {
    expect(coerce({ coreUrl: 'http://nuc:7420' }).coreUrl).toBe(DEFAULTS.coreUrl);
    expect(coerce({ coreUrl: 'ws://' }).coreUrl).toBe(DEFAULTS.coreUrl);
  });

  it('keeps the previous address when a patch is not a ws:// URL or not a string', () => {
    expect(applyUpdate(stored, { coreUrl: 'http://nuc:7420' }).coreUrl).toBe('ws://nuc:7420');
    expect(applyUpdate(stored, { coreUrl: 42 }).coreUrl).toBe('ws://nuc:7420');
    expect(applyUpdate(stored, { coreUrl: ' ws://other:7420 ' }).coreUrl).toBe('ws://other:7420');
  });

  it('masks the token in the view and says whether one is set', () => {
    const v = view(stored);
    expect(v.settings.coreToken).toBe('');
    expect(JSON.stringify(v)).not.toContain('tok-secret');
    expect(v.hasCoreToken).toBe(true);
    expect(view({ ...DEFAULTS }).hasCoreToken).toBe(false);
  });

  it('never puts the phone token in the view', () => {
    const v = view({ ...DEFAULTS, phoneAccess: true, phoneToken: 'phone-secret' });
    expect(v.settings.phoneToken).toBe('');
    expect(v.settings.phoneAccess).toBe(true);
    expect(JSON.stringify(v)).not.toContain('phone-secret');
  });

  it('leaves the token alone when a patch does not carry one', () => {
    expect(applyUpdate(stored, { coreUrl: 'ws://x:1' }).coreToken).toBe('tok-secret');
  });
});

describe('view', () => {
  it('never carries the key to the renderer', () => {
    // NAV-81: nothing derived from settings reaches a renderer with a credential in it.
    const v = view({ ...DEFAULTS, openaiApiKey: 'sk-secret' });
    expect(v.settings.openaiApiKey).toBe('');
    expect(JSON.stringify(v)).not.toContain('sk-secret');
  });

  it('still says whether one is set, which is what the field needs', () => {
    expect(view({ ...DEFAULTS, openaiApiKey: 'sk-secret' }).hasApiKey.openai).toBe(true);
    expect(view({ ...DEFAULTS }).hasApiKey.openai).toBe(false);
  });

  it('does not mutate what it was given', () => {
    const settings = { ...DEFAULTS, openaiApiKey: 'sk-secret' };
    view(settings);
    expect(settings.openaiApiKey).toBe('sk-secret');
  });
});

describe('voice settings (NAV-104)', () => {
  it('starts silent, in both directions', () => {
    // Neither speaking nor listening on first launch. Both need a binary the user may not have,
    // and a companion whose first act is to talk out loud has made a decision that was theirs.
    expect(DEFAULTS.voiceOutput).toBe(false);
    expect(DEFAULTS.voiceInput).toBe(false);
  });

  it('keeps the speech rate inside a range worth listening to', () => {
    expect(coerce({ voiceSpeed: 12 }).voiceSpeed).toBe(SPEED_MAX);
    expect(coerce({ voiceSpeed: 0.01 }).voiceSpeed).toBe(SPEED_MIN);
    // A zero would divide into piper's length_scale, which is where the clamp actually earns
    // its keep rather than merely being tidy.
    expect(coerce({ voiceSpeed: 0 }).voiceSpeed).toBe(SPEED_MIN);
    expect(coerce({ voiceSpeed: -2 }).voiceSpeed).toBe(SPEED_MIN);
  });

  it('keeps a rate the user actually chose', () => {
    expect(coerce({ voiceSpeed: 1.4 }).voiceSpeed).toBeCloseTo(1.4, 6);
  });

  it('does not carry NAV-98\'s thinking-model keys across', () => {
    const stored = coerce({ local_thinking_model: 'x', cloud_thinking_model: 'y' });
    expect(Object.keys(stored)).not.toContain('local_thinking_model');
    expect(Object.keys(stored)).not.toContain('cloud_thinking_model');
  });
});

describe('presence settings (NAV-113)', () => {
  it('starts off: paused is false, but so is everything it would gate', () => {
    // Not a contradiction — off by default (NAV-97) is what actually stops anything happening,
    // the same way `ambientPaused: false` alone. Noticing is no longer a setting: always on.
    expect(DEFAULTS.ambientPaused).toBe(false);
    expect('noticeActivity' in DEFAULTS).toBe(false);
    expect('noticePersonal' in DEFAULTS).toBe(false);
  });

  it('has no quiet hours by default — equal start and end, which inQuietHours already reads as off', () => {
    expect(DEFAULTS.quietHoursStart).toBe(DEFAULTS.quietHoursEnd);
  });

  it('wraps a quiet-hours minute into a single day rather than propagating an out-of-range one', () => {
    expect(coerce({ quietHoursStart: 1500 }).quietHoursStart).toBe(1500 - 1440);
    expect(coerce({ quietHoursStart: -30 }).quietHoursStart).toBe(1440 - 30);
    expect(coerce({ quietHoursEnd: Number.NaN }).quietHoursEnd).toBe(DEFAULTS.quietHoursEnd);
  });

  it('keeps an ordinary minute-of-day value untouched', () => {
    expect(coerce({ quietHoursStart: 1320 }).quietHoursStart).toBe(1320);
  });

  describe('ambientEnabled', () => {
    it('is true until the pause switch is on', () => {
      expect(ambientEnabled({ ...DEFAULTS, ambientPaused: false })).toBe(true);
      expect(ambientEnabled({ ...DEFAULTS, ambientPaused: true })).toBe(false);
    });
  });
});

describe('mcpServers', () => {
  const server = { name: 'files', transport: 'stdio', command: 'npx', args: ['x'], env: { TOKEN: 'secret' }, enabled: true };

  it('keeps valid servers and drops unusable ones', () => {
    const out = coerce({ mcpServers: [server, { name: 'bad name', transport: 'stdio', command: 'x' }, 7] });
    expect(out.mcpServers.map((s) => s.name)).toEqual(['files']);
    expect(coerce({}).mcpServers).toEqual([]);
  });

  it('never shows env or headers to the settings window', () => {
    const shown = view(coerce({ mcpServers: [server] })).settings.mcpServers[0];
    expect(shown?.env).toEqual({});
  });
});

describe('provider registry', () => {
  it('loads a settings.json written by the current build unchanged', () => {
    const out = coerce({ provider: 'openai', openaiApiKey: 'sk-abc', openaiModel: 'gpt-4o-mini' });
    expect([out.provider, out.openaiApiKey, out.openaiModel]).toEqual(['openai', 'sk-abc', 'gpt-4o-mini']);
  });

  it('falls back to the default provider for an unknown id', () => {
    expect(coerce({ provider: 'banana' }).provider).toBe(DEFAULTS.provider);
  });

  it('keeps a local provider as the default, and every key setting is a real setting', () => {
    expect(providerById(DEFAULTS.provider)?.kind).toBe('local');
    for (const p of PROVIDERS) {
      if ('keySetting' in p) expect(p.keySetting in DEFAULTS).toBe(true);
    }
  });

  it('blanks the key of any registered provider and reports it saved', () => {
    const fake: ProviderEntry = { id: 'fake', label: 'Fake', kind: 'cloud', modelSetting: 'sentimentModel', defaultModel: '', keySetting: 'coreToken' };
    const settings = { ...DEFAULTS, coreToken: 'secret', openaiApiKey: 'sk-x' };
    const v = view(settings, [fake]);
    expect(v.settings.coreToken).toBe('');
    expect((v.hasApiKey as Record<string, boolean>)['fake']).toBe(true);
    expect(hasApiKey(settings, 'fake', [fake])).toBe(true);
    expect(view(settings).settings.openaiApiKey).toBe('');
  });
});

describe('cloudProviderToSelect (NAV-119 settings)', () => {
  it('keeps the configured cloud vendor', () => {
    expect(cloudProviderToSelect('openai', {})).toBe('openai');
  });
  it('falls back to the first cloud vendor with a saved key', () => {
    expect(cloudProviderToSelect('ollama', { openai: true })).toBe('openai');
  });
  it('selects nothing without a configured vendor or a key', () => {
    expect(cloudProviderToSelect('ollama', { openai: false })).toBeUndefined();
  });
});

describe('presenceActiveWindowMinutes (EPIC-8)', () => {
  it('defaults to 10 when absent or not a number', () => {
    expect(coerce({}).presenceActiveWindowMinutes).toBe(10);
    expect(coerce({ presenceActiveWindowMinutes: 'ten' }).presenceActiveWindowMinutes).toBe(10);
  });
  it('clamps to a whole number from 1 to 240', () => {
    expect(coerce({ presenceActiveWindowMinutes: 0 }).presenceActiveWindowMinutes).toBe(1);
    expect(coerce({ presenceActiveWindowMinutes: 9999 }).presenceActiveWindowMinutes).toBe(240);
    expect(coerce({ presenceActiveWindowMinutes: 7.6 }).presenceActiveWindowMinutes).toBe(8);
  });
});
