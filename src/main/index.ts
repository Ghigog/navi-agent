/**
 * Main process entry.
 *
 * The desktop is a surface of navi-core (docs/adr/0002-core-and-surfaces.md): the brain runs in
 * core, here on loopback or on the NUC, and this process renders its event stream and hosts the
 * tools only this machine can run.
 *
 * This file is wiring and nothing else. Which core is `local-core.ts`, the socket is
 * `core-link.ts`, what an event does on screen is `surface-events.ts`, the routed tools are
 * `tool-host.ts`; what a setting may be is `shared/settings.ts`; what the windows are is
 * `overlay.ts`, `chat-window.ts` and `settings-window.ts`. Keep decisions out of here.
 */

import type { Ability } from '../shared/abilities.js';
import { brainChoicePatch, brainHome, modelInfoOf, type BrainCheckResult, type BrainFacts, type ModelInfo } from '../shared/brain.js';
import { app, clipboard, globalShortcut, ipcMain, type IpcMainInvokeEvent, Menu, nativeImage, powerMonitor, screen, shell, systemPreferences, Tray, BrowserWindow } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { open, unlink, writeFile } from 'node:fs/promises';
import { encodeWav, WAV_HEADER_BYTES, wavDurationMs } from '../shared/wav.js';
import { cpus, homedir, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { createOverlay } from './overlay.js';
import { createChatWindow, type ChatWindow } from './chat-window.js';
import { asSpeechGlass } from '../shared/geometry.js';
import { createBubbleWindow, type BubbleWindow } from './bubble-window.js';
import { fairyMenuTemplate, registerQuit } from './quit.js';
import { createSettingsWindow, type SettingsWindow } from './settings-window.js';
import { createSettingsPanel, type SettingsPanel } from './settings-panel.js';
import { needsFrom, PAGE_PIECE, triforceLevels, type Piece, type TriforceLevels } from '../shared/triforce.js';
import { bundleOf, forgetOnFreshInstall } from './fresh-install.js';
import { createOnboardingWindow, type OnboardingWindow } from './onboarding-window.js';
import { helperAccessibilityStatus, ollamaModels, ollamaReachable, ollamaVersion, permissions, request } from './permissions.js';
import { keyLabel, mindReady, type OnboardingState, type PermissionKind } from '../shared/onboarding.js';
import { hasApiKey, PROVIDERS } from '../shared/providers.js';
import { attachClickThrough, type ClickThrough } from './click-through.js';
import { touchFromSteering } from '../shared/touch.js';
import { attachTouch, createStanceHold, STARTLE_MS, type StanceHold, type TouchSense } from './touch.js';
import type { FollowStance } from './follow.js';
import type { TouchSignal } from '../shared/touch.js';
import { inPieces, mayReach, MEET_PX, NO_REACHES, reachFor, reachPx, type ReachState } from '../shared/nuzzle.js';
import { createCursorSource, type CursorSource } from './cursor.js';
import { createFollow, whole, type Follow } from './follow.js';
import { createGuidance, type Guidance } from './guidance.js';
import { createCoreLink, probe, SURFACE_ID, type CoreLink, type LinkState } from './core-link.js';
import { resolveCore, type ResolvedCore } from './local-core.js';
import { tailscaleAddress } from '../core/bind.js';
import { createResumeStore } from './resume-store.js';
import { createToolHost, type Capability } from './tool-host.js';
import { createWebCheck } from './web-check.js';
import { createWebTools, SEARCH_WEB, SEARCH_WEB_QUIET } from '../agent/web.js';
import { createPermissionTool } from '../agent/permission.js';
import { createSettingsHintTool } from '../agent/settings-hint.js';
import { createRanker } from '../agent/rank.js';
import { createMindSetup } from './mind-setup.js';
import { scopePlan, setupAction, setupOffer, setupPlan, voiceAction, voiceOffer } from '../shared/mind-setup.js';
import { createSurfaceEvents, type SurfaceEvents } from './surface-events.js';
import { load, save } from './settings-store.js';
import { randomBytes } from 'node:crypto';
import { createCalendarConnection } from './calendar-connection.js';
import { createCalendarTokenStore } from './calendar-store.js';
import { createCalendarSync, type CalendarSync } from './calendar-sync.js';
import { clear as clearCalendarCache, load as loadCalendarCache, save as saveCalendarCache } from './calendar-cache-store.js';
import { clear as clearLeaveBy, load as loadLeaveBy, save as saveLeaveBy } from './leave-by-store.js';
import { leaveByMessage, reconcileLeaveByNotes } from '../shared/leave-by.js';
import type { DecisionEntry, OutcomeLog } from '../shared/outcome-log.js';
import type { CallFrame, RemarkFrame, WakeArgs } from '../shared/protocol.js';
import { createReminders, type Reminders } from './reminders.js';
import { createGate, type Gate } from './gate.js';
import { createActivitySignal, type ActivitySignal } from './activity-signal.js';
import { createNotificationWatch } from './notifications.js';
import { createIconLooks } from './icon-looks.js';
import { mkdirSync, readFileSync } from 'node:fs';
import { createAttention, type AttentionSignal } from './attention.js';
import { DENIED_APPS } from '../shared/policy.js';
import { findJumpCommand } from './chat-jump.js';
import { createChatRoutes, type ChatRoutes } from './chat-routes.js';
import { describeRoute, replayable, routeFrom, routeToKeep } from '../agent/show-me.js';
import type { ShownStep } from '../shared/ui-protocol.js';
import { factsFor, quietHoursFrom } from '../shared/interruption.js';
import { recordActivity, type ActivityLogEntry, type AmbientSnapshot, type JudgementLogEntry } from '../shared/ambient-log.js';
import { judgementProvider } from '../agent/judgement.js';
import { createScreenTools, type ScreenReader } from '../agent/screen.js';
import { createGuidanceTool } from '../agent/guidance.js';
import { createUiTools } from '../agent/ui.js';
import { createAppTools, openChatChain, type AppPort, type ChatChoice } from '../agent/apps.js';
import type { Tool, ToolResult } from '../agent/tools.js';
import { createFileTools } from '../agent/files.js';
import { createMacFiles } from './files.js';
import { bringAppForward, createMacApps } from './apps.js';
import { createMacTools } from '../agent/mac-tools.js';
import { createMacConnector } from './mac-connector.js';
import { allowedMacApps, MAC_APPS, MAC_CAPABILITY, macCapabilities, macStatusLine } from '../shared/mac-connector.js';
import { createScreenPort, createScreenReader } from './screen.js';
import { recordingReader } from '../agent/screen-recording.js';
import { createChatPicks } from './chat-picks.js';
import { startHelper, type HelperHandle, type WatchedKey } from './helper.js';
import { cpuTimesOf, createStrain, type Strain } from './strain.js';
import { modelIsLocal } from '../shared/fatigue.js';
import { createTapGesture } from '../shared/tap-gesture.js';
import { dismissCursorMarker, showCursorMarker } from './marker.js';
import type { Diagnostic } from '../core/stores/diagnostics-store.js';
import { classifyHere, createDiagnosticsHub, type DiagnosticsHub } from './diagnostics.js';
import { stateEvent, type FailureKind } from '../shared/failures.js';
import { createSpeaker, createTranscriber, type Speaker } from './voice.js';
import { createPlayer, createRunner, speakerPaths, voiceInstalled, voiceReady, whisperPaths } from './exec.js';
import { babble, BABBLE_RATE, noise, voiceMood, type Noise } from '../shared/babble.js';
import { isBabble } from '../shared/voices.js';
import { feelingsGuide } from '../shared/feelings-view.js';
import { createSensesLog, noticeLines, sightLine, touchLine, type SenseEntry } from '../shared/senses-log.js';
import { describe, NEW_NAVI, paceFor, settleRadius, tintFor, type EmotionState } from '../shared/emotion.js';
import { ambientEnabled, DEFAULTS, view, type Settings } from '../shared/settings.js';
import { hotkeyProblem } from '../shared/hotkey.js';
import { createCrashGuard } from './crash-guard.js';
import { behaviourOf, holdStill } from './stationary.js';
import { joinOverlaySpace, keepInOverlaySpace } from './overlay-space.js';
import { giveKeyboardBack, rememberFrontmost } from './give-back.js';
import { CORE_LOG, DESKTOP_LOG, dataDir, logDir } from '../core/paths.js';
import { carried, carriedText, createHandsTool, handsEnv, handsTools, HANDS_CAPABILITY, runHands, stepJob, stepText, type HandsOutcome } from '../agent/claude-hands.js';
import { runHandsTrial } from './hands-trial.js';
import { createActivityLog, teeConsole } from '../core/activity-log.js';
import { relayRequest, RELAYED_CHANNELS, SETTINGS_CAPABILITY, SETTINGS_TOOL } from '../shared/settings-relay.js';

/** Where both logs go (~/Library/Logs/Navi on a Mac): navi.log is hers, desktop.log this app's. */
const LOG_DIR = logDir();

/** A choice she asked about, kept until their next request settles it. */
let pendingChoice: (ChatChoice & { at: number }) | null = null;
/** How long a choice she asked about waits for its answer. */
const CHOICE_KEEP_MS = 10 * 60_000;
/** How much nearer their words one option must be than the next to count as their pick. */
const CHOICE_MARGIN = 0.03;

/**
 * During a trial, or with NAVI_RECORD_SCREENS=1, every window she reads is kept as JSON in a
 * screens-… folder beside the logs (agent/screen-recording.ts), so the code that acted on it can be
 * replayed in tests. It holds what the windows said, so it stays on this Mac.
 */
function recordScreens(reader: ScreenReader): ScreenReader {
  if (!process.env.NAVI_HANDS_TRIAL && process.env.NAVI_RECORD_SCREENS !== '1') return reader;
  const dir = join(LOG_DIR, `screens-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  let n = 0;
  return recordingReader(reader, (screen) => {
    try {
      mkdirSync(dir, { recursive: true });
      void writeFile(join(dir, `${String(++n).padStart(3, '0')}.json`), JSON.stringify(screen)).catch(() => {});
    } catch { /* a recording that cannot be written is left out */ }
  });
}
// Everything this app prints, kept on disk too; the terminal still shows it.
teeConsole(createActivityLog({ file: join(LOG_DIR, DESKTOP_LOG) }));

// An error nobody caught is logged and shown in Diagnostics, never Electron's modal box: that box
// can open behind her windows and leave the whole app beeping at every click (crash-guard.ts).
const crashGuard = createCrashGuard({
  log: (line) => console.error(line),
  record: (error) => diagnostics?.record('unknown', error),
});
process.on('uncaughtException', (error, origin) => crashGuard(error, origin));
process.on('unhandledRejection', (reason) => crashGuard(reason, 'unhandledRejection'));

/**
 * NAV-108: a Desktop-app OAuth client ID is meant to ship inside the artifact — Google's own docs
 * say so, because PKCE (not a client secret) is what actually protects this client type's token
 * exchange. That is a deliberate, documented decision, recorded here so nobody has to work out
 * later whether it repeats NAV-81's mistake (a live key committed by accident). It does not:
 * NAV-81's key worked on its own; this ID is useless to anyone without a user completing their
 * own consent screen and a loopback exchange on their own machine.
 *
 * Neither value is filled in here, because doing so needs a Google Cloud project that only the
 * project owner can create — that is credentials a coding session cannot supply for itself. Set
 * `GOOGLE_CALENDAR_CLIENT_ID` / `GOOGLE_CALENDAR_CLIENT_SECRET` to connect a real account; until
 * then `calendar:connect` recognises it is unconfigured and does nothing.
 */
const CALENDAR_CLIENT_ID = process.env['GOOGLE_CALENDAR_CLIENT_ID'] ?? '';
const CALENDAR_CLIENT_SECRET = process.env['GOOGLE_CALENDAR_CLIENT_SECRET'] ?? '';
/** Arbitrary fixed loopback port for the OAuth redirect. Local only; never reachable off the machine. */
const CALENDAR_OAUTH_PORT = 53682;

declare const __dirname: string;

let win: BrowserWindow | null = null;
/** High above the middle of each scale (`HIGH_ABOVE`), for a choice code makes for her (`takeOne`). */
const sure = (): { courage: boolean; power: boolean } => ({ courage: (feelingsNow?.courage ?? 0) > 0.5, power: (feelingsNow?.power ?? 0) > 0.5 });
let chat: ChatWindow | null = null;
let bubble: BubbleWindow | null = null;
let settings: SettingsWindow | null = null;
/**
 * Everything that reaches her and what she says back, since the app started, for Settings ›
 * Diagnostics (`shared/senses-log.ts`). Each entry goes straight to an open Settings page.
 */
const senses = createSensesLog({
  onEntry: (entry: SenseEntry) => {
    settings?.send('senses:entry', entry);
    panel?.send('senses:entry', entry);
  },
});
/** One Settings page beside the chat pill, opened from the triforce. */
let panel: SettingsPanel | null = null;
/** Triforce pieces she has pointed the person to (show_settings), until they open that page. */
const askedPieces = new Set<Piece>();
/** Those of them the pill has shown glowing: they go out when it closes. */
const shownPieces = new Set<Piece>();
let onboarding: OnboardingWindow | null = null;
let clickThrough: ClickThrough | null = null;
let touch: TouchSense | null = null;
let stanceHold: StanceHold<FollowStance> | null = null;
/** How she is holding herself toward the cursor right now, and her reaches for it in the last minute. */
let stanceNow: FollowStance | null = null;
let reaches: ReachState = NO_REACHES;
/** The Love Meter, 0 to 1, as her feelings last said. */
let loveNow = 0.5;

/**
 * Touching back (emotions.md §14): holding a stance that reaches for their hand, with it in reach,
 * she goes for the pointer and moves it, as a nuzzle, a push or a hit. The stance is hers; this
 * only carries it out, paced, and with the Touch switch on.
 */
function reachOut(): void {
  const kind = reachFor(stanceNow);
  if (kind === null || !load().nuzzle || !win || win.isDestroyed() || helper === null || follow === null) return;
  const paced = mayReach(reaches, kind, Date.now());
  if (!paced.ok) return;
  const hardest = touch?.recent()[0]?.hardest ?? 0.5;
  const px = reachPx(kind, hardest, loveNow);
  // The pointer moves in the helper's small steps, one after another, as her body carries it. A
  // refusal (a button is down) ends the rest of this one: she never pulls a drag out of their hand.
  let queue: Promise<boolean> = Promise.resolve(true);
  const h = helper;
  const started = follow.reach(kind, px, (dx, dy) => {
    for (const piece of inPieces(dx, dy)) queue = queue.then((ok) => (ok ? h.nudgeCursor(piece.dx, piece.dy) : false));
  });
  if (!started) return;
  reaches = paced.state;
  console.log(`touch: she reached out (${kind}, ${px} px)`);
}
let tray: Tray | null = null;
let cursor: CursorSource | null = null;
/** How long open_app's chat waits for one look at the app's window. */
const CHAT_LOOK_MS = 10_000;
let follow: Follow | null = null;
let guidance: Guidance | null = null;
let speaker: Speaker | null = null;
/** Her feelings as last heard from core: Babble and her sounds take their pitch and pace from them. */
let feelingsNow: TriforceLevels | null = null;
/** Her voice is on and her own voice is here to speak with. Otherwise she is silent and her words show as text. */
const voiceOn = (): boolean => {
  const s = load();
  return s.voiceOutput && voiceReady(s.voice);
};
let diagnostics: DiagnosticsHub | null = null;
/** The socket to core, and which core it is. Both arrive after the windows, once a core is chosen. */
let link: CoreLink | null = null;
/** Waiting for her next finished turn: the hands trial through her (main/hands-trial.ts). */
const doneWaiters: Array<(text: string) => void> = [];
/** Opening, quitting and arranging apps on this Mac; also what tells her which apps are open. */
let appPort: AppPort | null = null;

/**
 * Sends a message to her with where the cursor is, sampled the instant the message is accepted, so
 * a crop is centred where it was when they asked (NAV-99). Which apps are open is not sent: she
 * looks that up with `list_open_apps` when she wants it (10 December 2026).
 */
async function sendToHer(text: string, heard = false): Promise<void> {
  senses.add(heard ? 'heard' : 'user', text);
  const at = cursor?.current() ?? screen.getCursorScreenPoint();
  link?.send(text, { cursor: at });
}
let core: ResolvedCore | null = null;
let coreStopped = false;

/** Ask core for what it holds. Rejects while the link is not live. */
const askCore = <T = unknown>(name: string, args?: unknown): Promise<T> =>
  link ? link.query<T>(name, args) : Promise.reject(new Error('Core is not connected.'));

/** The Settings window's handlers that the phone may ask for too, by channel (shared/settings-relay.ts). */
const relayed = new Map<string, (...args: unknown[]) => unknown>();
/** `ipcMain.handle`, remembering the handlers her Settings on the phone may call. */
function handle(channel: string, fn: (e: IpcMainInvokeEvent, ...args: any[]) => unknown): void {
  ipcMain.handle(channel, fn);
  if (RELAYED_CHANNELS.includes(channel)) relayed.set(channel, (...args) => fn(undefined as unknown as IpcMainInvokeEvent, ...args));
}

/** A setting read or changed from the phone, answered by the same handler as this Mac's window. */
async function answerRelay(call: CallFrame): Promise<void> {
  const request = relayRequest(call.args);
  const run = request ? relayed.get(request.channel) : undefined;
  if (!request || !run) {
    link?.result(call.callId, { ok: false, reason: 'That setting cannot be changed from here.' });
    return;
  }
  try {
    link?.result(call.callId, { ok: true, data: await run(...request.args) });
  } catch (err) {
    link?.result(call.callId, { ok: false, reason: err instanceof Error ? err.message : String(err) });
  }
}
let leaveByReminders: Reminders | null = null;
let calendarSync: CalendarSync | null = null;
let gate: Gate | null = null;
let helper: HelperHandle | null = null;

/**
 * A chat chain's own key or typing (Nico, 16 Dec 2026: asking for the chat is the permission):
 * only while that app is in front and focus is not a secure field, and never in a denied app.
 */
/** How long they have to show her, and how often the window is read for the chat while they do. */
const SHOW_MS = 60_000;
const SHOW_POLL_MS = 1000;
const SHOW_ASK_MS = 30_000;

/**
 * "Show me" (Nico, 16 Dec 2026): after a miss she asks, and only on their yes watches what they
 * do until the window's title names the chat, Escape, or a minute. What they did is kept as her
 * tools' steps for that app, when the chat opened and the steps are hers to do again.
 */
async function showMe(
  app: string,
  words: string,
  ask: (question: string, options: readonly string[], waitMs: number, none?: string) => Promise<number | 'none' | null>,
  step: (line: string) => void,
  routes: ChatRoutes,
): Promise<ToolResult | null> {
  if (!helper) return null;
  const answer = await ask('Show me?', ['Show me'], SHOW_ASK_MS, 'Not now');
  if (answer !== 0) { step('show me: not now'); return null; }
  const steps: ShownStep[] = [];
  const watching = await helper.showStart(words, (s) => { steps.push(s); step(`show me: ${JSON.stringify(s)}`); }).catch(() => false);
  if (!watching) { step('show me: could not watch'); return null; }
  const want = words.normalize('NFKD').replace(/[\p{M}]/gu, '').toLowerCase().trim();
  let open = false;
  const until = Date.now() + SHOW_MS;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, SHOW_POLL_MS));
    if (steps.some((s) => s.kind === 'key' && s.combo === 'escape')) break;
    const windows = await helper.windows().catch(() => []);
    open = windows.some((w) => {
      if (w.app.name.toLowerCase() !== app.toLowerCase()) return false;
      const first = w.title.split(/ [-\u2013\u2014|] /)[0]!.replace(/\s*\([^)]*\)\s*$/, '').normalize('NFKD').replace(/[\p{M}]/gu, '').toLowerCase().trim();
      return first === want || (first.startsWith(`${want} `) && !first.includes(','));
    });
    if (open) break;
  }
  await helper.showStop();
  const route = routeFrom(steps, app, words);
  const keep = routeToKeep(route);
  const kept = open && replayable(keep);
  if (kept) routes.set(app, keep);
  step(`show me: ${open ? 'the chat opened' : 'the chat did not open'}; seen: ${describeRoute(route)}; ${kept ? `kept: ${describeRoute(keep)}` : 'not kept'}`);
  return {
    content: `They showed you how to open the chat "${words}" in ${app}: ${describeRoute(route) || 'nothing you saw'}. `
      + (open ? `${app} shows the chat now.${kept ? ' This way is kept for next time.' : ''}` : 'The chat did not open while you watched, so nothing was kept.'),
    ...(open ? { settled: true } : {}),
  };
}
async function chainKeys(app: string, act: () => Promise<void>, done: string): Promise<ToolResult> {
  if (!helper) return { content: 'Nothing was done: the helper is not running.', isError: true };
  let focus = await helper.port.focusedElementSecure().catch(() => null);
  let front = focus?.app ?? await helper.port.frontmostApp().catch(() => null);
  // A tap on her card gives her the keyboard (trial 15): the app comes back in front first.
  if (front && front.name.toLowerCase() !== app.toLowerCase()) {
    await createRunner().run('open', ['-a', app]).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 400));
    focus = await helper.port.focusedElementSecure().catch(() => null);
    front = focus?.app ?? await helper.port.frontmostApp().catch(() => null);
  }
  if (!front || front.name.toLowerCase() !== app.toLowerCase()) return { content: `Nothing was done: ${app} is not in front.`, isError: true };
  if (DENIED_APPS.includes(front.bundleId.trim().toLowerCase())) return { content: 'Nothing was done: that app is not one she acts in.', isError: true };
  if (focus?.secure !== false) return { content: 'Nothing was done: the keyboard is on a secure field.', isError: true };
  await act();
  return { content: done };
}
let activitySignal: ActivitySignal | null = null;
/** Notification banners she has seen lately (`notifications.ts`). Polls only while presence is on and she may see the screen. */
const notificationWatch = createNotificationWatch({
  read: () => helper?.notifications() ?? Promise.resolve([]),
  enabled: () => ambientEnabled(load()) && load().seeScreen,
});
let attentionSignal: AttentionSignal | null = null;
/** The Mac's strain, sent to core once a minute (`strain.ts`, fatigue's meter). */
let strain: Strain | null = null;
/** The screen is locked: her body is not seen, whatever the window says. */
let screenLocked = false;

/**
 * Section 5's presence loop lives in core (EPIC-8): the desktop forwards activity, settings and
 * the calendar cache, shows the remarks core sends, and reports which button was pressed. It
 * never judges or logs outcomes itself, so the two can never both speak. This log is only the
 * "what Navi sees" panel's own record of foreground changes.
 */
let activityLog: ActivityLogEntry[] = [];
/** The remark the bubble is showing, so a button press tells core which one it answers. */
let activeRemarkId: string | null = null;

/** Send core the settings its presence loop obeys. Called on save and whenever the link goes live. */
function sendPresenceSettings(s: Settings): void {
  void askCore('presence:settings', {
    ambientPaused: s.ambientPaused,
    quietHoursStart: s.quietHoursStart,
    quietHoursEnd: s.quietHoursEnd,
    presenceActiveWindowMinutes: s.presenceActiveWindowMinutes,
  }).catch(() => undefined);
}

/**
 * Send core the model the user picked in Settings, and its key. Only to a core this app spawned on
 * loopback: keys do not go over the wire to a remote one, which keeps its own configuration.
 */
function sendModelSettings(s: Settings): void {
  if (coreStatus?.state !== 'local') return;
  void askCore('model:settings', {
    provider: s.provider,
    ollamaBaseUrl: s.ollamaBaseUrl,
    ollamaModel: s.ollamaModel,
    ollamaContext: s.ollamaContext,
    ollamaKeepAlive: s.ollamaKeepAlive,
    openaiApiKey: s.openaiApiKey,
    openaiModel: s.openaiModel,
    anthropicApiKey: s.anthropicApiKey,
    anthropicModel: s.anthropicModel,
    groqApiKey: s.groqApiKey,
    groqModel: s.groqModel,
    sentimentModel: s.sentimentModel,
    personality: s.personality,
    systemPrompt: s.systemPrompt,
  }).catch(() => undefined);
}

/**
 * Tell core what this machine will and will not let her do (NAV-167): the OS permissions and
 * whether voice is on. Only when it has changed since the last time core heard it, since a change
 * is a new prompt for her and a warm-up.
 */
let abilityStateSent = '';
async function sendAbilityState(force = false): Promise<void> {
  const state = {
    ...permissions(),
    helperAccessibility: await helperAccessibilityStatus(helper?.status),
    voiceInput: load().voiceInput,
  };
  const key = JSON.stringify(state);
  if (!force && key === abilityStateSent) return;
  abilityStateSent = key;
  await askCore('abilities:desktop', state).catch(() => { abilityStateSent = ''; });
}

/** Core warms a local model after sleep, and when the chat opens after a long idle (NAV-151). */
function sendWake(reason: WakeArgs['reason']): void {
  void askCore('wake', { reason }).catch(() => undefined);
}

/**
 * Something failed on this machine. Nothing is said for her: it goes to Diagnostics in Settings,
 * and the chat is told her state (if the failure changes it), which carries no text (NAV-157).
 */
/** Her numbers, to an open Settings page, when core says how she feels has changed. */
async function pushFeelings(): Promise<void> {
  if (!settings?.isOpen() && panel?.page() !== 'diagnostics') return;
  const guide = feelingsGuide(await askCore<EmotionState>('emotion:get').catch(() => NEW_NAVI));
  settings?.send('feelings:changed', guide);
  panel?.send('feelings:changed', guide);
}

function fail(kind: FailureKind, error: unknown): void {
  diagnostics?.record(kind, error);
  const event = stateEvent(kind);
  if (event) chat?.send('chat:event', event);
}

/** Core's decisions, in the shape the "what Navi sees" panel renders. */
function toJudgement(d: DecisionEntry): JudgementLogEntry {
  return {
    at: d.at,
    facts: d.facts ?? factsFor(loadCalendarCache(), d.at),
    outcome: d.outcome === 'rejected' ? 'silent' : d.outcome,
    reason: d.reason,
    remark: d.remark,
  };
}

/** A remark from core: the NAV-112 bubble, with the buttons core offered, never taking focus. */
function showRemark(frame: RemarkFrame): void {
  if (!win) return;
  activeRemarkId = frame.id;
  senses.add('navi', frame.text);
  bubble?.show(win, { text: frame.text, buttons: frame.choices.map(({ id, label }) => ({ id, label })) });
}

/**
 * Pending confirmation cards for the desktop gate's own confirms (act_on_ui, NAV-91), keyed by the
 * id the chat window answers with. Core's confirms use ids from zero up, so these count down from
 * -1: the two never meet, and an answer for an id not in here belongs to core.
 */
const pendingConfirmations = new Map<number, (said: boolean) => void>();
/** Her "which one?" cards waiting for a tap, by id: the index, 'none', or null for no answer. */
const pendingChoices = new Map<number, (answer: number | 'none' | null) => void>();
let nextConfirmation = -1;
/** Where core's own loopback fallback listens when the configured one is unreachable. */
const LOCAL_CORE_PORT = 7420;

/** The phone's token: made once, the first time it is needed, then kept in settings. */
function phoneToken(): string {
  const saved = load().phoneToken;
  if (saved !== '') return saved;
  const made = randomBytes(24).toString('hex');
  save({ phoneToken: made });
  return made;
}
const PROBE_TIMEOUT_MS = 2000;
let surfaceEvents: SurfaceEvents | null = null;
/** The turn of the latest event: what a thumbs-up or down is about. */
let lastTurn: number | null = null;
let coreStatus: { state: 'remote' | 'local' | 'reconnecting' } | null = null;

// macOS marks a window it thinks is covered, or left on another desktop, as hidden, and a hidden
// page gets no animation frames: her reply stopped typing when you swiped away mid-sentence and
// only carried on when you swiped back. Her windows float on every desktop, so none is ever
// really out of sight. Must be set before the app is ready.
if (process.platform === 'darwin') app.commandLine.appendSwitch('disable-features', 'MacWebContentsOcclusion');

/**
 * One Navi at a time. A second copy (opened from Finder while one is already running, or from a
 * terminal) would lose the summon key to the first and run a second core, so she would answer to
 * nothing. It hands over to the one already running instead, which shows her and opens the chat.
 */
if (!app.requestSingleInstanceLock()) {
  // Said, not silent: the old copy is told (below) and shows her, or restarts if it has lost her.
  console.log('Navi is already running, so this copy closed and the running one was asked to show her.');
  app.exit(0);
}
// Run from a terminal, closing that terminal ends her. Otherwise she lingers with nowhere to
// print, holding the one-Navi lock, and the next `npm start` closes at once with nothing on screen.
if (!app.isPackaged) process.on('SIGHUP', () => app.quit());
// Uninstalling her makes her forget everything: a new copy of the app starts a new Navi.
else forgetOnFreshInstall({
  dir: app.getPath('userData'),
  bundle: app.isPackaged && process.platform === 'darwin' ? bundleOf(process.execPath) : null,
  log: (line) => console.log(line),
});
// The app you launched her from, before she is up: the first pill gives the keyboard back to it.
rememberFrontmost();
app.on('second-instance', () => {
  // A copy that has lost its window or the page in it cannot show her: start again, so the launch
  // that just asked for her gets her rather than nothing.
  // Not while starting: `win` is null until the overlay exists, and that is not lost.
  if (!win) return;
  if (win.isDestroyed() || win.webContents.isCrashed()) {
    console.log('A new launch found this copy without her window; restarting.');
    app.relaunch();
    app.exit(0);
    return;
  }
  win.showInactive();
  chat?.summon(win);
});

const contains = (b: { x: number; y: number; width: number; height: number }, p: { x: number; y: number }): boolean =>
  p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;

app.whenReady().then(() => {
  const current = load();
  // The cursor poll's two rates: idle while she is still, active while she flies.
  let rates = { idle: current.idleFps, active: current.activeFps };
  let flying = false;
  // She follows onto every desktop, other apps' full-screen ones included. macOS only draws a
  // window over another app's full screen when its app has no Dock icon, so she has none; her
  // menu is the ✦ in the menu bar. Done before any window exists, so nothing flickers.
  app.dock?.hide();
  // Whenever Navi takes the keyboard, desktop.log says which window got it, so a focus taken
  // from another app can be traced to what took it (Nico, 11 Dec 2026: after closing Diagnostics).
  app.on('did-become-active', () => console.log('focus: Navi became the active app'));
  app.on('browser-window-focus', (_e, w) => console.log(`focus: window ${w.id} (${w.getTitle() || 'untitled'}) took the keyboard`));
  // And holds still through the slide between desktops instead of blinking out and back.
  app.on('browser-window-created', (_e, w) => {
    setImmediate(() => {
      if (!w.isDestroyed() && w.isVisibleOnAllWorkspaces()) holdStill(w);
    });
    // In her own space above the desktops, so a swipe slides them under her (overlay-space.ts).
    // A window gets its number when first shown, so it joins then, once.
    let joined = false;
    const join = (): void => {
      if (joined || w.isDestroyed() || !w.isVisibleOnAllWorkspaces()) return;
      joined = joinOverlaySpace(w);
    };
    setImmediate(join);
    w.on('show', () => setImmediate(join));
  });

  // First run: she starts in the envelope the guide opens on, and is let out when it is opened.
  let boxed = !current.onboarded;
  win = createOverlay({ boxed });
  // One poll, two readers. Click-through and following both act on the cursor, and two timers
  // would sample it at two rates and disagree about where it is (NAV-102).
  cursor = createCursorSource({ read: () => screen.getCursorScreenPoint(), fps: current.idleFps });
  clickThrough = attachClickThrough(win, cursor);
  follow = createFollow({
    window: win,
    cursor,
    // Before anything has told her otherwise, a new Navi's own neutral love score (NAV-182).
    radius: settleRadius(triforceLevels(NEW_NAVI).love),
    pace: paceFor(triforceLevels(NEW_NAVI).love),
    // The renderer draws the pointing arrow but cannot know which way to aim it; this is the
    // one place that knows both her window's position and where she is going (NAV-103).
    onFlight: (relative) => win?.webContents.send('point', relative),
    // While she looks at the screen she turns towards the cursor, or the middle of the screen (NAV-158).
    onLook: (direction) => win?.webContents.send('look', direction),
    // Her wings beat with how fast she is flying, and while she flies her window moves at the
    // active rate: at the idle rate it steps along at 30fps however smoothly she is drawn.
    onSpeed: (pxPerSec) => {
      win?.webContents.send('speed', pxPerSec);
      flying = pxPerSec > 0;
      cursor?.setRate(flying ? rates.active : rates.idle);
    },
    // She keeps following while the chat is up, and her bubbles go with her.
    onMove: (body) => {
      chat?.her(body);
      bubble?.follow();
    },
    screenCentre: () => {
      const { x, y, width, height } = screen.getPrimaryDisplay().bounds;
      return { x: x + width / 2, y: y + height / 2 };
    },
  });
  // Touch (emotions.md §14): the cursor landing on her. Her body answers at once, here and in
  // her window; nothing is said and nothing she feels about it is decided here.
  touch = attachTouch({
    cursor,
    // A window nobody can see cannot be touched: hidden, or still in the envelope.
    bounds: () => (win && !win.isDestroyed() && win.isVisible() && !boxed ? win.getBounds() : null),
    numb: () => follow?.pushing() ?? false,
    log: (line) => console.log(line),
    onSignal: (signal) => {
      // A stance she is holding lasts longer when she is touched again, but not for the pointer
      // passing through her: keeping away puts her where it crosses her, and each crossing used to
      // keep her away another minute.
      if (signal.type === 'stroking' || (signal.type === 'touch' && signal.touch.kind !== 'bump')) stanceHold?.touched();
      const meant = signal.type === 'stroking' ? signal.on : signal.type === 'touch' && signal.touch.kind !== 'bump';
      // Touched on purpose with no mind yet about how to hold herself, she stops following the
      // hand that touched her until she has one: shy, she then backs away at once, rather than
      // trailing after it first (Nico, 10 Dec 2026).
      if (meant && stanceNow === null) follow?.startle(STARTLE_MS);
      // The moment the pointer lands, before it is a pat or a blow: the sound she has already
      // said it gets out of her plays now, not once the touch is named seconds later.
      if (signal.type === 'impact') void askCore('impact', { force: signal.force }).catch(() => undefined);
      // What she makes of it is core's (`core/presence/touch.ts`): told of each touch once it has
      // a name, and of a stroke as soon as it is one, so she can take to it while it lasts.
      if (signal.type === 'touch') {
        senses.add('touch', touchLine(signal.touch));
        void askCore('touch', { kind: signal.touch.kind, durationMs: signal.touch.durationMs, force: signal.touch.force }).catch(() => undefined);
        if (signal.touch.kind !== 'bump') reachOut();
        return;
      }
      if (signal.type === 'stroking' && signal.on) {
        void askCore('touch', { kind: 'stroke', ongoing: true }).catch(() => undefined);
        reachOut();
      }
      // Her window is pushed by the pointer itself (`follow.ts`, `shared/contact.ts`); this is her
      // body's flinch inside it.
      win?.webContents.send('touch', signal);
    },
  });
  // Holding a stance that reaches for their hand, she goes for it as it comes near: to meet it
  // halfway for a cuddle, or to push or hit it away (Nico, 10 Dec 2026). Which, is the stance.
  let wasAt: number | null = null;
  cursor.subscribe((p) => {
    if (reachFor(stanceNow) === null || !win || win.isDestroyed() || !win.isVisible()) {
      wasAt = null;
      return;
    }
    const b = win.getBounds();
    const d = Math.hypot(p.x - (b.x + b.width / 2), p.y - (b.y + b.height / 2));
    if (wasAt !== null && d < MEET_PX && d < wasAt - 1) reachOut();
    wasAt = d;
  });
  // How she holds herself toward the cursor is hers; her body keeps to it for a minute.
  stanceHold = createStanceHold<FollowStance>((stance) => {
    stanceNow = stance;
    follow?.setStance(stance);
    // She has just decided to lean in: if their hand is still on her, that is the moment.
    reachOut();
  });
  chat = createChatWindow({
    onVisibility: (open) => {
      if (open) sendWake('chat');
      // Each time the pill comes up, the pieces whose pages need something glow.
      if (open) sendNeeds();
      else {
        panel?.close();
        // Shown once: a piece she pointed to stays lit for this opening only, until she points again.
        for (const piece of shownPieces) askedPieces.delete(piece);
        shownPieces.clear();
      }
    },
    onMoved: (dx, dy) => panel?.moveBy(dx, dy),
    // Clicking away from the pill, while a panel is open beside it, is clicking away from both.
    onBlur: () => setTimeout(() => {
      if (panel?.page() == null || panel.isFocused()) return;
      const b = panel.bounds();
      if (b && contains(b, screen.getCursorScreenPoint())) return;
      panel.close();
    }, 0),
  });
  panel = createSettingsPanel({
    keepOnBlur: (bounds) => chat?.isFocused() === true || contains(bounds, screen.getCursorScreenPoint()),
    onChange: (page) => {
      chat?.send('chat:panel', page);
      // Opening the page she pointed to is what she asked for.
      const piece = page === null ? undefined : PAGE_PIECE[page];
      if (piece && askedPieces.delete(piece)) sendNeeds();
      if (page === null) {
        // Back to the pill only if the click stayed in Navi; a click on the desktop keeps the desktop.
        if (chat?.isFocused() || panel?.isFocused()) chat?.refocus();
        sendNeeds();
      }
    },
  });
  // A collapse tells core nothing (it counts the remark ignored itself, on the same clock); it only frees the notice check.
  bubble = createBubbleWindow({ onCollapse: () => { activeRemarkId = null; } });
  settings = createSettingsWindow();
  diagnostics = createDiagnosticsHub({
    dir: join(app.getPath('userData'), 'diagnostics'),
    settings: load,
    fromCore: () => askCore<Diagnostic[]>('diagnostics:list'),
  });
  /**
   * Out of the envelope. She appears where it was opened and, a breath later, finds the cursor
   * on her own. Anything that ends first run lets her out too, so she is never left in the box.
   */
  const release = (at?: { x: number; y: number } | null): void => {
    if (!boxed || !win || win.isDestroyed()) return;
    boxed = false;
    if (at) {
      const b = win.getBounds();
      win.setPosition(whole(at.x - b.width / 2), whole(at.y - b.height / 2));
    }
    // Made hidden, so macOS may hold its first frame back until something else redraws it (a
    // change of desktop did): put her back on every desktop, on top, and ask for a frame now.
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.showInactive();
    win.webContents.invalidate();
    setTimeout(() => follow?.setPaused('boxed', false), 900);
  };
  if (boxed) follow?.setPaused('boxed', true);
  onboarding = createOnboardingWindow();
  // A change of desktop can leave her, or the glass under her words, undrawn until something
  // else redraws them. Both are on every desktop, so they are simply drawn again.
  if (process.platform === 'darwin') {
    systemPreferences.subscribeWorkspaceNotification('NSWorkspaceActiveSpaceDidChangeNotification', () => {
      // What each window on every desktop was through that switch: 273 is Stationary, not Managed.
      const seen = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisibleOnAllWorkspaces())
        .map((w) => `${w.id}${w === win ? ' (her)' : ''} ${behaviourOf(w) ?? '?'}`);
      console.log(`stationary: desktop changed; windows ${seen.join(', ')}`);
      touch?.desktopChanged();
      // macOS puts a window shown on every desktop back on the new one: take it off again.
      const left = BrowserWindow.getAllWindows().map((w) => [w.id, keepInOverlaySpace(w)] as const).filter(([, ids]) => ids.length > 0);
      if (left.length > 0) console.log(`space: after the switch, ${left.map(([id, ids]) => `window ${id} left ${ids.join(', ')}`).join('; ')}`);
      if (win && !win.isDestroyed() && win.isVisible()) win.webContents.invalidate();
      chat?.restoreGlass();
    });
  }
  ipcMain.on('onboarding:release', (_e, at: unknown) => {
    const p = at as { x?: unknown; y?: unknown } | null;
    const ok = p !== null && typeof p === 'object' && Number.isFinite(p.x) && Number.isFinite(p.y);
    release(ok ? onboarding?.toScreen({ x: Number(p.x), y: Number(p.y) }) : null);
  });
  handle('onboarding:onboarded', () => load().onboarded);
  ipcMain.on('onboarding:solid', (_e, on: unknown) => onboarding?.setSolid(on === true));

  // The desktop-only tools (ADR 0002 § 5). They are not offered to the model from here: they are
  // handed to the tool host below, which runs them when core routes a call to this surface.
  const screenPort = createScreenPort();
  // What each Dock icon looks like, read once by her model and kept (`icon-looks.ts`).
  const iconLooksFile = join(app.getPath('userData'), 'icon-looks.json');
  const iconLooks = createIconLooks({
    load: () => {
      try {
        const raw = JSON.parse(readFileSync(iconLooksFile, 'utf8')) as unknown;
        return raw !== null && typeof raw === 'object' ? Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'string')) as Record<string, string> : {};
      } catch {
        return {};
      }
    },
    save: (looks) => void writeFile(iconLooksFile, JSON.stringify(looks)).catch(() => undefined),
    icon: async (path) => {
      const thumb = await nativeImage.createThumbnailFromPath(path, { width: 128, height: 128 }).catch(() => null);
      const image = thumb !== null && !thumb.isEmpty() ? thumb : await app.getFileIcon(path, { size: 'normal' }).catch(() => null);
      return image === null || image.isEmpty() ? null : image.toPNG().toString('base64');
    },
    describe: async (png) => {
      const look = (await askCore<{ look?: unknown } | null>('describe_icon', { png }).catch(() => null))?.look;
      return typeof look === 'string' ? look : null;
    },
  });
  const chatPicks = createChatPicks(join(app.getPath('userData'), 'chat-picks.json'));
  const chatRoutes = createChatRoutes(join(app.getPath('userData'), 'chat-routes.json'));
  const ranker = createRanker({ baseUrl: () => load().ollamaBaseUrl, log: (line) => console.log(line) });
  const screenTools = createScreenTools({
    screen: screenPort,
    // NAV-160: macOS reads the screen as text. `helper` is started further down.
    reader: recordScreens(createScreenReader(() => helper, () => notificationWatch.recent(), iconLooks)),
    cursor: () => cursor?.current() ?? screen.getCursorScreenPoint(),
    // Never rejects — a pointing gesture that goes wrong costs the gesture, not the turn.
    point: async (target) => follow?.flyTo(target),
    markAnchor: showCursorMarker,
    // No outline on the item she points at: she flies to it, and that is the pointing. The
    // outline was drawn in the wrong place and added nothing to her being there.
    // A look after something is ranked by meaning with the gut's encoder, on local Ollama.
    rank: ranker,
  });

  /**
   * Step-by-step guidance (NAV-106). `guidance` is the sequencing controller built on `follow`;
   * `guide_through` is the tool that validates and bounds what a model sends it. `speak` and
   * `stopSpeaking` close over `speaker`, which does not exist yet at this point in startup —
   * safe, because neither is called until a walk-through actually runs, well after it does.
   */
  guidance = createGuidance({
    follow,
    speak: (text) => {
      if (voiceOn()) {
        speaker?.push(`${text} `);
        void speaker?.finish();
      }
    },
    stopSpeaking: () => speaker?.stop(),
    onStep: (step) => chat?.send('chat:event', { type: 'guide', ...step }),
    onEnd: () => chat?.send('chat:event', { type: 'guideEnd' }),
  });
  const guideTool = createGuidanceTool({
    displayAt: (p) => screenPort.displayAt(p),
    cursor: () => cursor?.current() ?? screen.getCursorScreenPoint(),
    guide: (steps) => guidance?.run(steps) ?? Promise.resolve({ shown: 0 }),
  });

  /**
   * Voice (NAV-104).
   *
   * The speaker is rebuilt on a settings change rather than reading settings per sentence: the
   * voice model is a file path resolved once, and swapping voices mid-reply would be a stranger
   * thing to do than finishing the sentence in the old one.
   */
  const runner = createRunner();
  const play = createPlayer(runner);
  /** A clip made in code (Babble, or one of her sounds) into a wav file. */
  const writeClip = (file: string, samples: Float32Array): Promise<void> =>
    // A sentence with nothing to babble is a breath of silence, not an empty file a player may refuse.
    writeFile(file, encodeWav(samples.length > 0 ? samples : new Float32Array(BABBLE_RATE / 50), BABBLE_RATE));
  /**
   * A sound she chose to make (squeak, yelp, coo…). Always Babble's synth, whatever voice she
   * speaks in, and heard over whatever she is saying: it is her body, not a sentence.
   */
  const makeNoise = async (n: Noise): Promise<void> => {
    const file = join(tmpdir(), `navi-noise-${Date.now()}-${n.sound}.wav`);
    try {
      await writeClip(file, noise(n, voiceMood(feelingsNow)));
      await play(file);
    } catch (err) {
      console.error(`sound: could not play ${n.sound}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      await unlink(file).catch(() => undefined);
    }
  };
  const buildSpeaker = (s: Settings): Speaker =>
    createSpeaker({
      ...(isBabble(s.voice)
        ? { render: (text: string, file: string) => writeClip(file, babble(text, voiceMood(feelingsNow), s.voiceSpeed)) }
        : {}),
      runner,
      paths: speakerPaths(s.voice),
      play,
      cleanup: (file) => unlink(file).catch(() => undefined),
      onError: (message) => fail('voice_failed', message),
      onSpeaking: (active) => chat?.send('chat:speaking', active),
      onSentence: (index, ms) => chat?.send('chat:voice', { index, ms }),
      clipMs: async (file) => {
        const handle = await open(file, 'r');
        try {
          const header = new Uint8Array(WAV_HEADER_BYTES);
          await handle.read(header, 0, WAV_HEADER_BYTES, 0);
          return wavDurationMs(header, (await handle.stat()).size);
        } finally {
          await handle.close();
        }
      },
      speed: s.voiceSpeed,
    });
  speaker = buildSpeaker(current);

  surfaceEvents = createSurfaceEvents({
    chat: { send: (channel, payload) => chat?.send(channel, payload) },
    fairy: { send: (channel, payload) => win?.webContents.send(channel, payload) },
    settings: {
      send: (channel, payload) => {
        settings?.send(channel, payload);
        panel?.send(channel, payload);
      },
    },
    bubble: (text) => {
      // A remark still showing when a reminder pre-empts it never got an answer either.
      activeRemarkId = null;
      if (win) bubble?.show(win, { text });
    },
    voice: { enabled: voiceOn, out: () => speaker },
    surfaceId: SURFACE_ID,
    // Asleep she lies where she is; on `ready` she follows again (NAV-158).
    onAsleep: (asleep) => follow?.setPaused('asleep', asleep),
    onLooking: (on) => follow?.setLooking(on),
    // How close she settles while following, and how fast she moves, both ride on the Love Meter
    // (NAV-182; Nico, 10 Dec 2026).
    onFeelings: (levels) => {
      feelingsNow = levels;
      follow?.setRadius(settleRadius(levels.love));
      follow?.setPace(paceFor(levels.love));
      loveNow = levels.love;
    },
    onStance: (stance) => stanceHold?.take(stance),
    onSound: (n) => {
      senses.add('sound', `${n.sound} (${n.loud ? 'loud' : 'soft'}, ${n.long ? 'long' : 'short'})`);
      void makeNoise(n);
    },
    // A touch or a bid she speaks about with the chat closed, or her answer to something said here
    // after the pill went, still gets her bubble, not just her voice.
    onOwnTurn: () => {
      if (win) chat?.speak(win);
    },
  });

  /**
   * Whether her mind is connected (`shared/onboarding.ts`'s `mindReady`). Until it is, summoning
   * her opens Settings at her brain: the letter's "connect her mind", and a chat she could not
   * answer in would be the worst first conversation. Once true it stays true until a setting
   * changes, so a summons never waits on Ollama.
   */
  let mindKnown = false;
  const mindConnected = async (): Promise<boolean> => {
    if (mindKnown) return true;
    const s = load();
    const reachable = s.provider === 'ollama' ? await ollamaReachable(s.ollamaBaseUrl) : false;
    mindKnown = mindReady({
      home: brainHome(s.coreUrl),
      provider: { provider: s.provider, hasKey: hasApiKey(s, s.provider), ollamaReachable: reachable },
      ollamaModels: reachable ? await ollamaModels(s.ollamaBaseUrl) : [],
      ollamaModel: String(s.ollamaModel),
    });
    return mindKnown;
  };

  /** Ollama and her model, fetched on the person's yes in Settings (`main/mind-setup.ts`). */
  const mindSetup = createMindSetup({
    baseUrl: () => load().ollamaBaseUrl,
    model: () => String(load().ollamaModel),
    local: () => brainHome(load().coreUrl) === 'here' && load().provider === 'ollama',
    voice: () => load().voice,
    progress: (p) => {
      // Checked afresh next time: a finished download is her voice or her mind, and only one connects her.
      if (p.step === 'done') mindKnown = false;
      settings?.send('mind:progress', p);
      panel?.send('mind:progress', p);
      // Kept in desktop.log, so a setup that keeps failing can be read back afterwards.
      if (p.step === 'failed') console.error(`setup: failed: ${p.message}`);
      if (p.step === 'done') sendNeeds();
      // A fresh speaker, so a voice that just arrived is the one she speaks in.
      if (p.step === 'done') {
        speaker?.stop();
        speaker = buildSpeaker(load());
      }
    },
  });
  handle('mind:status', async () => {
    const s = load();
    const facts = await mindSetup.facts();
    const all = setupPlan(facts);
    const plan = scopePlan(all, 'mind');
    const model = String(s.ollamaModel);
    return {
      here: facts.local === true,
      plan,
      offer: setupOffer(plan, model, facts.platform),
      action: setupAction(plan, facts.platform),
      voiceMissing: all.includes('voice'),
      voiceOffer: voiceOffer(voiceInstalled(s.voice), isBabble(s.voice)),
      voiceAction: voiceAction(voiceInstalled(s.voice), isBabble(s.voice)),
      running: mindSetup.running(),
      hotkey: s.hotkey,
    };
  });
  /** Which triforce pieces glow (shared/triforce.ts): only those she has pointed to. Hoisted. */
  function sendNeeds(): void {
    // What she has pointed to glows while the pill is up; that opening is its one showing.
    if (chat?.isOpen()) for (const piece of askedPieces) shownPieces.add(piece);
    chat?.send('chat:needs', needsFrom([...askedPieces]));
  }
  handle('mind:setup', (_e, scope: unknown) => mindSetup.run(scope === 'voice' ? 'voice' : 'mind'));

  /**
   * Shift+Cmd+N by default. The Swift daemon's old default, Shift+Ctrl+Alt+Space, collides
   * with macOS input-source switching and does not reliably register (ADR 0001).
   */
  const onSummon = (): void => {
    // Still in the envelope: nothing to summon yet. Once she is out the key works, and the
    // chat taking focus puts the letter away.
    if (boxed) return;
    // Pressed again while you are talking, it is the end of what you said: she hears it now.
    if (listening) {
      setListening(false);
      return;
    }
    // Opening the pill is interrupting her: she stops, mid-word if need be, and her words go.
    interrupt();
    win?.webContents.send('summoned');
    // Opened where you are looking: under the cursor. She stays where she is, following it.
    if (win) chat?.summon(win, screen.getCursorScreenPoint());
  };

  const sendRates = (s: Settings): void => {
    win?.webContents.send('rates', { idle: s.idleFps, active: s.activeFps });
    // The cursor poll is a permanent timer, so it is measured against ADR 0001's idle CPU bar
    // like the render loop is, and it moves with the same setting.
    rates = { idle: s.idleFps, active: s.activeFps };
    cursor?.setRate(flying ? rates.active : rates.idle);
  };

  /**
   * The talk key (NAV-104).
   *
   * Press to start, press again to stop, because `globalShortcut` reports presses and never
   * releases — a held key would start a recording nothing could end. It has to be a global
   * shortcut for the same reason the summon key is one: the overlay is click-through and never
   * holds the keyboard.
   *
   * The chat window does the recording and hands back WAV bytes; see `renderer/mic.ts`.
   */
  let listening = false;
  /**
   * Ends a take without transcribing it. The summon key asks for the text pill, and Escape puts
   * the pill away; either one while she is listening used to leave the take running with nothing
   * on screen, so the next summon came up as the voice column. Listening is main's to own: this
   * is the only other way it ends, and the window is told to drop what it heard.
   */
  const dropTake = (): void => {
    if (!listening) return;
    listening = false;
    chat?.send('voice:drop');
    chat?.send('chat:event', { type: 'listening', on: false });
    win?.webContents.send('busy', false);
  };
  ipcMain.on('voice:drop', dropTake);
  // The pill opened ready for either heard you start talking: from here it is a take like any other.
  // Only while the pill still has the keyboard: heard as you clicked away, it would bring the chat
  // back with the keyboard a moment after you left it (Nico, 12 Dec 2026).
  ipcMain.on('voice:begin', () => {
    if (!chat?.isFocused()) {
      console.log('voice: talking heard as the pill lost the keyboard; dropped');
      chat?.send('voice:drop');
      return;
    }
    console.log('voice: heard talking in the open pill');
    setListening(true, false);
  });
  /** Whether the pill opens listening, and with which microphone: the chat window keeps them. */
  const sendVoiceSettings = (s: Settings): void => {
    chat?.send('voice:settings', { input: s.voiceInput, builtIn: s.builtInMic });
  };
  /** When the take was asked for, so the log says how long it was held. */
  let listenedAt = 0;
  /** `show`: whether a take starting brings the chat up; the open pill a take begins in is already up. */
  const setListening = (on: boolean, show = true): void => {
    // Stopping what is already stopped does nothing. Without this, `voice:audio` (which stops
    // listening) told the chat window to stop, which sent its empty take back as `voice:audio`,
    // forever: every pill that came up was put away again within milliseconds, her reply to a
    // spoken question included, and both keys looked dead.
    if (!on && !listening) return;
    if (on && !listening) {
      listenedAt = Date.now();
      // Starting to talk is interrupting her, the same as the summon key.
      interrupt();
    }
    listening = on;
    chat?.send('voice:listen', on);
    chat?.send('chat:event', { type: 'listening', on });
    // She should look like she is paying attention, not like she is thinking.
    win?.webContents.send('busy', on);
    // Shown and focused, the same as any other time the chat window opens (NAV-182): a version
    // that merely showed it (`showInactive`) never gave it real OS focus, which meant it could
    // never blur either — "click away and it goes" never fired and the window stayed up forever.
    // Like the summon key, it opens where you are looking: under the cursor. Already up, it stays put.
    if (on && show && win) {
      if (chat?.isOpen()) chat.show(win);
      else chat?.show(win, screen.getCursorScreenPoint());
    }
  };

  /**
   * Dylan opening an input (the summon key, the talk key, or typing over her bubble) cuts her off:
   * the turn she is in is cancelled, her voice stops, and her words dissolve. Not a halt: she is
   * free to answer what comes next. The chat page is told first so the cancelled turn's last
   * words are not drawn after they have gone.
   */
  const interrupt = (fromPage = false): void => {
    if (!fromPage) chat?.send('chat:interrupt');
    link?.cancel();
    guidance?.abort();
    speaker?.stop();
    bubble?.dismiss();
  };
  ipcMain.on('chat:interrupt', () => interrupt(true));

  /**
   * Her one key (`talkKey`, right Option by default), watched by the helper because a global
   * shortcut cannot see a modifier alone or a key coming up. Tapped twice it is the summon key;
   * tapped then held, she listens until it comes up (`shared/tap-gesture.ts`).
   */
  const tapGesture = createTapGesture({
    onDoubleTap: () => {
      console.log('keys: talk key tapped twice');
      onSummon();
    },
    onHoldStart: () => {
      if (boxed || !load().voiceInput) return;
      // Logged, so a take nobody remembers starting can be traced to the key.
      console.log('voice: talk key held, start');
      setListening(true);
    },
    onHoldEnd: (send) => {
      if (!listening) return;
      console.log(`voice: talk key ${send ? 'let go, stop' : 'used with another key, dropped'}`);
      if (send) setListening(false);
      else dropTake();
    },
  });
  let watchedKey: WatchedKey | null = null;
  let watchRetry: ReturnType<typeof setTimeout> | null = null;
  function applyTalkKey(s: Settings): void {
    const key = s.talkKey === 'off' ? null : s.talkKey;
    if (helper === null || key === watchedKey) return;
    if (watchRetry !== null) clearTimeout(watchRetry);
    watchRetry = null;
    watchedKey = key;
    tapGesture.reset();
    const h = helper;
    h.watchKey(key, (kind) => {
      const now = Date.now();
      if (kind === 'down') tapGesture.down(now);
      else if (kind === 'up') tapGesture.up(now);
      else tapGesture.chord();
    })
      .then((watching) => {
        console.log(`keys: talk key is ${key ?? 'off'}${key !== null && !watching ? ', not watched: the helper could not watch the keyboard' : ''}`);
        // Most likely the helper's Accessibility is not granted yet: tried again in a while.
        if (key !== null && !watching) {
          watchedKey = null;
          watchRetry = setTimeout(() => applyTalkKey(load()), 30_000);
        }
      })
      .catch((err: unknown) => {
        watchedKey = null;
        console.warn(`keys: could not watch the talk key: ${err instanceof Error ? err.message : String(err)}`);
      });
  }

  /**
   * The stop key (NAV-91).
   *
   * A global shortcut, because the moment you need it is the moment Navi has the focus and is
   * doing something you did not want. It cancels everything in flight and nothing more: no
   * stopped state is kept, so the next thing she is asked to do goes ahead (Nico, 10 Dec 2026:
   * "she should always be able to click").
   */
  const onKill = (): void => {
    gate?.stop();
    dismissCursorMarker();
    // Everything in flight, not only the acting: a turn she is mid-way through is part of
    // what the user just told her to stop.
    // `halt` tells core to cancel the action in flight too, not only the running turn.
    link?.cancel(true);
    guidance?.abort();
    speaker?.stop();
    for (const [id, resolve] of pendingConfirmations) {
      pendingConfirmations.delete(id);
      resolve(false);
    }
    for (const [id, resolve] of pendingChoices) {
      pendingChoices.delete(id);
      resolve(null);
      chat?.send('chat:event', { type: 'confirmClosed', id });
    }
  };

  /**
   * Both global keys, registered together because `unregisterAll` is the only clean way to
   * drop the old ones. A key that fails the checks in shared/hotkey.ts, or that another app owns,
   * is not left dead: she keeps the last one that worked (`fallback`), then the default, and
   * says why so the settings window can show it. Whatever was actually registered is saved, so
   * what the settings show is what works.
   */
  const registerKeys = (want: Settings, fallback: Settings): { settings: Settings; problems: string[] } => {
    globalShortcut.unregisterAll();
    const taken: string[] = [];
    const problems: string[] = [];
    const patch: Partial<Settings> = {};
    const keys = [
      { field: 'hotkey', name: 'Summon', run: onSummon, on: true },
      { field: 'killHotkey', name: 'Stop', run: onKill, on: true },
    ] as const;
    for (const { field, name, run, on } of keys) {
      if (!on) continue;
      const wanted = want[field];
      let used: string | null = null;
      let why: string | null = null;
      for (const candidate of [...new Set([wanted, fallback[field], DEFAULTS[field]])]) {
        const problem = hotkeyProblem(candidate, taken);
        if (problem === null && globalShortcut.register(candidate, run)) { used = candidate; break; }
        if (candidate === wanted) why = problem ?? 'Another app already owns it.';
        console.warn(`could not register ${name} key ${candidate}: ${problem ?? 'another app owns it'}`);
      }
      if (used !== null) taken.push(used);
      // Written down, so "what opens her?" can be answered from the log.
      console.log(`keys: ${name} is ${used ?? 'not registered'}`);
      if (used === wanted) continue;
      if (used !== null) patch[field] = used;
      problems.push(`${name} ${keyLabel(wanted)} didn’t take. ${why ?? ''} `
        + (used !== null ? `Still using ${keyLabel(used)}.` : 'No key works for it right now.'));
    }
    return { settings: Object.keys(patch).length > 0 ? save(patch) : want, problems };
  };

  // A saved key that no longer works (or never should have, like "Shift+*") is put right at
  // launch, not left dead until someone opens settings.
  registerKeys(current, DEFAULTS);

  // She wakes up in the colour she was left in, at the frame rates that were configured, until
  // core's own emotion event says otherwise. Sent once the renderer is listening — before that
  // the fairy draws in its neutral colour at the default rates and would keep both.
  win.webContents.once('did-finish-load', () => {
    win?.webContents.send('tint', tintFor(NEW_NAVI));
    sendRates(current);
  });

  ipcMain.on('chat:ready', () => {
    sendVoiceSettings(load());
    surfaceEvents?.replayState();
    if (coreStatus) chat?.send('core:status', coreStatus);
  });
  ipcMain.on('chat:send', (_e, text: unknown) => {
    // The renderer is ours, but the boundary is still a boundary. The cursor is sampled now, the
    // instant the message is accepted, so a crop is centred where it was when they asked (NAV-99).
    if (typeof text === 'string') void sendToHer(text);
    // Said: the keyboard goes back to the app you were in, and her reply comes in her bubble.
    giveKeyboardBack();
  });
  ipcMain.on('chat:cancel', () => {
    link?.cancel();
    // Escape is "get out of what is happening now" (chat.ts), and a walk-through in progress is
    // exactly that — the tool call it runs inside is still the thing `cancel` means to stop.
    guidance?.abort();
  });
  ipcMain.on('guidance:advance', () => guidance?.advance());
  /**
   * The approval loop (NAV-101). Explicit, because being told beats being guessed at: the
   * sentiment classifier can notice praise, and noticing is not the same as being told.
   */
  ipcMain.on('chat:approve', (_e, liked: unknown) => {
    if (typeof liked === 'boolean' && lastTurn !== null) link?.feedback(lastTurn, liked);
  });
  ipcMain.on('chat:choose', (_e, payload: unknown) => {
    if (payload === null || typeof payload !== 'object') return;
    const { id, index } = payload as { id?: unknown; index?: unknown };
    if (typeof id !== 'number' || !(index === null || typeof index === 'number')) return;
    const resolve = pendingChoices.get(id);
    if (!resolve) return;
    pendingChoices.delete(id);
    resolve(index === null ? 'none' : index);
  });
  ipcMain.on('chat:confirm', (_e, payload: unknown) => {
    if (payload === null || typeof payload !== 'object') return;
    const { id, said } = payload as { id?: unknown; said?: unknown };
    if (typeof id !== 'number' || typeof said !== 'boolean') return;

    // The desktop gate's own confirm (act_on_ui) is answered here; any other id is core's.
    const resolve = pendingConfirmations.get(id);
    if (resolve) {
      pendingConfirmations.delete(id);
      resolve(said);
    } else {
      link?.answer(id, said);
    }
  });

  /** The audit log, for the panel that shows it. Read-only from the renderer's side. */
  handle('policy:log', () => gate?.log() ?? []);
  ipcMain.on('chat:hide', () => {
    chat?.hide();
    // Put away with Escape or the key, the pill leaves the keyboard with Navi and no window of
    // hers to type in, unless one of her own pages is what has it now.
    setTimeout(() => {
      const focused = BrowserWindow.getFocusedWindow();
      if (focused === null || focused === win) giveKeyboardBack();
    }, 50);
  });
  ipcMain.on('chat:drag', (_e, phase: unknown) => {
    if (phase === 'start' || phase === 'move' || phase === 'end') chat?.drag(phase);
  });
  ipcMain.on('panel:drag', (_e, phase: unknown) => {
    if (phase === 'start' || phase === 'move' || phase === 'end') chat?.drag(phase);
  });
  ipcMain.on('chat:solid', (_e, solid: unknown) => chat?.setSolid(solid === true));
  ipcMain.on('chat:speechGlass', (_e, glass: unknown) => chat?.setSpeechGlass(asSpeechGlass(glass)));
  // The checklist's Drop button (NAV-166). Core sends the new checklist as a `goal` event.
  ipcMain.on('goal:drop', (_e, id: unknown) => {
    if (typeof id === 'string') void askCore('goals:drop', id).catch(() => undefined);
  });
  registerQuit(ipcMain, app);
  // Her menu lives in the menu bar: she takes no clicks herself, so it cannot be on her.
  tray = new Tray(nativeImage.createEmpty());
  tray.setTitle('✦');
  tray.setToolTip('Navi');
  tray.on('click', async () => {
    const settingsUnseen = await diagnostics?.hasUnseen().catch(() => false);
    tray?.popUpContextMenu(Menu.buildFromTemplate(
      fairyMenuTemplate({
        openChat: () => { if (win) chat?.show(win); },
        openSettings: () => settings?.show(),
        quit: () => app.quit(),
        settingsUnseen: settingsUnseen === true,
        connection: {
          home: brainHome(load().coreUrl),
          connect: () => settings?.show('connect'),
          disconnect: () => {
            save(brainChoicePatch('here') ?? {});
            app.relaunch();
            app.quit();
          },
        },
      }),
    ));
  });
  // A reply that was really a JSON object (NAV-157) was not drawn; it is recorded for Settings.
  ipcMain.on('chat:stray', (_e, text: unknown) => {
    if (typeof text === 'string') fail('muddled', `A reply that was a JSON object was not shown: ${text.slice(0, 500)}`);
  });
  handle('diagnostics:list', (_e, seen: unknown) => diagnostics?.list(seen === true) ?? []);
  // Fatigue's meter lives in core; only a core on this Mac measures this Mac.
  handle('fatigue:view', () => (core?.mode === 'local' ? askCore('fatigue:view').catch(() => null) : null));
  handle('diagnostics:clear', (_e, one: unknown) => {
    const d = one as { at?: unknown; kind?: unknown } | null | undefined;
    diagnostics?.clear(typeof d?.at === 'number' && typeof d.kind === 'string' ? { at: d.at, kind: d.kind } : undefined);
  });
  // What she has felt from the mouse since the app started, newest first. Held in memory only.
  handle('touch:recent', () => touch?.recent() ?? []);
  // Her log: the conversation, every tool call and its result, and core's errors (navi.log).
  handle('diagnostics:open-log', async () => {
    const file = join(LOG_DIR, CORE_LOG);
    const problem = await shell.openPath(file);
    if (problem !== '') shell.showItemInFolder(file);
    return problem === '' ? null : problem;
  });
  handle('diagnostics:wake', () => askCore('wake', { reason: 'user' } satisfies WakeArgs).then(() => undefined, () => undefined));

  /**
   * The bubble (NAV-112), one channel for every button on it. Which buttons exist and what each
   * means is core's (the remark frame's choices); this only reports the press and dismisses.
   */
  ipcMain.on('bubble:action', (_e, id: unknown) => {
    if ((id === 'ack' || id === 'dismiss' || id === 'mute') && activeRemarkId !== null) link?.remarkAction(id, activeRemarkId);
    activeRemarkId = null;
    bubble?.dismiss();
  });

  /**
   * A finished recording. Transcribed locally, then sent as an ordinary turn — so everything
   * downstream, the cursor freeze included, behaves exactly as it does for typing.
   */
  ipcMain.on('voice:audio', async (_e, wav: unknown, intoBox: unknown) => {
    setListening(false);
    // Typed words were already in the pill: what was said joins them there, and nothing goes to her yet.
    const draft = intoBox === true;
    console.log(`voice: take of ${wav instanceof Uint8Array ? Math.round(wav.byteLength / 1024) : 0} KB, held ${((Date.now() - listenedAt) / 1000).toFixed(1)} s${draft ? ', into the box' : ''}`);
    if (draft && (!(wav instanceof Uint8Array) || wav.byteLength === 0)) {
      chat?.send('voice:draft', '');
      return;
    }
    // A take going to her is said, as Enter is: the keyboard goes back while it is heard.
    if (!draft) giveKeyboardBack();
    if (!(wav instanceof Uint8Array) || wav.byteLength === 0) {
      // Nothing worth sending, but the pill was opened to listen (NAV-182): without this it sits
      // there with nothing happening and nothing left to close it.
      chat?.send('voice:empty');
      return;
    }

    const file = join(tmpdir(), `navi-take-${Date.now()}.wav`);
    try {
      await writeFile(file, wav);
      const s = load();
      const transcriber = createTranscriber({ runner, ...whisperPaths(s.speechModel) });
      const { text, error } = await transcriber.transcribe(file);

      if (draft) {
        if (error !== undefined) console.error(`voice: transcription failed: ${error}`);
        chat?.send('voice:draft', error === undefined ? text : '');
        return;
      }
      if (error !== undefined) {
        console.error(`voice: transcription failed: ${error}`);
        fail('voice_failed', error);
        chat?.send('voice:empty');
        return;
      }
      if (text === '') {
        fail('voice_failed', 'No speech was recognised in the recording.');
        chat?.send('voice:empty');
        return;
      }

      // Shown as the user's own message, because that is what it is — the chat window renders
      // typed messages itself and never sees the ones that arrive this way.
      chat?.send('voice:transcript', text);
      // Only if it went (he clicked away while it was heard), and then without the keyboard: taking
      // it dragged him back to her desktop from wherever he had gone (2026-12-08).
      if (win && !chat?.isOpen()) chat?.speak(win);
      if (!link) console.error('voice: no link to her mind, so the take was not sent');
      await sendToHer(text, true);
    } finally {
      await unlink(file).catch(() => undefined);
    }
  });

  /**
   * A guess at what she is hearing, taken mid-recording (NAV-182): the same transcriber, on
   * whatever has been said so far, so the words fill in like Wispr Flow rather than arriving all
   * at once when the key comes up. One at a time — a second guess overlapping the first would
   * only fall further behind — and never a turn of its own: `voice:audio` still decides that.
   */
  let guessing = false;
  ipcMain.on('voice:partial', async (_e, wav: unknown) => {
    if (guessing || !(wav instanceof Uint8Array) || wav.byteLength === 0) return;
    guessing = true;
    const file = join(tmpdir(), `navi-partial-${Date.now()}.wav`);
    try {
      await writeFile(file, wav);
      const s = load();
      const transcriber = createTranscriber({ runner, ...whisperPaths(s.speechModel) });
      const { text } = await transcriber.transcribe(file);
      if (text !== '') chat?.send('voice:partialText', text);
    } finally {
      await unlink(file).catch(() => undefined);
      guessing = false;
    }
  });

  ipcMain.on('voice:error', (_e, message: unknown) => {
    setListening(false);
    if (typeof message === 'string') fail('voice_failed', message);
  });

  /**
   * First run (NAV-92).
   *
   * Everything the guide shows, in one call, so the checklist cannot render a provider state
   * and a permission state read a second apart.
   */
  const onboardingState = async (): Promise<
    OnboardingState & { ollamaModels: string[]; ollamaVersion: string | null; hasApiKey: Record<string, boolean>; hotkey: string }
  > => {
    const s = load();
    const reachable = s.provider === 'ollama' ? await ollamaReachable(s.ollamaBaseUrl) : false;
    return {
      provider: { provider: s.provider, hasKey: hasApiKey(s, s.provider), ollamaReachable: reachable },
      permissions: { ...permissions(), helperAccessibility: await helperAccessibilityStatus(helper?.status) },
      wantsVoiceInput: s.voiceInput,
      ollamaModels: reachable ? await ollamaModels(s.ollamaBaseUrl) : [],
      ollamaVersion: reachable ? await ollamaVersion(s.ollamaBaseUrl) : null,
      hasApiKey: Object.fromEntries(PROVIDERS.map((p) => [p.id, hasApiKey(s, p.id)])),
      hotkey: s.hotkey,
    };
  };

  handle('onboarding:status', onboardingState);
  handle('onboarding:request', (_e, kind: unknown) => {
    const kinds: PermissionKind[] = ['screen', 'accessibility', 'microphone', 'helperAccessibility'];
    if (typeof kind !== 'string' || !kinds.includes(kind as PermissionKind)) return 'unknown';
    return request(kind as PermissionKind, helper?.requestTrust, helper?.requestCapture);
  });
  handle('onboarding:open', (_e, url: unknown) => {
    // Only the two links the guide offers. An IPC channel that opens any URL the renderer names
    // is a channel that opens any URL anything reaching the renderer names.
    const allowed = ['https://ollama.com/download', 'https://platform.openai.com/api-keys'];
    if (typeof url === 'string' && allowed.includes(url)) void shell.openExternal(url);
  });
  ipcMain.on('onboarding:finish', () => {
    save({ onboarded: true });
    release();
    onboarding?.hide();
    if (win) chat?.show(win);
  });
  ipcMain.on('onboarding:open', () => onboarding?.show());
  // The letter put away. No chat opens: the letter tells them to summon her.
  ipcMain.on('onboarding:gifted', () => {
    save({ onboarded: true });
    release();
    onboarding?.hide();
  });

  // Interact's switches ask macOS as they turn on: the microphone for voice, recording for her eyes.
  handle('settings:access', () => {
    const p = permissions();
    return { screen: p.screen, microphone: p.microphone };
  });
  handle('settings:request', (_e, kind: unknown) => {
    if (kind !== 'screen' && kind !== 'microphone') return 'unknown';
    return request(kind, helper?.requestTrust, helper?.requestCapture);
  });

  ipcMain.on('settings:open', () => settings?.show());
  ipcMain.on('settings:close', (e) => (panel?.owns(e.sender) ? panel.close() : settings?.hide()));
  // A triforce piece: its page beside the pill. The pill's box arrives in the chat window's own
  // coordinates and is placed on screen here.
  ipcMain.on('panel:open', (_e, msg: unknown) => {
    const m = msg as { page?: unknown; pill?: { x?: unknown; y?: unknown; width?: unknown; height?: unknown }; side?: unknown; from?: { x?: unknown; y?: unknown } };
    const pages = ['navi', 'interact', 'actions', 'diagnostics'];
    const at = chat?.bounds();
    const p = m?.pill;
    if (!at || typeof m?.page !== 'string' || !pages.includes(m.page) || !p) return;
    const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const pill = { x: Math.round(at.x + n(p.x)), y: Math.round(at.y + n(p.y)), width: Math.round(n(p.width)), height: Math.round(n(p.height)) };
    const from = { x: Math.round(at.x + n(m.from?.x)), y: Math.round(at.y + n(m.from?.y)) };
    panel?.toggle(m.page, pill, m.side === 'above' ? 'above' : 'below', from);
  });
  ipcMain.on('panel:size', (e, height: unknown) => {
    if (panel?.owns(e.sender) && typeof height === 'number') panel.fit(height);
  });

  // Where her brain lives (NAV-165): the speed check, and the facts the statement is built from.
  handle('brain:check', () => askCore<BrainCheckResult>('brain:check'));
  // What she cannot do right now (NAV-167), and a refresh of the permissions it depends on.
  // A permission is changed in System Settings, where nothing tells this app: look now and then.
  setInterval(() => { void sendAbilityState(); }, 15_000).unref();
  handle('abilities:list', async () => {
    await sendAbilityState();
    return askCore<Ability[]>('abilities:list');
  });
  handle('brain:facts', async (): Promise<BrainFacts> => {
    const s = load();
    const [model, info] = await Promise.all([
      askCore<ModelInfo>('model:info').catch(() => null),
      askCore<{ telegram: boolean }>('brain:info').catch(() => null),
    ]);
    return {
      home: brainHome(s.coreUrl),
      // Settings are the fallback only for her own computer; a brain elsewhere that did not answer is unknown.
      model: model ?? (brainHome(s.coreUrl) === 'here' ? modelInfoOf(s) : null),
      telegram: info?.telegram === true,
    };
  });

  // The Navi app on the phone (ADR 0003): what to type into it. The token is shown here on purpose,
  // because a person has to copy it to the phone; it is made the first time it is asked for.
  handle('phone:details', () => {
    if (!load().phoneAccess) return null;
    return { address: tailscaleAddress(), port: LOCAL_CORE_PORT, token: phoneToken() };
  });

  // Connect now: she starts again, as a body for the Navi at the address just saved.
  handle('app:relaunch', () => {
    app.relaunch();
    app.quit();
  });
  handle('devices:list', () => askCore('devices:list').catch(() => []));
  handle('mcp:list', () => askCore('mcp:list'));
  handle('mcp:save', (_e, server: unknown) => askCore('mcp:save', server));
  handle('mcp:remove', (_e, name: string) => askCore('mcp:remove', name));

  handle('settings:get', () => view(load()));
  handle('settings:save', (_e, patch: unknown) => {
    mindKnown = false;
    const before = load();
    const keys = registerKeys(save(patch), before);
    const next = keys.settings;
    // Everything that reads a setting once rather than per turn has to be told it changed.
    sendRates(next);
    sendVoiceSettings(next);
    applyTalkKey(next);
    speaker?.stop();
    speaker = buildSpeaker(next);
    sendPresenceSettings(next);
    sendModelSettings(next);
    void sendAbilityState();
    sendNeeds();
    // Vision adds or withholds her screen tools; core is told at once, not next connect.
    link?.caps(desktopCapabilities());
    return { view: view(next), keyProblems: keys.problems };
  });

  /**
   * The calendar connection (NAV-108). Nothing here yet calls `connect` or `disconnect` on its
   * own; that button is NAV-113's, and this is the IPC surface for it to call.
   */
  const calendarConnection = createCalendarConnection({
    clientId: CALENDAR_CLIENT_ID,
    clientSecret: CALENDAR_CLIENT_SECRET,
    port: CALENDAR_OAUTH_PORT,
    tokenStore: createCalendarTokenStore(),
    openUrl: (url) => void shell.openExternal(url),
  });

  /**
   * The commitment cache (NAV-117). Keeps the next 24 hours current on a slow timer, plus a forced
   * refresh right before NAV-110 or NAV-111 needs to decide something. `enabled` is just "is a
   * calendar connected" until NAV-113 adds a pause switch — this hook is where that plugs in.
   */
  calendarSync = createCalendarSync({
    read: loadCalendarCache,
    write: (next) => {
      saveCalendarCache(next);
      void askCore('calendar:cache', next).catch(() => undefined);
      // Arms a leave-by note for every commitment as it appears, and drops one already armed
      // for a commitment that just vanished (cancelled, declined, aged out) — NAV-114.
      saveLeaveBy(reconcileLeaveByNotes(next, loadLeaveBy(), Date.now()));
      leaveByReminders?.refresh();
    },
    ensureAccessToken: () => calendarConnection.ensureAccessToken(),
    // Connected is necessary but not sufficient: NAV-113's one-click pause has to stop reads too,
    // and it is checked fresh here rather than cached, the same reason `allowedApps` is read per
    // call in the gate above — a settings change takes effect without a restart.
    enabled: () => calendarConnection.status().state === 'connected' && ambientEnabled(load()),
  });
  handle('calendar:status', () => calendarConnection.status());
  handle('calendar:connect', async () => {
    const status = await calendarConnection.connect();
    if (status.state === 'connected') void calendarSync?.refreshNow();
    return status;
  });
  /**
   * The Mac's own Mail, Calendar, Contacts and Messages (12 Dec 2026). Connecting asks each app
   * once, which is when macOS shows "Navi wants to control Mail"; what it allowed is kept, and the
   * tools for those apps are offered to core at once.
   */
  handle('mac:connect', async () => {
    const results = await macConnector.connect();
    const allowed = MAC_APPS.filter((a) => results[a] === 'allowed');
    save({ macApps: allowed.join(', ') });
    link?.caps(desktopCapabilities());
    return { apps: allowed, line: macStatusLine(results), refused: MAC_APPS.filter((a) => results[a] === 'not-allowed') };
  });
  handle('mac:automation-settings', () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Automation'));
  handle('calendar:disconnect', async () => {
    await calendarConnection.disconnect();
    calendarSync?.stop();
    clearCalendarCache();
    clearLeaveBy();
    leaveByReminders?.refresh();
  });

  /**
   * "Delete all data" (NAV-113): section 5's own stores, and only those. The connection itself is
   * untouched — that is what "Disconnect" above is for — this clears what has been read and
   * cached, which resyncs from Google on its own the next time reading is allowed. The activity
   * and judgement logs (NAV-118) are in-memory, not on disk, but they are still hers to clear —
   * NAV-115's durable, per-subject remark log is a separate store this does not touch yet.
   */
  handle('ambient:deleteData', () => {
    clearCalendarCache();
    clearLeaveBy();
    leaveByReminders?.refresh();
    activityLog = [];
    link?.clearLogs();
  });

  activitySignal = createActivitySignal({
    // Read lazily: `helper` does not exist yet at this point in startup, the same reason
    // `guidance`'s `speak` closes over `speaker` before it exists either — safe, because nothing
    // polls until `.start()` runs, well after both are assigned.
    frontmostApp: () => helper?.port.frontmostApp() ?? Promise.resolve(null),
    enabled: () => ambientEnabled(load()),
    onChange: (event) => {
      activityLog = recordActivity(activityLog, event);
      link?.activity(event);
    },
  });

  /**
   * The "what Navi sees" panel (NAV-118): everything already known, read straight from the logs
   * and the caches above. No model call and no network request of its own — it is a read of state
   * this file already keeps, not a new observation.
   */
  handle(
    'ambient:snapshot',
    async (): Promise<AmbientSnapshot> => ({
      calendar: loadCalendarCache(),
      calendarStatus: calendarConnection.status(),
      activity: activityLog,
      judgements: await askCore<OutcomeLog>('outcomes:get').then((log) => log.decisions.map(toJudgement), () => []),
      hasCloudProvider: judgementProvider(load()) !== null,
    }),
  );

  /**
   * The outcome log's mutes (NAV-115), surfaced in Settings. Read-only history plus the two mute
   * lists; unmuting is the only edit offered from here — the bubble's "Stop bringing this up" is
   * still the only way to add a subject mute, but an activity can be muted directly by name too,
   * for a remark that has not happened yet.
   */
  for (const name of ['outcomes:get'] as const) handle(name, () => askCore(name));
  for (const name of ['outcomes:unmuteSubject', 'outcomes:unmuteActivity', 'outcomes:muteActivity'] as const) {
    handle(name, (_e, arg: unknown) => askCore(name, typeof arg === 'string' ? arg : ''));
  }

  /**
   * The leave-by reminder (NAV-114). Time to leave is arithmetic, not an opinion, so this reuses
   * `main/reminders.ts` rather than a second timer or a model call — `reconcileLeaveByNotes`
   * above is what keeps this store in step with the commitment cache; this is only the timer and
   * how she says it once a leave-by moment actually arrives.
   */
  leaveByReminders = createReminders({
    read: loadLeaveBy,
    write: (next) => saveLeaveBy(next),
    fire: async (due) => {
      const emotion = await askCore<EmotionState>('emotion:get').then((state) => state.emotion, () => NEW_NAVI.emotion);
      const said = due.map((note) => ({ note, text: leaveByMessage(emotion, note.text) }));
      for (const { text } of said) {
        // Same path as NAV-100's reminders: kept in the transcript, never steals focus (NAV-112).
        chat?.send('chat:event', { type: 'reminder', text });
        if (voiceOn()) {
          speaker?.push(`${text} `);
          void speaker?.finish();
        }
      }
      const [first, ...rest] = said;
      if (win && first) {
        const text = rest.length === 0 ? first.text : `${first.text} (+${rest.length} more)`;
        activeRemarkId = null;
        bubble?.show(win, { text: `⏰ ${text}` });
      }
      win?.webContents.send('summoned');
    },
  });
  // Picks up anything already in a cache loaded from a previous session that was never armed.
  saveLeaveBy(reconcileLeaveByNotes(loadCalendarCache(), loadLeaveBy(), Date.now()));

  /**
   * The Settings viewers read core's own data over the socket (ADR 0002 § 3, `query`): the memory
   * viewer (NAV-93), notes (NAV-100, no reset — they are the user's own words, removed one at a
   * time), the emotion line and the last prompt (NAV-35). Each handler just forwards to core.
   */
  for (const name of ['memory:get', 'memory:reset', 'notes:get', 'prompt:last', 'sessions:get']) {
    handle(name, () => askCore(name));
  }
  for (const name of ['memory:forget', 'memory:remember', 'notes:delete']) {
    handle(name, (_e, arg: unknown) => askCore(name, typeof arg === 'string' ? arg : ''));
  }
  handle('emotion:get', async () => describe(await askCore<EmotionState>('emotion:get')));
  handle('emotion:reset', async () => describe(await askCore<EmotionState>('emotion:reset')));
  // The numbers behind the emotion line, for Settings › Diagnostics. Read only.
  handle('feelings:get', async () => feelingsGuide(await askCore<EmotionState>('emotion:get')));
  handle('restless:view', () => askCore('restless:view').catch(() => null));
  handle('senses:list', () => senses.list());
  handle('clipboard:write', (_e, text: unknown) => {
    if (typeof text === 'string') clipboard.writeText(text);
  });

  /**
   * A new user gets the guide, once. Everyone else gets a fairy.
   *
   * Deferred to the overlay finishing its load so the guide opens over a Navi who is already on
   * screen: the window is about her, and appearing before she does reads as a setup wizard for
   * something you have not met.
   */
  if (!current.onboarded) {
    win.webContents.once('did-finish-load', () => onboarding?.show());
  }
  // Nobody gets a list of what is missing at launch: she says what she can't do when asked about
  // it, not as her opening line.

  /**
   * The safety gate (NAV-91). It has nothing to gate yet — NAV-90's helper does not exist — and
   * it is here first on purpose: a gate written after the capability is a gate written to let
   * the existing behaviour through. When the write tools arrive they call `gate.attempt` and do
   * nothing else about safety.
   */
  gate = createGate({
    allowedApps: () =>
      load()
        .allowedApps.split(',')
        .map((a) => a.trim())
        .filter((a) => a !== ''),
    confirm: (action, decision) =>
      new Promise<boolean>((resolve) => {
        const id = nextConfirmation--;
        pendingConfirmations.set(id, resolve);
        // Her asking is her speaking: the card shows beside her without taking the keyboard.
        if (win && !chat?.isOpen()) chat?.speak(win);
        chat?.send('chat:event', {
          type: 'confirm',
          id,
          action: action.name,
          app: action.app ?? '',
          detail: action.detail ?? '',
          reason: decision.reason,
          // A send (agent/mac-tools.ts) shows exactly what will go, as an MCP card does.
          ...(action.server !== undefined ? { server: action.server, tool: action.name } : {}),
          ...(action.args !== undefined ? { args: action.args } : {}),
        });
      }),
    // The user must always know when she is reaching outside her own window.
    onActing: (acting) => win?.webContents.send('acting', acting),
    onAudit: (entry) => console.log('action:', entry.verdict, entry.action.name, entry.reason),
  });

  /**
   * The native helper (NAV-90). Spawned here rather than lazily on first use: a missing or
   * unbuilt binary should surface once, at startup, the same way a missing permission does — not
   * as a surprise on the first `observe_ui` call mid-conversation.
   *
   * `gate.attempt` is passed straight through as `act_on_ui`'s gate dependency. `shared/policy.ts`
   * decides, `gate.ts` remembers and confirms; this file wires the one to the other and nothing
   * about safety is decided here or in `agent/ui.ts`.
   */
  helper = startHelper();
  applyTalkKey(current);
  const uiTools = createUiTools({
    port: helper.port,
    gate: { attempt: (action) => gate!.attempt(action), stops: () => gate?.stops() ?? 0 },
    // A click by id lands on an item from her look this turn.
    item: (id) => screenTools.item(id),
    // The screen read before and after a click, so its result says what the click changed.
    watch: { snapshot: (at) => screenTools.snapshot(at), since: (before, at) => screenTools.since(before, at) },
    // Their hand on the mouse while she steers it is a touch, felt like any other (emotions.md §14).
    felt: (steering) => {
      const touched = touchFromSteering(steering, Date.now());
      if (touched) touch?.feel(touched);
    },
    // The app under her click comes forward first, as it would under their own click.
    bringForward: (app) => bringAppForward(createRunner(), app.bundleId),
  });

  /**
   * The tool host (ADR 0002 § 5): what core may route to this machine. Every `act_on_ui` call still
   * goes through `gate.attempt`, so the NAV-91 check, confirm and halt apply to routed writes too.
   */
  // She asks for what she lacks in conversation (first run has no checklist). Accessibility covers
  // both Navi's own trust and the helper's, since she cannot act in apps without either.
  const permissionTool = createPermissionTool({
    request: async (permission) => {
      const state = await request(permission, helper?.requestTrust, helper?.requestCapture);
      if (permission === 'accessibility') await request('helperAccessibility', helper?.requestTrust);
      return state;
    },
  });
  // She shows them where to set something up: that page's piece glows until they open it.
  const settingsHint = createSettingsHintTool({
    show: (page) => {
      askedPieces.add(PAGE_PIECE[page]!);
      sendNeeds();
    },
  });
  // Opening and quitting apps: through the same gate, so the kill switch stops them too.
  // She flies to what she is about to press (the app's Dock icon, a window's button) and then
  // presses it. Bounded, so a flight that never lands cannot hold the action up.
  const approach = (spot: { x: number; y: number }): Promise<void> =>
    Promise.race([follow?.flyTo(spot, { hold: 300 }) ?? Promise.resolve(), new Promise<void>((r) => setTimeout(r, 4000))]);
  appPort = createMacApps({
    runner: createRunner(),
    sure,
    desk: {
      dockItems: () => helper!.dockItems(),
      appWindows: (pid, reach) => helper!.appWindows(pid, reach),
      windowAction: (id, action) => helper!.windowAction(id, action),
    },
  });
  const appTools = createAppTools({
    port: appPort,
    gate: { attempt: (action) => gate!.attempt(action) },
    approach,
    // She says what she is about to do first (agent/loop.ts `announce`); with her voice on, the
    // action starts once she is audibly saying it and runs alongside her words. Bounded, so a
    // stuck voice cannot hold the action.
    before: () => (voiceOn() && speaker
      ? Promise.race([speaker.talking?.() ?? Promise.resolve(), new Promise<void>((r) => setTimeout(r, 4000))])
      : Promise.resolve()),
    // "Open my chat with Mum in WhatsApp" in one call: the same look and the same click by id she
    // would make herself, so the gate and the click's own checks apply. The app may still be
    // drawing its window, so a look that finds nothing is tried once more a little later.
    openChat: async (app, words) => {
      const look = screenTools.tools.find((t) => t.schema.name === 'look_at_screen');
      const click = uiTools.find((t) => t.schema.name === 'act_on_ui');
      if (!look || !click) return { content: 'No chat was clicked: she cannot read or click in apps here.' };
      // Each step is logged with how long it took (12 December 2026: one of these took two minutes
      // and nothing said which). A look that does not come back in time counts as having seen nothing.
      const started = Date.now();
      const step = (what: string): void => console.log(`open chat: ${what} at +${Date.now() - started} ms`);
      step(`${app} is open; looking for "${words}"`);
      // A choice she asked about last time, settled by what they said since (Nico, 16 Dec 2026):
      // the option nearest their words by meaning; failing that, no answer, which is her guess at
      // middle Courage and nothing at low.
      let prefer: string | undefined;
      const asked = pendingChoice !== null && pendingChoice.app === app && Date.now() - pendingChoice.at < CHOICE_KEEP_MS ? pendingChoice : null;
      pendingChoice = null;
      if (asked) {
        const scores = await ranker(`${callSaid} ${words}`, asked.options).catch(() => null);
        const order = scores ? asked.options.map((o, i) => ({ o, s: scores[i]! })).sort((a, b) => b.s - a.s) : [];
        if (order.length > 1 && order[0]!.s - order[1]!.s >= CHOICE_MARGIN) prefer = order[0]!.o;
        else if (asked.silence === 'guess') prefer = asked.best;
        step(`the choice asked last time: ${prefer ? `taking "${prefer}"` : 'no answer, so it is left'}`);
      }
      const c = feelingsNow?.courage ?? 0.5;
      // Her asking is her speaking: the card shows beside her without taking the keyboard.
      const askCard = (question: string, options: readonly string[], waitMs: number, none?: string): Promise<number | 'none' | null> => new Promise((resolve) => {
        const id = nextConfirmation--;
        const timer = setTimeout(() => {
          if (!pendingChoices.delete(id)) return;
          chat?.send('chat:event', { type: 'confirmClosed', id });
          resolve(null);
        }, waitMs);
        pendingChoices.set(id, (answer) => { clearTimeout(timer); resolve(answer); });
        if (win && !chat?.isOpen()) chat?.speak(win);
        chat?.send('chat:event', { type: 'choose', id, question, options: [...options], ...(none ? { none } : {}) });
      });
      const shownRoute = chatRoutes.get(app);
      // A trial of "show me" with nothing missed first (NAVI_SHOW_ME_FIRST=1): the card at once.
      if (process.env.NAVI_SHOW_ME_FIRST === '1' && !shownRoute && helper) {
        const shown = await showMe(app, words, askCard, step, chatRoutes);
        if (shown) return shown;
      }
      const out = await openChatChain({
        look: (args) => Promise.race([
          look.run(args),
          new Promise<ToolResult>((r) => setTimeout(() => r({ content: `${app}'s window could not be read in time.`, isError: true }), CHAT_LOOK_MS)),
        ]),
        click: (id) => click.run({ op: 'click', id, press: true }),
        type: (id, text, submit) => click.run({ op: 'type', id, text, replace: true, ...(submit ? { submit: true } : {}) }),
        item: (id) => { const it = screenTools.item(id); return it.ok ? { id, label: it.label, secure: it.secure, ocr: it.source === 'ocr', y: it.rect.y, bottom: it.rect.y + it.rect.height } : null; },
        wait: (ms) => new Promise((r) => setTimeout(r, ms)),
        log: step,
        courage: () => (c > 0.66 ? 'high' : c < 0.33 ? 'low' : 'middle'),
        point: async (id) => { await screenTools.tools.find((t) => t.schema.name === 'point_to')?.run({ id }); },
        // Her asking is her speaking: the card shows beside her without taking the keyboard.
        choose: (question, options, waitMs) => askCard(question, options, waitMs),
        remembered: (a, w) => chatPicks.get(a, w),
        remember: (a, w, t) => chatPicks.set(a, w, t),
        // The chain's own keys need no card (Nico, 16 Dec 2026), but only into this app, in front,
        // and never into a secure field.
        shortcut: (combo) => chainKeys(app, () => helper!.port.key(combo), `Pressed ${combo}.`),
        typeFocused: (text) => chainKeys(app, () => helper!.port.typeText(text), 'Typed.'),
        // The app's own jump command, from its menus (Nico, 16 Dec 2026): pressed there, by its
        // key when the press is refused.
        jump: async () => {
          if (!helper) return null;
          const front = await chainKeys(app, async () => {}, '');
          if (front.isError) return front;
          const commands = await helper.menuCommands().catch(() => []);
          const found = await findJumpCommand(commands, ranker);
          if (!found) return null;
          const name = `${found.command.menu} > ${found.command.title}`;
          step(`jump command: ${name}${found.combo ? ` (${found.combo})` : ''}, ${found.score.toFixed(2)}`);
          // Its check: a field that did not have the keyboard before has it now (trial 17: the
          // menu press left it in the open chat's message box, and the name went there).
          const was = await helper.focusedElement().catch(() => null);
          // Open already (a route got this far): a box that is no text field has the keyboard.
          if (was?.role === 'other' && was.name) return { content: `The keyboard is in "${was.name}" already.` };
          // A field: a text field, or what macOS names no further (Slack's switcher box is a
          // combo box, trial 18); never a row, button or list. Read twice: Slack draws it late.
          const moved = async (): Promise<Awaited<ReturnType<HelperHandle['focusedElement']>>> => {
            for (const ms of [400, 900]) {
              await new Promise((r) => setTimeout(r, ms));
              const now = await helper!.focusedElement().catch(() => null);
              const field = now?.role === 'textField' || now?.role === 'other';
              if (now && field && (now.name !== was?.name || now.role !== was?.role)) return now;
            }
            return null;
          };
          const pressed = await helper.pressMenuCommand(found.command.menu, found.command.title).then(() => true, () => false);
          let focus = pressed ? await moved() : null;
          let how = `Pressed ${name} in the menu.`;
          if (!focus && found.combo) {
            const k = await chainKeys(app, () => helper!.port.key(found.combo!), '');
            if (k.isError) return k;
            focus = await moved();
            how = `Pressed ${found.combo} (${name}).`;
          }
          if (!focus) return { content: `${name} was ${pressed ? 'pressed' : 'tried'}, but no new field to type in took the keyboard.`, isError: true };
          return { content: `${how} The keyboard is in ${focus.name ? `"${focus.name}"` : 'a text field'}.` };
        },
        focused: async () => (await helper?.focusedElement().catch(() => null))?.name ?? null,
        route: () => shownRoute,
      }, app, words, {
        ...(prefer ? { prefer } : {}),
        onChoice: (choice) => { pendingChoice = { ...choice, at: Date.now() }; },
      });
      step(out.isError ? `missed: ${out.content.slice(0, 200)}` : 'done');
      // A route they showed that no longer gets there is forgotten.
      if (out.isError && shownRoute) { chatRoutes.set(app, null); step('the route they showed did not get there; forgotten'); }
      // Missed: she asks them to show her (Nico, 16 Dec 2026), and watches only if they say yes.
      if (out.isError && helper) {
        const shown = await showMe(app, words, askCard, step, chatRoutes);
        if (shown) return shown;
      }
      return out;
    },
  });
  // Finding, opening, copying and pasting (agent/files.ts): the same gate, and the same wait for her words.
  const fileTools = createFileTools({
    port: createMacFiles({
      runner: createRunner(),
      sure,
      writeClipboard: (text) => clipboard.writeText(text),
      pasteKey: () => helper!.port.key('cmd+v'),
      focus: () => helper!.port.focusedElementSecure(),
    }),
    gate: { attempt: (action) => gate!.attempt(action) },
    // "Paste it into Notes" in one call: the same bringing forward as switch_to_window.
    front: async (app) => {
      const out = await appPort!.window(app, 'front', approach);
      return out.ok ? { ok: true, name: out.name } : { ok: false, reason: out.reason };
    },
    before: () => (voiceOn() && speaker
      ? Promise.race([speaker.talking?.() ?? Promise.resolve(), new Promise<void>((r) => setTimeout(r, 4000))])
      : Promise.resolve()),
  });
  // Mail, Calendar and Messages on this Mac (agent/mac-tools.ts): the same gate, and the same wait for her words.
  const macConnector = createMacConnector(createRunner());
  const macTools = createMacTools({
    port: macConnector,
    gate: { attempt: (action) => gate!.attempt(action) },
    before: () => (voiceOn() && speaker
      ? Promise.race([speaker.talking?.() ?? Promise.resolve(), new Promise<void>((r) => setTimeout(r, 4000))])
      : Promise.resolve()),
  });
  const macCapabilityOf: Record<string, Capability> = {
    read_email: MAC_CAPABILITY.Mail as Capability,
    send_email: MAC_CAPABILITY.Mail as Capability,
    read_calendar: MAC_CAPABILITY.Calendar as Capability,
    send_text_message: MAC_CAPABILITY.Messages as Capability,
  };
  // Claude as her hands (experiment, off unless `claudeHands`): one job at a time, through her own
  // tools and this gate. A job's clicks reset the per-turn write budget at each of Claude's steps;
  // HANDS_MAX_TURNS bounds the whole job instead. The stop key ends it.
  const handsFolder = join(homedir(), 'Documents', 'Navi');
  /** Every job Claude ran, for the trial through her to read back. */
  const handsLog: HandsOutcome[] = [];
  const runHandsJob = async (job: string): Promise<HandsOutcome> => {
    mkdirSync(handsFolder, { recursive: true });
    const allowedMac = macCapabilities(allowedMacApps(load().macApps));
    const stopsAtStart = gate?.stops() ?? 0;
    const out = await runHands(job, {
      tools: handsTools([
        ...screenTools.tools, ...uiTools, ...appTools, ...fileTools,
        ...macTools.filter((t) => allowedMac.includes(macCapabilityOf[t.schema.name]!)),
      ]),
      model: load().claudeHandsModel,
      cwd: handsFolder,
      // claude.env beside core's default data, as told to Nico; else Claude Code's own login.
      env: handsEnv(dataDir({ env: {} })),
      beginStep: () => gate?.beginTurn(),
      stopped: () => (gate?.stops() ?? 0) !== stopsAtStart,
      log: (line) => console.log(line),
    });
    handsLog.push(out);
    console.log(`hands: ${out.ok ? 'done' : 'failed'} in ${out.ms} ms, ${out.turns} turns, ${out.calls.length} calls, $${out.costUsd.toFixed(3)}, ${out.model}: ${out.text.slice(0, 300)}`);
    return out;
  };
  const handsTool = createHandsTool({ run: runHandsJob, busy: (on) => win?.webContents.send('acting', on) });
  // With the setting on, her act_on_ui and "open the chat" are carried out by Claude: she still
  // chooses them, with their words beside her step (Nico, 16 Dec 2026).
  // `navi` types the trial's jobs to her with Claude as her hands; `navi-local` types them to her
  // with Claude off, so her own chains do the work (16 Dec 2026).
  const trialThroughHer = process.env.NAVI_HANDS_TRIAL_VIA === 'navi' || process.env.NAVI_HANDS_TRIAL_VIA === 'navi-local';
  const handsOn = (): boolean => load().claudeHands || process.env.NAVI_HANDS_TRIAL_VIA === 'navi';
  let callSaid = '';
  const carry = (tool: Tool): Tool => ({
    ...tool,
    async run(args) {
      if (!handsOn() || !carried(tool.schema.name, args)) return tool.run(args);
      const step = stepText(tool.schema.name, args, (id) => {
        const found = screenTools.item(id);
        return found.ok ? found.label : null;
      });
      win?.webContents.send('acting', true);
      try {
        return carriedText(await runHandsJob(stepJob(callSaid, step)), step);
      } finally {
        win?.webContents.send('acting', false);
      }
    },
  });
  if (process.env.NAVI_HANDS_TRIAL) {
    const trialFile = process.env.NAVI_HANDS_TRIAL;
    setTimeout(() => {
      void runHandsTrial(trialFile, {
        run: async (job) => {
          win?.webContents.send('acting', true);
          try { return await runHandsJob(job); } finally { win?.webContents.send('acting', false); }
        },
        beginTurn: () => { gate?.beginTurn(); screenTools.beginTurn(); },
        look: () => screenTools.tools.find((t) => t.schema.name === 'look_at_screen')!.run({}),
        ...(trialThroughHer ? {
          ask: async (text: string) => {
            const from = handsLog.length;
            const reply = new Promise<string>((resolve) => {
              doneWaiters.push(resolve);
              setTimeout(() => resolve('(no reply in 5 minutes)'), 300_000);
            });
            await sendToHer(text);
            return { reply: await reply, outcomes: handsLog.slice(from) };
          },
        } : {}),
        logDir: LOG_DIR,
        log: (line) => console.log(line),
      }).catch((err: unknown) => console.log(`hands trial: ${err instanceof Error ? err.message : String(err)}`));
    }, 10_000);
  }
  // Her DuckDuckGo search, here so its check can be shown to them (main/web-check.ts).
  const webCheck = createWebCheck((line) => console.log(line));
  const searchWeb = createWebTools({ fetch: webCheck.fetch, showCheck: webCheck.showCheck, log: (line) => console.log(line) })
    .find((t) => t.schema.name === SEARCH_WEB)!;
  // The same search for play, which never shows the check: nobody is there to pass it.
  const quiet = createWebTools({ fetch: webCheck.fetch, log: (line) => console.log(line) }).find((t) => t.schema.name === SEARCH_WEB)!;
  const searchWebQuiet = { ...quiet, schema: { ...quiet.schema, name: SEARCH_WEB_QUIET } };
  const toolHost = createToolHost({
    tools: [
      ...screenTools.tools.map((tool) => ({ capability: 'screen' as const, tool })),
      { capability: 'pointing', tool: guideTool },
      ...uiTools.map((tool) => ({ capability: 'ui' as const, tool: carry(tool) })),
      { capability: 'setup', tool: permissionTool },
      { capability: 'setup', tool: settingsHint },
      ...appTools.map((tool) => ({ capability: 'apps' as const, tool: carry(tool) })),
      ...fileTools.map((tool) => ({ capability: 'apps' as const, tool })),
      { capability: 'web', tool: searchWeb },
      { capability: 'web', tool: searchWebQuiet },
      ...macTools.map((tool) => ({ capability: macCapabilityOf[tool.schema.name]!, tool })),
      { capability: HANDS_CAPABILITY as Capability, tool: handsTool },
    ],
    enabled: () => [
      ...(load().seeScreen ? ['screen', 'pointing', 'ui', 'setup', 'apps', 'web'] as const : ['pointing', 'ui', 'setup', 'apps', 'web'] as const),
      ...(macCapabilities(allowedMacApps(load().macApps)) as Capability[]),
      ...(handsOn() ? [HANDS_CAPABILITY as Capability] : []),
    ],
    freeze: (sample) => screenTools.freeze(sample),
    beginTurn: () => { gate?.beginTurn(); screenTools.beginTurn(); },
    result: (callId, outcome) => link?.result(callId, outcome),
    context: (c) => { callSaid = typeof c['said'] === 'string' ? c['said'] : ''; },
    observed: (tool, ok, content) => {
      const line = sightLine(tool, ok, content);
      if (line !== null) senses.add('sight', line);
    },
  });
  /** What this desktop offers core: its tools, and answering her Settings for the phone. */
  const desktopCapabilities = (): string[] => [...toolHost.capabilities(), SETTINGS_CAPABILITY];

  // Sweeps anything that came due while the app was closed, then arms for the next one.
  leaveByReminders.start();

  // Only arms a timer at all when a calendar is already connected — nothing to sync otherwise.
  calendarSync.start();

  // `enabled()` is what actually decides whether this reads anything (NAV-113's pause switch and
  // the watch-list setting); starting it unconditionally matches `calendarSync` right above.
  activitySignal.start();

  // What she is told of their attention (emotions.md §13): idle time while presence is on, the
  // app in front only if she may notice, its window's title only if she may also see the screen.
  // Banners are gone in seconds: kept a while for a look, and the newest handed to her attention.
  notificationWatch.start();

  /** What she last noticed in front, so only a change is written to the senses log. */
  let noticed: { app?: string; title?: string } | null = null;
  attentionSignal = createAttention({
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    frontmostApp: () => helper?.port.frontmostApp() ?? Promise.resolve(null),
    title: async () => (await helper?.port.focusedWindow(0))?.title ?? null,
    enabled: () => ambientEnabled(load()),
    mayNotice: () => true,
    maySee: () => load().seeScreen,
    // Never the deny list, and never herself: packaged, or Electron under `npm start`.
    denied: (bundleId) => [...DENIED_APPS, 'com.navi.desktop', 'com.github.electron'].includes(bundleId.trim().toLowerCase()),
    send: (report) => {
      for (const line of noticeLines(noticed, report)) senses.add('notice', line);
      noticed = report.app === undefined ? noticed : { app: report.app, ...(report.title ? { title: report.title } : {}) };
      void askCore('attention', report).catch(() => undefined);
    },
    notification: () => notificationWatch.fresh(),
  });
  attentionSignal.start();

  // Fatigue's meter (shared/fatigue.ts): the Mac's strain, once a minute. Only to a core on this
  // Mac: its model is the one using this Mac's memory, and the one the hard stop unloads.
  if (process.platform === 'darwin') {
    powerMonitor.on('lock-screen', () => { screenLocked = true; });
    powerMonitor.on('unlock-screen', () => { screenLocked = false; });
    strain = createStrain({
      run: (command, args) => new Promise((resolve, reject) => {
        execFile(command, args, { timeout: 5000 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
      }),
      thermal: () => powerMonitor.getCurrentThermalState(),
      onBatteryPower: () => powerMonitor.isOnBatteryPower(),
      onScreen: () => !screenLocked && !!win && !win.isDestroyed() && win.isVisible(),
      appMb: () => app.getAppMetrics().reduce((kb, m) => kb + m.memory.workingSetSize, 0) / 1024,
      pid: process.pid,
      totalMb: totalmem() / 1024 / 1024,
      cpuTimes: () => cpuTimesOf(cpus()),
      loadedModelMb: async () => {
        const s = load();
        if (!modelIsLocal(s)) return null;
        const res = await fetch(new URL('/api/ps', s.ollamaBaseUrl), { signal: AbortSignal.timeout(3000) });
        if (!res.ok) return null;
        const body = (await res.json()) as { models?: Array<{ size?: unknown }> };
        if (!Array.isArray(body.models)) return null;
        const bytes = body.models.reduce((n, m) => n + (typeof m.size === 'number' ? m.size : 0), 0);
        return Math.round(bytes / 1024 / 1024);
      },
      send: async (report) => { if (core?.mode === 'local') await askCore('strain', report); },
      today: async () => (core?.mode === 'local' ? (await askCore<{ days: string[] }>('fatigue:view')).days[0] ?? null : null),
      log: (line) => console.log(line),
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
    });
    strain.start();
  }

  // No setup nags on her own (no weekly "connect your calendar" or "add a cloud key" bubble):
  // what she is missing is something she says when asked, not how she opens.

  powerMonitor.on('resume', () => sendWake('resume'));

  // The overlay is the app. It has no frame and cannot be closed by hand, but if it ever goes
  // away the hidden windows must not keep the process alive with nothing on screen.
  win.on('closed', () => {
    // Forgotten before quitting: a summon key or a late event arriving in between otherwise sends
    // to a window that is gone ("Object has been destroyed").
    win = null;
    globalShortcut.unregisterAll();
    app.quit();
  });

  /**
   * Choose a core and join it (ADR 0002 § 3, and the owner's request: the configured one if it
   * answers, otherwise one of our own on loopback). A drop afterwards changes the chat header and
   * nothing else — the fairy keeps floating, undimmed and awake.
   */
  const report = (state: 'remote' | 'local' | 'reconnecting'): void => {
    coreStatus = { state };
    chat?.send('core:status', coreStatus);
  };
  const stateOf = (resolved: ResolvedCore) => (state: LinkState, reason?: string): void => {
    if (state === 'live') {
      report(resolved.mode);
      // The link is back: any state word the chat was holding for a drop goes.
      chat?.send('chat:event', { type: 'presence', state: 'ready' });
      // Core may be new, or away while this ran: hand it what its loop obeys and the calendar it cannot read.
      sendPresenceSettings(load());
      sendModelSettings(load());
      void sendAbilityState(true);
      void askCore('calendar:cache', loadCalendarCache()).catch(() => undefined);
    } else if (state === 'reconnecting') {
      report('reconnecting');
    }
    if (reason) fail(classifyHere(reason, load()), reason);
  };
  void resolveCore({
    configured: { url: current.coreUrl, token: current.coreToken },
    probe: ({ url, token }) => probe(url, token, PROBE_TIMEOUT_MS),
    spawn: (command, args, options) => spawn(command, args, options),
    entry: join(__dirname, '../core/main.js'),
    port: LOCAL_CORE_PORT,
    dataDir: join(app.getPath('userData'), 'core'),
    logDir: LOG_DIR,
    ...(current.phoneAccess && brainHome(current.coreUrl) === 'here' ? { phone: { token: phoneToken() } } : {}),
  }).then((resolved) => {
    core = resolved;
    if (coreStopped) return resolved.stop();
    link = createCoreLink({
      url: resolved.url,
      token: resolved.token,
      capabilities: desktopCapabilities(),
      onEvent: (frame) => {
        lastTurn = frame.turn;
        const event = frame.event;
        if (event.type === 'user' && event.from !== SURFACE_ID) senses.add('user', event.text);
        else if (event.type === 'done' && !event.cancelled) senses.add('navi', event.text);
        if (event.type === 'done') for (const w of doneWaiters.splice(0)) w(event.cancelled ? '(cancelled)' : event.text);
        else if (event.type === 'remark') senses.add('navi', event.text);
        // Live in Settings › Diagnostics: her numbers as they move.
        if (event.type === 'emotion') void pushFeelings();
        surfaceEvents?.handle(frame);
      },
      onCall: (call) => void (call.tool === SETTINGS_TOOL ? answerRelay(call) : toolHost.handleCall(call)),
      onRemark: showRemark,
      onState: stateOf(resolved),
      store: createResumeStore(join(app.getPath('userData'), 'core-resume.json')),
    });
  }, (err: unknown) => {
    fail(classifyHere(err, load()), err);
  });
});

app.on('will-quit', (event) => {
  // A local core we started exits with us; a remote one only sees the socket close. Quit is held
  // until `stop()` has resolved, then runs again and falls through.
  if (!coreStopped) {
    coreStopped = true;
    link?.close();
    if (core) {
      event.preventDefault();
      void core.stop().finally(() => app.quit());
      return;
    }
  }
  globalShortcut.unregisterAll();
  leaveByReminders?.stop();
  calendarSync?.stop();
  activitySignal?.stop();
  notificationWatch.stop();
  attentionSignal?.stop();
  strain?.stop();
  guidance?.abort();
  speaker?.stop();
  clickThrough?.stop();
  touch?.stop();
  stanceHold?.stop();
  follow?.stop();
  cursor?.stop();
  helper?.stop();
});

// The overlay is the app. Closing it means quitting, including on macOS.
app.on('window-all-closed', () => app.quit());
