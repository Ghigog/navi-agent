/**
 * Settings shape and defaults. Pure data and pure functions only — no Electron imports — so
 * this is testable without a running app.
 */

import { DEFAULT_VOICE, VOICE_CHOICES } from './voices.js';
import { PROVIDERS, type ProviderEntry, type ProviderId } from './providers.js';
import { coerceMcpConfig, type McpServerConfig } from '../core/mcp/config.js';

/** Her one key: which modifier, tapped on its own, opens her (`talkKey`). */
export const TALK_KEYS = ['rightOption', 'rightCommand', 'fn', 'off'] as const;
export type TalkKey = (typeof TALK_KEYS)[number];

export interface Settings {
  /** Ollama is the daily driver and the core path must work offline (ADR 0001). */
  provider: ProviderId;
  ollamaBaseUrl: string;
  ollamaModel: string;
  /** The context window asked of Ollama, in tokens (`num_ctx`). Overflow is cut from the top. */
  ollamaContext: number;
  /** How long Ollama keeps the model loaded after a request, as a duration: "30m", "2h", "-1m" for good. */
  ollamaKeepAlive: string;
  /** Optional cloud on-ramp. Never a dependency. */
  openaiApiKey: string;
  openaiModel: string;
  anthropicApiKey: string;
  anthropicModel: string;
  groqApiKey: string;
  groqModel: string;

  /**
   * Where navi-core lives (ADR 0002 §3): a ws:// address. The default is this machine's own
   * core; point it at the NUC or any server to make the fairy theirs.
   */
  coreUrl: string;
  /** The token the core's handshake wants. Stays in the main process, like the API key. */
  coreToken: string;
  /**
   * The Navi app on the phone may reach her own core here, over Tailscale (ADR 0003). Read when
   * she starts. Only means anything while she lives on this computer.
   */
  phoneAccess: boolean;
  /** The token the phone's app is given. Made once, kept, and never sent to the settings window. */
  phoneToken: string;
  /**
   * The ways her memory leaves this computer that the person has read, comma-separated ids
   * (`shared/brain.ts`). A new way out is announced once, then recorded here (NAV-165).
   */
  seenLeaves: string;

  /**
   * Model for the sentiment classification call (emotions.md §4.4). Empty means "use whatever
   * model this turn is using" — a separate small one is faster, since it runs before every
   * reply, but it must not be a second thing to configure before Navi works at all.
   *
   * This is also where NAV-98's `local_thinking_model` / `cloud_thinking_model` question lands.
   * Those keys were half of a two-tier design NAV-59 had already collapsed: one model per
   * provider is the whole story for replies, and the only genuine second model is this one,
   * which does a different job rather than the same job better. They are not carried across.
   */
  sentimentModel: string;

  personality: string;
  /** The user's own standing instructions. Renders into prompt Layer 4, fenced. */
  systemPrompt: string;

  /** Global summon hotkey. Shift+Cmd+N is the one that reliably registers on macOS (ADR 0001). */
  hotkey: string;

  /** Frames per second while nothing is happening. See renderer/loop.ts. */
  idleFps: number;
  /** Frames per second while Navi is speaking, thinking or being interacted with. */
  activeFps: number;

  /**
   * Whether she speaks her replies (NAV-104). Off by default, and that is a judgement rather
   * than caution: piper is a Python module the user may not have, and a companion whose first
   * act on first launch is to talk out loud at you has made a decision that was yours.
   */
  voiceOutput: boolean;
  /** Whether she listens at all: the microphone opens with her pill, and holding her key talks. */
  voiceInput: boolean;

  /**
   * Her one key (Nico, 11 Dec 2026): a modifier on its own, tapped twice to open the pill, where
   * you type, talk, or both; tapped then held to talk until you let go
   * (`shared/tap-gesture.ts`). It replaces the separate talk key. Watched by the native helper,
   * because Electron's global shortcuts cannot see a modifier alone or any key coming up.
   * `hotkey` still opens the same pill, for a keyboard that has no right Option.
   */
  talkKey: TalkKey;
  /**
   * Listen with the Mac's own microphone rather than whatever macOS has chosen. On by default:
   * AirPods' microphone puts them in call mode, which makes everything they play sound thin.
   */
  builtInMic: boolean;
  /** Which of `shared/voices.ts`' voices she speaks in. */
  voice: string;
  /** 1.0 is the voice's own pace; 1.5 is half again as fast. */
  voiceSpeed: number;
  /** Whisper model, by filename in `bin`. */
  speechModel: string;

  /**
   * Whether first run has been completed (NAV-92).
   *
   * A flag rather than an inference from "is anything configured", because the two questions
   * differ: a user who read the guide, chose the local path and has not started Ollama yet has
   * finished onboarding and still has nothing configured. Inferring would put the window back
   * in their face every launch until they complied.
   */
  onboarded: boolean;

  /**
   * Applications Navi is allowed to act in, comma-separated (NAV-91).
   *
   * Empty by default, which denies everything: the allowlist is the gate's only source of yes,
   * and a default that allowed anything would be a gate that opened itself. `DENIED_APPS` is
   * not user-editable and overrides anything named here.
   */
  allowedApps: string;

  /**
   * The Mac's own apps macOS let her use when they connected them on the Actions page,
   * comma-separated: Mail, Calendar, Contacts, Messages (`shared/mac-connector.ts`). Empty is not
   * connected. Her mail, calendar and iMessage tools are offered only for the apps named here.
   */
  macApps: string;

  /** Global shortcut that cancels whatever she is doing, immediately. Nothing stays stopped. */
  killHotkey: string;

  /**
   * The one-click pause for backlog.md section 5 — unprompted presence (NAV-113). Stops calendar
   * reads, the activity signal, and any judgement call at once. Off by default alongside
   * everything it pauses (NAV-97): turning presence on at all is opt-in, and turning it back off
   * has to be one switch a user annoyed with her can reach for, not four.
   */
  ambientPaused: boolean;

  // Noticing which app is in front, and speaking up about things of their own life in a window's
  // title, were settings (`noticeActivity`, `noticePersonal`). They are part of her now, always
  // on, with no switch (Nico, 9 Dec 2026): `ambientPaused` and quiet hours are what silence her.

  /**
   * "Vision", the one switch Settings shows for her eyes. Off withholds the screen tools
   * from her entirely; on lets her look when asked, once macOS allows it. On by default: macOS's
   * own permission is the real gate, and she asks for it in conversation.
   */
  seeScreen: boolean;

  /**
   * Experiment (16 Dec 2026, `agent/claude-hands.ts`): she is offered `ask_claude`, which hands one
   * job on the Mac to Claude Code through her own tools and gate. Off by default: with it off she
   * is offered nothing new and her turns are as they were. Her own turns stay on her local model.
   */
  claudeHands: boolean;
  /** The Claude model a handed job runs on. */
  claudeHandsModel: string;

  /**
   * Whether she may move the pointer: touching back, as a nuzzle, a push or a hit, when her stance
   * reaches for their hand (emotions.md §14, `shared/nuzzle.ts`). On by default.
   * Settings calls the switch "Touch".
   */
  nuzzle: boolean;

  /**
   * Quiet hours for section 5's remarks, in minutes since local midnight (`shared/interruption.ts`
   * reads them the same way it already reads everything else). Equal values mean no quiet hours —
   * `inQuietHours` already treats that as disabled, so there is nothing new to coerce here beyond
   * the range.
   */
  quietHoursStart: number;
  quietHoursEnd: number;

  /** How long after the user last touched a surface it still counts as the active one (EPIC-8). Whole minutes, 1 to 240. */
  presenceActiveWindowMinutes: number;

  /**
   * MCP servers navi-core connects to at startup (EPIC-6). Edited in settings.json for now; the
   * settings window lists them with their status. Env and headers can hold tokens, so they never
   * reach the window (see `view`).
   */
  mcpServers: McpServerConfig[];
}

export const DEFAULTS: Settings = {
  provider: 'ollama',
  ollamaBaseUrl: 'http://localhost:11434',
  ollamaModel: 'gemma4:e2b-it-q4_K_M',
  ollamaContext: 8192,
  ollamaKeepAlive: '30m',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini',
  anthropicApiKey: '',
  anthropicModel: 'claude-sonnet-5-5',
  groqApiKey: '',
  groqModel: 'openai/gpt-oss-120b',
  coreUrl: 'ws://127.0.0.1:7420',
  coreToken: '',
  phoneAccess: false,
  phoneToken: '',
  seenLeaves: '',
  sentimentModel: '',
  personality: '',
  systemPrompt: '',
  hotkey: 'Shift+Command+N',
  idleFps: 30,
  activeFps: 60,
  voiceOutput: false,
  voiceInput: false,
  talkKey: 'rightOption',
  builtInMic: true,
  voice: DEFAULT_VOICE,
  voiceSpeed: 1,
  speechModel: 'ggml-base.en.bin',
  onboarded: false,
  allowedApps: '',
  macApps: '',
  killHotkey: 'Shift+Command+Escape',
  ambientPaused: false,
  seeScreen: true,
  claudeHands: false,
  claudeHandsModel: 'claude-sonnet-5-5',
  nuzzle: true,
  quietHoursStart: 0,
  quietHoursEnd: 0,
  presenceActiveWindowMinutes: 10,
  mcpServers: [],
};

/**
 * Frame rates the loop will accept. The ceiling is not a preference: ADR 0001's idle CPU result
 * passed its bar with little room, so an unbounded number here is a way to fail that bar from
 * the settings window. The floor stops a zero freezing the fairy mid-hover.
 */
export const FPS_MIN = 1;
export const FPS_MAX = 120;

/** Speech rate bounds. Below the floor she is unbearable; above the ceiling, unintelligible. */
export const SPEED_MIN = 0.5;
export const SPEED_MAX = 2;

/** Context window bounds. Below the floor her own prompt does not fit; the ceiling catches a typo. */
export const CONTEXT_MIN = 2048;
export const CONTEXT_MAX = 131072;

/** What Ollama parses as a duration: numbers with units, or a bare 0. "30" alone is refused. */
export const isKeepAlive = (value: string): boolean => /^(0|-?(\d+(\.\d+)?(ms|s|m|h))+)$/.test(value);

/** A core address is a ws:// URL with a host. Anything else is not somewhere a socket can go. */
export const isCoreUrl = (value: string): boolean => {
  if (!/^ws:\/\//i.test(value)) return false;
  try {
    return new URL(value).hostname !== '';
  } catch {
    return false;
  }
};

const fps = (value: number, fallback: number): number =>
  Number.isFinite(value) ? Math.min(FPS_MAX, Math.max(FPS_MIN, Math.round(value))) : fallback;

/** Minutes since local midnight. A wall-clock time, not a duration, so it wraps rather than clamps. */
const MINUTES_PER_DAY = 24 * 60;
const minuteOfDay = (value: number, fallback: number): number =>
  Number.isFinite(value) ? ((Math.round(value) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY : fallback;

/**
 * Merges stored settings over the defaults, dropping unknown keys and keys whose stored type no
 * longer matches. A settings file written by an older build should degrade to defaults rather
 * than propagate a value the rest of the app will misread.
 *
 * It is also the validator for anything the settings window sends back, so the checks below are
 * on values a person can type: an unknown provider name, a frame rate outside what the loop
 * will honour, a URL with a space on the end of it.
 */
export function coerce(stored: unknown): Settings {
  const out: Settings = { ...DEFAULTS };
  if (stored === null || typeof stored !== 'object') return out;

  for (const [key, value] of Object.entries(stored)) {
    if (!(key in DEFAULTS)) continue;
    const k = key as keyof Settings;
    if (typeof value !== typeof DEFAULTS[k]) continue;
    // Safe: the typeof check above establishes the value matches this key's type.
    (out as unknown as Record<string, unknown>)[k] = typeof value === 'string' ? value.trim() : value;
  }

  // typeof is not enough for these: 'banana' is as much a string as 'ollama' is, and the
  // provider seam would quietly fall through to Ollama rather than say so.
  if (!PROVIDERS.some((p) => p.id === out.provider)) out.provider = DEFAULTS.provider;
  if (!isCoreUrl(out.coreUrl)) out.coreUrl = DEFAULTS.coreUrl;
  out.ollamaContext = Number.isFinite(out.ollamaContext)
    ? Math.min(CONTEXT_MAX, Math.max(CONTEXT_MIN, Math.round(out.ollamaContext)))
    : DEFAULTS.ollamaContext;
  if (!isKeepAlive(out.ollamaKeepAlive)) out.ollamaKeepAlive = DEFAULTS.ollamaKeepAlive;
  out.idleFps = fps(out.idleFps, DEFAULTS.idleFps);
  out.activeFps = fps(out.activeFps, DEFAULTS.activeFps);
  // A zero here divides into piper's length_scale; a negative one reverses nothing and confuses
  // everything. Bounded to a range a person would actually want to listen to.
  out.voiceSpeed = Number.isFinite(out.voiceSpeed)
    ? Math.min(SPEED_MAX, Math.max(SPEED_MIN, out.voiceSpeed))
    : DEFAULTS.voiceSpeed;

  if (!VOICE_CHOICES.some((v) => v.id === out.voice)) out.voice = DEFAULT_VOICE;
  if (!TALK_KEYS.includes(out.talkKey)) out.talkKey = DEFAULTS.talkKey;


  out.mcpServers = coerceMcpConfig(out.mcpServers);
  out.quietHoursStart = minuteOfDay(out.quietHoursStart, DEFAULTS.quietHoursStart);
  out.quietHoursEnd = minuteOfDay(out.quietHoursEnd, DEFAULTS.quietHoursEnd);
  out.presenceActiveWindowMinutes = Number.isFinite(out.presenceActiveWindowMinutes)
    ? Math.min(240, Math.max(1, Math.round(out.presenceActiveWindowMinutes)))
    : DEFAULTS.presenceActiveWindowMinutes;

  return out;
}

/**
 * Whether backlog.md section 5 — the calendar sync, the activity signal, and any judgement call
 * they feed — may read or call anything at all right now. The one-click pause (NAV-113): a
 * caller checks this alongside its own "is there anything connected" state, the same way
 * `main/calendar-sync.ts`'s `enabled` already combines a connection check with whatever this
 * becomes.
 */
export function ambientEnabled(settings: Settings): boolean {
  return !settings.ambientPaused;
}

/**
 * Applies a patch from the settings window on top of what is stored.
 *
 * Only keys the patch actually carries are touched, which is what lets the settings window
 * leave the API key alone: it never receives one, so it never sends one back, and a save from
 * a window that cannot see the key cannot erase it. A value of the wrong type keeps the stored
 * one rather than resetting to the default — a bad edit should cost the edit, not the setting.
 */
export function applyUpdate(current: Settings, patch: unknown): Settings {
  const merged: Record<string, unknown> = { ...current };
  if (patch !== null && typeof patch === 'object') {
    for (const [key, value] of Object.entries(patch)) {
      if (!(key in DEFAULTS)) continue;
      if (typeof value !== typeof DEFAULTS[key as keyof Settings]) continue;
      // A mistyped address or duration costs the edit, not the working one.
      if (key === 'coreUrl' && !isCoreUrl((value as string).trim())) continue;
      if (key === 'ollamaKeepAlive' && !isKeepAlive((value as string).trim())) continue;
      merged[key] = value;
    }
  }
  return coerce(merged);
}

/**
 * Settings as the settings window is allowed to see them.
 *
 * The API key stays in the main process (NAV-81: route nothing derived from settings to the
 * renderer unredacted). The window is told whether one is set, which is all it needs to render
 * the field, and it edits the key by sending a new one — never by echoing back the old one.
 */
export interface SettingsView {
  settings: Settings;
  /** Per provider with a key setting: whether one is saved. */
  hasApiKey: Partial<Record<ProviderId, boolean>>;
  hasCoreToken: boolean;
}

export function view(settings: Settings, providers: readonly ProviderEntry[] = PROVIDERS): SettingsView {
  const blanked: Record<string, unknown> = {};
  const hasApiKey: Record<string, boolean> = {};
  for (const p of providers) {
    if (!p.keySetting) continue;
    blanked[p.keySetting] = '';
    hasApiKey[p.id] = settings[p.keySetting] !== '';
  }
  return {
    settings: {
      ...settings,
      ...blanked,
      coreToken: '',
      phoneToken: '',
      mcpServers: settings.mcpServers.map((s) => ({ ...s, env: {}, headers: {} })),
    },
    hasApiKey: hasApiKey as SettingsView['hasApiKey'],
    hasCoreToken: settings.coreToken !== '',
  };
}
