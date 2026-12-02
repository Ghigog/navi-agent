/**
 * Settings, and the prompt inspector.
 *
 * Two things in one window because they answer each other: almost every setting here ends up
 * as text in the prompt, and the Prompt tab is where you check that it did. NAV-85 built the
 * inspector for exactly this — the Godot build had no way to see its assembled prompt, which
 * is how two contradictory pointing instructions coexisted for months.
 *
 * There is no Save button. Fields commit on change, the way a preferences window does, and the
 * main process is what validates them — `shared/settings.ts` is the authority on what a frame
 * rate or a provider name may be, not this file.
 *
 * The API key is the one field that does not round-trip. The window is told whether a key is
 * set and never what it is (NAV-81), so it sends a key only when the user types a new one, and
 * a save from here cannot erase one it could not see.
 */

import type { SetupProgress, SetupStep } from '../shared/mind-setup.js';
import { keyLabel } from '../shared/onboarding.js';
import {
  BRAIN_ANSWERS, BRAIN_QUESTION, brainChoicePatch, brainStatement, describeBrainCheck, modelFieldsReadOnly, MODEL_SET_ELSEWHERE_COPY, MOVING_COPY,
  seenValue, unseenLeaves, type BrainCheckResult, type BrainFacts,
} from '../shared/brain.js';
import { abilityCopy, abilityName, cannot, type Ability } from '../shared/abilities.js';
import { cloudProviderToSelect, PROVIDERS, providerById, type ProviderId } from '../shared/providers.js';
import { entries, factTokens, FACT_BUDGET, MAX_EPISODES, type MemoryView } from '../shared/memory.js';
import { upcoming, type Notes } from '../shared/notes.js';
import { describeWhen } from '../shared/when.js';
import { describeEntry, type AuditEntry } from '../shared/policy.js';
import { statusMessage, type CalendarStatus } from '../shared/calendar-oauth.js';
import { AMBIENT_CAPTURE_STATEMENT } from '../shared/ambient.js';
import { nextCommitment } from '../shared/calendar.js';
import type { AmbientSnapshot } from '../shared/ambient-log.js';
import type { OutcomeLog } from '../shared/outcome-log.js';
import { copyDetails, describeDiagnostic, newestFirst, NO_DIAGNOSTICS, type DiagnosticEntry } from '../shared/diagnostics-view.js';

import type { PromptRecord } from '../prompt/inspector.js';
import { ollamaModelSuggestion } from '../shared/onboarding.js';
import type { McpServerView } from '../shared/protocol.js';
import type { SettingsView } from '../shared/settings.js';

declare global {
  interface Window {
    naviSettings?: {
      get(): Promise<SettingsView>;
      save(patch: Record<string, unknown>): Promise<{
        view: SettingsView;
        hotkeyRegistered: boolean;
        voiceHotkeyRegistered: boolean;
      }>;
      lastPrompt(): Promise<PromptRecord | null>;
      memory(): Promise<MemoryView>;
      memoryForget(id: string): Promise<MemoryView>;
      memoryRemember(text: string): Promise<MemoryView>;
      memoryReset(): Promise<MemoryView>;
      notes(): Promise<Notes>;
      noteDelete(id: string): Promise<Notes>;
      policyLog(): Promise<AuditEntry[]>;
      policyHalted(): Promise<boolean>;
      policyResume(): Promise<boolean>;
      calendarStatus(): Promise<CalendarStatus>;
      calendarConnect(): Promise<CalendarStatus>;
      calendarDisconnect(): Promise<void>;
      ambientDeleteData(): Promise<void>;
      ambientSnapshot(): Promise<AmbientSnapshot>;
      outcomes(): Promise<OutcomeLog>;
      outcomesUnmuteSubject(subject: string): Promise<OutcomeLog>;
      outcomesUnmuteActivity(activity: string): Promise<OutcomeLog>;
      outcomesMuteActivity(activity: string): Promise<OutcomeLog>;
      mcpList(): Promise<McpServerView[]>;
      mcpSave(server: Record<string, unknown>): Promise<McpServerView[]>;
      mcpRemove(name: string): Promise<McpServerView[]>;
      onMcpServers(cb: (servers: McpServerView[]) => void): void;
      emotion(): Promise<string>;
      resetEmotion(): Promise<string>;
      copy(text: string): Promise<void>;
      diagnostics(seen: boolean): Promise<DiagnosticEntry[]>;
      wake(): Promise<void>;
      brainCheck(): Promise<BrainCheckResult>;
      brainFacts(): Promise<BrainFacts>;
      abilities(): Promise<Ability[]>;
      abilities(): Promise<Ability[]>;
      openOnboarding(): void;
      onPage?(cb: (page: string) => void): void;
      mindStatus?(): Promise<MindStatus>;
      mindSetup?(): Promise<boolean>;
      onMindProgress?(cb: (p: SetupProgress) => void): void;
      close(): void;
    };
  }
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const saved = $('saved');
const warning = $('warning');
const relationship = $('relationship');
const keyInput = $<HTMLInputElement>('apiKey');
const cloudModelInput = $<HTMLInputElement>('cloudModel');
const vendorsRow = $('vendors');
const vendorSegmented = $('vendor');
const keyNote = $('key-note');
const coreTokenInput = $<HTMLInputElement>('coreToken');
const coreTokenNote = $('core-token-note');
const providerNote = $('provider-note');
const ollamaModelSuggestionNote = $('ollama-model-suggestion');
// NAV-113: minutes-since-midnight in Settings, a clock on screen — handled by hand like the key
// field above, rather than the generic binder, because the conversion is not a straight round-trip.
const quietStart = $<HTMLInputElement>('quietHoursStart');
const quietEnd = $<HTMLInputElement>('quietHoursEnd');

/** Every input that maps straight onto a settings key. The key field is handled on its own. */
const bound = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-setting]')];

let current: SettingsView | null = null;
/** Cloud was pressed with no vendor to fall back on, so the vendor row waits for a pick. */
let choosingCloud = false;

// The tool model: the same model as above, or any provider in the registry.

for (const p of PROVIDERS) {
  if (p.kind !== 'cloud') continue;
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset['provider'] = p.id;
  button.textContent = p.label;
  vendorSegmented.append(button);
}

/** The sidebar's pages. Short ones, so nothing is found by scrolling past six other things. */
type PageName = 'her' | 'brain' | 'voice' | 'noticing' | 'skills' | 'memory' | 'diagnostics';
const pages = [...document.querySelectorAll<HTMLElement>('[data-page]')];
const navButtons = [...document.querySelectorAll<HTMLButtonElement>('nav [data-go]')];

function showPage(name: PageName): void {
  for (const page of pages) page.hidden = page.dataset['page'] !== name;
  for (const button of navButtons) button.setAttribute('aria-selected', String(button.dataset['go'] === name));
  document.querySelector('main')?.scrollTo({ top: 0 });
  if (name === 'memory') void loadMemory();
  if (name === 'diagnostics') void loadDiagnostics();
}
for (const button of navButtons) button.addEventListener('click', () => showPage(button.dataset['go'] as PageName));
window.naviSettings?.onPage?.((name) => {
  if (pages.some((p) => p.dataset['page'] === name)) showPage(name as PageName);
});

function flashSaved(): void {
  saved.classList.add('on');
  setTimeout(() => saved.classList.remove('on'), 1100);
}

function render(view: SettingsView): void {
  current = view;
  const s = view.settings;

  for (const el of bound) {
    const key = el.dataset['setting'] as keyof typeof s;
    // A checkbox carries its value in `checked`; writing a boolean into `value` would put the
    // string "false" in the box and read back as truthy.
    if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = Boolean(s[key]);
    else el.value = String(s[key]);
  }

  const active = providerById(s.provider);
  const cloud = active?.kind === 'cloud' ? active : undefined;
  // Cloud pressed with no vendor chosen yet: the row shows, none pressed, nothing saved.
  const mode = cloud || choosingCloud ? 'cloud' : 'local';
  for (const button of document.querySelectorAll<HTMLButtonElement>('#provider button')) {
    button.setAttribute('aria-pressed', String(button.dataset['mode'] === mode));
  }
  vendorsRow.hidden = mode !== 'cloud';
  for (const button of vendorSegmented.querySelectorAll<HTMLButtonElement>('button')) {
    button.setAttribute('aria-pressed', String(button.dataset['provider'] === cloud?.id));
  }
  for (const field of document.querySelectorAll<HTMLElement>('[data-mode-only]')) {
    field.hidden = field.dataset['modeOnly'] !== mode || (mode === 'cloud' && !cloud);
  }

  providerNote.textContent = cloud
    ? `What you say is sent to ${cloud.label}. Local Ollama is the offline path.`
    : mode === 'local'
      ? 'Everything you say stays on this machine.'
      : 'Pick a cloud vendor to use.';

  // NAV-153: an old default is left as it is, with one line saying what to switch to.
  const suggestion = ollamaModelSuggestion(String(s.ollamaModel));
  ollamaModelSuggestionNote.textContent = suggestion ?? '';
  ollamaModelSuggestionNote.hidden = suggestion === null;

  keyInput.value = '';
  if (cloud) {
    const hasKey = Boolean(view.hasApiKey[cloud.id as ProviderId]);
    keyInput.placeholder = hasKey ? '•••••••••••••• saved' : (cloud.keyPlaceholder ?? 'API key');
    keyNote.textContent = hasKey
      ? 'A key is saved. Type a new one to replace it; leaving this empty keeps it.'
      : 'Stored on this machine, and never shown again once saved.';
    cloudModelInput.value = String(s[cloud.modelSetting]);
  }

  coreTokenInput.value = '';
  coreTokenInput.placeholder = view.hasCoreToken ? '•••••••••••••• saved' : 'Optional';
  coreTokenNote.textContent = view.hasCoreToken
    ? 'A token is saved. Type a new one to replace it; leaving this empty keeps it.'
    : 'Stored on this machine, and never shown again once saved.';

  quietStart.value = minutesToClock(s.quietHoursStart);
  quietEnd.value = minutesToClock(s.quietHoursEnd);
  void renderBrain(view);
  void renderAbilities();
  void renderMind();
}

function cloudKeySetting(): string {
  const p = current && providerById(current.settings.provider);
  return p?.keySetting ?? 'openaiApiKey';
}

function minutesToClock(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function clockToMinutes(clock: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

async function save(patch: Record<string, unknown>): Promise<void> {
  const result = await window.naviSettings?.save(patch);
  if (!result) return;
  render(result.view);
  // The hotkeys are the settings that can be rejected by something outside Navi. An accelerator
  // another app already owns fails silently, and the user is left pressing a key that does
  // nothing with no idea why.
  const s = result.view.settings;
  warning.textContent = !result.hotkeyRegistered
    ? `Another app owns ${s.hotkey}. Clicking her still opens the chat.`
    : !result.voiceHotkeyRegistered
      ? `Another app owns ${s.voiceHotkey}. Pick a different talk key.`
      : '';
  flashSaved();
}

// The guide stays reachable after first run: the local-path setup instructions are the only
// place they exist, and someone who started on cloud is exactly who needs them (NAV-92).
$('open-onboarding').addEventListener('click', () => window.naviSettings?.openOnboarding());

for (const el of bound) {
  el.addEventListener('change', () => {
    const key = el.dataset['setting'] as string;
    const value =
      el instanceof HTMLInputElement && el.type === 'checkbox'
        ? el.checked
        : el instanceof HTMLInputElement && el.type === 'number'
          ? Number(el.value)
          : el.value;
    void save({ [key]: value });
  });
}

for (const button of document.querySelectorAll<HTMLButtonElement>('#provider button')) {
  button.addEventListener('click', () => {
    if (button.dataset['mode'] === 'local') {
      choosingCloud = false;
      void save({ provider: 'ollama' });
      return;
    }
    const view = current;
    if (!view) return;
    const target = cloudProviderToSelect(view.settings.provider, view.hasApiKey);
    if (target) {
      choosingCloud = false;
      void save({ provider: target });
    } else {
      choosingCloud = true;
      render(view);
    }
  });
}

for (const button of vendorSegmented.querySelectorAll<HTMLButtonElement>('button')) {
  button.addEventListener('click', () => {
    choosingCloud = false;
    void save({ provider: button.dataset['provider'] });
  });
}

cloudModelInput.addEventListener('change', () => {
  const cloud = current && providerById(current.settings.provider);
  if (cloud?.kind === 'cloud') void save({ [cloud.modelSetting]: cloudModelInput.value });
});

keyInput.addEventListener('change', () => {
  // Empty means "leave whatever is stored alone", which is why it is not sent. Clearing a key
  // is the button next to it, so that it takes an action rather than an absence.
  if (keyInput.value.trim() === '') return;
  void save({ [cloudKeySetting()]: keyInput.value.trim() });
});

// The core token is the same shape as the API key: never shown, sent only when retyped.
coreTokenInput.addEventListener('change', () => {
  if (coreTokenInput.value.trim() === '') return;
  void save({ coreToken: coreTokenInput.value.trim() });
});
$('clear-core-token').addEventListener('click', () => void save({ coreToken: '' }));

$('clear-key').addEventListener('click', () => void save({ [cloudKeySetting()]: '' }));

// Two-step rather than a dialog: the second click is the confirmation, and clicking anywhere
// else disarms it. Wiping a relationship someone has been building deserves the pause.
const resetButton = $<HTMLButtonElement>('reset-emotion');
const disarm = (): void => {
  resetButton.dataset['armed'] = 'false';
  resetButton.textContent = 'Start over';
};
resetButton.addEventListener('click', async (e) => {
  e.stopPropagation();
  if (resetButton.dataset['armed'] !== 'true') {
    resetButton.dataset['armed'] = 'true';
    resetButton.textContent = 'Really start over?';
    return;
  }
  showRelationship((await window.naviSettings?.resetEmotion()) ?? '');
  disarm();
  flashSaved();
});
document.addEventListener('click', disarm);

/** Her relationship line, on the Her page and under her name in the sidebar. */
function showRelationship(text: string): void {
  // How she feels and what she calls you; the numbers behind it are a hover away.
  const [feeling = '', level = ''] = text.split(' · ');
  const short = [feeling.replace(/\s*\(.*\)$/, ''), level.replace('_', ' ')].filter(Boolean).join(' · ');
  relationship.textContent = short;
  relationship.title = text;
  $('relationship-short').textContent = short;
}

async function loadPrompt(): Promise<void> {
  const record = await window.naviSettings?.lastPrompt();
  const body = $('prompt-body');
  const when = $('prompt-when');
  body.textContent = '';

  if (!record) {
    when.textContent = 'No prompt yet.';
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'Say something to her, then come back. This shows the exact prompt she was sent.';
    body.append(empty);
    return;
  }

  when.textContent = `${new Date(record.at).toLocaleTimeString()} · ~${record.estimatedTokens} tokens (estimated)`;

  for (const section of record.sections) {
    const wrapper = document.createElement('div');
    wrapper.className = 'layer';

    const heading = document.createElement('h3');
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = `LAYER ${section.layer}`;
    heading.append(n, document.createTextNode(section.title));

    const pre = document.createElement('pre');
    pre.textContent = section.body;

    wrapper.append(heading, pre);
    body.append(wrapper);
  }
}

$('refresh-prompt').addEventListener('click', () => void loadPrompt());
$('copy-prompt').addEventListener('click', async () => {
  const record = await window.naviSettings?.lastPrompt();
  if (!record) return;
  await window.naviSettings?.copy(record.prompt);
  flashSaved();
});

// The inspector is read when it is opened, so it shows the prompt of the latest turn.
$('panel-prompt').addEventListener('toggle', () => {
  if (($('panel-prompt') as HTMLDetailsElement).open) void loadPrompt();
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  // Fields commit on blur, so closing straight from a focused one would throw away what was
  // just typed. The first Escape leaves the field, which saves it; the second closes.
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    active.blur();
    return;
  }
  window.naviSettings?.close();
});

void (async () => {
  const view = await window.naviSettings?.get();
  if (view) render(view);
  showRelationship((await window.naviSettings?.emotion()) ?? '');
})();

// ---------------------------------------------------------------------------
// The memory viewer (NAV-93)
// ---------------------------------------------------------------------------

const memoryAdd = $<HTMLInputElement>('memory-add');
const memoryBody = $('memory-body');
const memoryBudget = $('memory-budget');

/**
 * One row per thing she knows, with its own delete: facts, preferences and kept conversations
 * alike (NAV-171), each by the id she sees it under.
 *
 * Each group says which store its delete goes to. The id prefix used to decide that, and memory
 * ids, which start with the time in base 36, begin with "n" from early 2027 as note ids do.
 */
function memoryGroup(
  title: string,
  items: Array<{ id?: string; text: string; at?: number }>,
  forget: (id: string) => Promise<unknown> = async (id) => window.naviSettings?.memoryForget(id),
): HTMLElement {
  const group = document.createElement('div');
  group.className = 'memory-group';

  const heading = document.createElement('h3');
  heading.textContent = `${title} (${items.length})`;
  group.append(heading);

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'memory-item';

    const text = document.createElement('span');
    text.className = 'text';
    text.textContent = item.text;
    row.append(text);

    if (item.at !== undefined && item.at > 0) {
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = new Date(item.at).toLocaleDateString();
      row.append(when);
    }

    if (item.id !== undefined) {
      const remove = document.createElement('button');
      remove.className = 'btn small';
      remove.textContent = 'Forget';
      remove.addEventListener('click', async () => {
        await forget(item.id!);
        await loadMemory();
        flashSaved();
      });
      row.append(remove);
    }

    group.append(row);
  }

  return group;
}

/** Returns whether it put anything on screen, so the empty state can be decided once. */
function renderMemory(memory: MemoryView | undefined): boolean {
  memoryBody.textContent = '';
  if (!memory) return false;

  // By the ids she sees them under (NAV-171), so any one can be forgotten here.
  const preferences = entries(memory)
    .filter((e) => e.kind !== 'fact')
    .map((e) => ({ id: e.id, text: `${e.kind === 'like' ? 'liked' : 'disliked'}: ${e.text}` }));
  const sessions = memory.sessions ?? [];

  if (memory.facts.length === 0 && memory.episodes.length === 0 && preferences.length === 0 && sessions.length === 0) {
    memoryBudget.textContent = '';
    // Not the empty state yet: notes are a different store, and having none of one is not
    // having none of the other.
    return false;
  }

  if (preferences.length > 0) memoryBody.append(memoryGroup('What you like', preferences));
  if (memory.facts.length > 0) memoryBody.append(memoryGroup('Facts', memory.facts));
  if (memory.episodes.length > 0) {
    // Newest first: what she did most recently is what you came here to check.
    const episodes = [...memory.episodes].sort((a, b) => b.at - a.at);
    memoryBody.append(memoryGroup('Session summaries', episodes));
  }
  // Whole conversations, which she searches when she recalls something. Newest first.
  if (sessions.length > 0) memoryBody.append(memoryGroup('Conversations', sessions));

  // Stated because the whole store exists to stay small, and a number is the only honest way to
  // say whether it has.
  memoryBudget.textContent =
    `~${factTokens(memory.facts)} of ${FACT_BUDGET} tokens of facts · ` +
    `${memory.episodes.length} summaries and ${sessions.length} conversations, at most ${MAX_EPISODES} found per search`;
  return true;
}

/**
 * The user's own notes, in the same viewer.
 *
 * Rendered separately from memory rather than merged into it, because the difference is the
 * point: memory is what she inferred and is consolidated and decayed; these are what the user
 * wrote and are never touched by a schedule. There is no "forget everything" here for the same
 * reason — they go one at a time and deliberately.
 */
function renderNotes(store: Notes | undefined): boolean {
  if (!store || store.notes.length === 0) return false;

  const now = Date.now();
  const pending = new Set(upcoming(store, now).map((n) => n.id));
  const items = [...store.notes]
    .sort((a, b) => b.at - a.at)
    .map((note) => ({
      id: note.id,
      text:
        note.due === undefined
          ? note.text
          : `${note.text} — ${pending.has(note.id) ? describeWhen(note.due, now) : 'done'}`,
      at: note.at,
    }));

  memoryBody.append(memoryGroup('Your notes', items, async (id) => window.naviSettings?.noteDelete(id)));
  return true;
}

async function loadMemory(): Promise<void> {
  const hasMemory = renderMemory(await window.naviSettings?.memory());
  const hasNotes = renderNotes(await window.naviSettings?.notes());

  if (!hasMemory && !hasNotes) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'She does not know anything about you yet. Tell her something, or ask her to remember.';
    memoryBody.append(empty);
  }
}

$('memory-save').addEventListener('click', async () => {
  const text = memoryAdd.value.trim();
  if (text === '') return;
  memoryAdd.value = '';
  await window.naviSettings?.memoryRemember(text);
  await loadMemory();
  flashSaved();
});

memoryAdd.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('memory-save').click();
});

const memoryReset = $<HTMLButtonElement>('memory-reset');
const disarmMemory = (): void => {
  memoryReset.dataset['armed'] = 'false';
  memoryReset.textContent = 'Forget everything';
};
memoryReset.addEventListener('click', async (e) => {
  e.stopPropagation();
  if (memoryReset.dataset['armed'] !== 'true') {
    memoryReset.dataset['armed'] = 'true';
    memoryReset.textContent = 'Really forget everything?';
    return;
  }
  await window.naviSettings?.memoryReset();
  await loadMemory();
  disarmMemory();
  flashSaved();
});
document.addEventListener('click', disarmMemory);

// ---------------------------------------------------------------------------
// The safety gate (NAV-91)
// ---------------------------------------------------------------------------

const haltedState = $('halted-state');
const resumeButton = $<HTMLButtonElement>('resume');
const policyLog = $('policy-log');

function renderHalted(halted: boolean): void {
  // Precise about what "stopped" means: pressing it cancels the reply, her voice and anything
  // in flight, and she will not act on the machine again until this button is pressed. She can
  // still be talked to — halting a conversation is not what an emergency stop is for.
  haltedState.textContent = halted
    ? 'Stopped. She will not touch anything on your machine until you start her again. You can still talk to her.'
    : 'Running. She has not been stopped.';
  haltedState.classList.toggle('stopped', halted);
  // Starting her again is deliberately its own act rather than something the stop key toggles:
  // the moment you need the stop key is not a moment to be one keystroke from undoing it.
  resumeButton.hidden = !halted;
}

async function loadPolicy(): Promise<void> {
  renderHalted((await window.naviSettings?.policyHalted()) ?? false);

  const log = (await window.naviSettings?.policyLog()) ?? [];
  policyLog.replaceChildren();

  if (log.length === 0) {
    const empty = document.createElement('div');
    empty.textContent = 'Nothing yet. She has not tried to do anything to your machine.';
    policyLog.append(empty);
    return;
  }

  // Newest first: what just happened is what you opened this to see.
  for (const entry of [...log].reverse()) {
    const line = document.createElement('div');
    line.textContent = describeEntry(entry);
    policyLog.append(line);
  }
}

resumeButton.addEventListener('click', async () => {
  renderHalted((await window.naviSettings?.policyResume()) ?? false);
  flashSaved();
});

$('refresh-log').addEventListener('click', () => void loadPolicy());

void loadPolicy();

// ---------------------------------------------------------------------------
// Presence (NAV-113) — the controls for backlog.md section 5. The first-run flow and the
// "what Navi sees" transparency panel are NAV-118; this is only the switches and the off switch.
// ---------------------------------------------------------------------------

$('ambient-capture-statement').textContent = AMBIENT_CAPTURE_STATEMENT;

const calendarStatusLabel = $('calendar-status');
const calendarConnectButton = $<HTMLButtonElement>('calendar-connect');
const calendarDisconnectButton = $<HTMLButtonElement>('calendar-disconnect');
const calendarNote = $('calendar-note');

function renderCalendarStatus(status: CalendarStatus): void {
  const labels: Record<CalendarStatus['state'], string> = {
    disconnected: 'Not connected.',
    connected: 'Connected.',
    'reconnect-required': 'Lost access — reconnect below.',
    'admin-blocked': 'Blocked by your Google Workspace admin.',
  };
  calendarStatusLabel.textContent = labels[status.state];
  calendarConnectButton.hidden = status.state === 'connected';
  calendarDisconnectButton.hidden = status.state !== 'connected';
  calendarNote.textContent = statusMessage(status) ?? '';
}

async function loadCalendarStatus(): Promise<void> {
  const status = await window.naviSettings?.calendarStatus();
  if (status) renderCalendarStatus(status);
}

calendarConnectButton.addEventListener('click', async () => {
  const status = await window.naviSettings?.calendarConnect();
  if (status) renderCalendarStatus(status);
  flashSaved();
  void loadAmbientSnapshot();
});
calendarDisconnectButton.addEventListener('click', async () => {
  await window.naviSettings?.calendarDisconnect();
  await loadCalendarStatus();
  flashSaved();
  void loadAmbientSnapshot();
});
void loadCalendarStatus();

/**
 * Quiet hours (NAV-110's `QuietHours`) are stored as minutes since midnight, the form the gate
 * already reads, but a person thinks in a clock — so these two fields are `type="time"` and
 * convert on the way in and out rather than carrying `data-setting`, the same reason the API key
 * field above is handled by hand instead of the generic binder.
 */
for (const [el, key] of [
  [quietStart, 'quietHoursStart'],
  [quietEnd, 'quietHoursEnd'],
] as const) {
  el.addEventListener('change', () => {
    const minutes = clockToMinutes(el.value);
    if (minutes !== null) void save({ [key]: minutes });
  });
}

// ---------------------------------------------------------------------------
// MCP servers (EPIC-6): rows with live status, and one inline add/edit form.
// ---------------------------------------------------------------------------

const mcpList = $('mcp-list');
const mcpForm = $('mcp-form');
const mcpName = $<HTMLInputElement>('mcp-name');
const mcpTransport = $<HTMLSelectElement>('mcp-transport');
const mcpCommand = $<HTMLInputElement>('mcp-command');
const mcpArgs = $<HTMLInputElement>('mcp-args');
const mcpUrl = $<HTMLInputElement>('mcp-url');
const mcpEnv = $<HTMLTextAreaElement>('mcp-env');
const mcpEnabled = $<HTMLInputElement>('mcp-enabled');
const mcpFormNote = $('mcp-form-note');
let mcpServers: McpServerView[] = [];
let mcpEditing: McpServerView | null = null;

/** The status line the user reads; `text` from core is lower-case plumbing. */
export function mcpStatusText(s: McpServerView): string {
  if (!s.enabled || s.state === 'off') return 'Off';
  if (s.state === 'connecting') return 'Connecting…';
  if (s.state === 'connected') return `Connected · ${s.tools} ${s.tools === 1 ? 'tool' : 'tools'}`;
  const reason = s.text.replace(/^failed:\s*/i, '');
  return `Failed: ${reason}`;
}

function renderMcp(servers: McpServerView[]): void {
  mcpServers = servers;
  mcpList.replaceChildren(
    ...servers.map((s) => {
      const row = document.createElement('div');
      row.className = 'row mcp-row';
      const name = document.createElement('span');
      name.className = 'mcp-name';
      name.textContent = s.name;
      const status = document.createElement('span');
      status.className = `mcp-status${s.state === 'failed' && s.enabled ? ' failed' : ''}`;
      status.textContent = mcpStatusText(s);
      const toggle = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'switch';
      box.checked = s.enabled;
      box.addEventListener('change', async () => {
        box.disabled = true;
        try {
          renderMcp(await window.naviSettings!.mcpSave(mcpPayload(s, box.checked)));
        } catch {
          box.checked = s.enabled;
          box.disabled = false;
        }
      });
      toggle.append(box, 'On');
      const edit = document.createElement('button');
      edit.className = 'btn small';
      edit.type = 'button';
      edit.textContent = 'Edit';
      edit.addEventListener('click', () => openMcpForm(s));
      const remove = document.createElement('button');
      remove.className = 'btn small danger';
      remove.type = 'button';
      remove.dataset['armed'] = 'false';
      remove.textContent = 'Remove';
      remove.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (remove.dataset['armed'] !== 'true') {
          remove.dataset['armed'] = 'true';
          remove.textContent = 'Really remove?';
          return;
        }
        renderMcp(await window.naviSettings!.mcpRemove(s.name));
      });
      row.append(name, status, toggle, edit, remove);
      return row;
    }),
  );
}
// Any click elsewhere disarms a half-confirmed Remove, as the other danger buttons do.
document.addEventListener('click', () => {
  for (const b of mcpList.querySelectorAll<HTMLButtonElement>('button.danger')) {
    b.dataset['armed'] = 'false';
    b.textContent = 'Remove';
  }
});

/** A save payload for an existing server with only `enabled` changed; blank secrets keep their stored values. */
function mcpPayload(s: McpServerView, enabled: boolean): Record<string, unknown> {
  const blank = (xs: McpServerView['env']): Record<string, string> => Object.fromEntries(xs.map((x) => [x.key, '']));
  return {
    name: s.name,
    transport: s.transport,
    ...(s.command === undefined ? {} : { command: s.command }),
    args: s.args,
    ...(s.url === undefined ? {} : { url: s.url }),
    env: blank(s.env),
    headers: blank(s.headers),
    enabled,
  };
}

const showMcpTransport = (): void => {
  const http = mcpTransport.value === 'http';
  mcpCommand.hidden = http;
  mcpArgs.hidden = http;
  mcpUrl.hidden = !http;
  mcpEnv.placeholder = http ? 'One Header=value per line' : 'One KEY=value per line';
};
mcpTransport.addEventListener('change', showMcpTransport);

function openMcpForm(s: McpServerView | null): void {
  mcpEditing = s;
  mcpName.value = s?.name ?? '';
  mcpName.disabled = s !== null;
  mcpTransport.value = s?.transport ?? 'stdio';
  mcpCommand.value = s?.command ?? '';
  mcpArgs.value = (s?.args ?? []).join(' ');
  mcpUrl.value = s?.url ?? '';
  // Values never come back: a stored secret shows as a blank placeholder and a blank keeps it.
  const secrets = s ? (s.transport === 'http' ? s.headers : s.env) : [];
  mcpEnv.value = secrets.map((x) => `${x.key}=`).join('\n');
  mcpEnv.placeholder = secrets.some((x) => x.hasValue)
    ? 'set — leave blank to keep'
    : mcpTransport.value === 'http' ? 'One Header=value per line' : 'One KEY=value per line';
  mcpEnabled.checked = s?.enabled ?? true;
  mcpFormNote.textContent = '';
  showMcpTransport();
  if (secrets.some((x) => x.hasValue)) mcpEnv.placeholder = 'set — leave blank to keep';
  mcpForm.hidden = false;
  (s ? mcpCommand : mcpName).focus();
}
const closeMcpForm = (): void => {
  mcpForm.hidden = true;
  mcpEditing = null;
};

/** `KEY=value` lines to a map. A line without `=` is ignored; a blank value keeps a stored secret. */
function parseKeyValues(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

$('mcp-add').addEventListener('click', () => openMcpForm(null));
$('mcp-cancel').addEventListener('click', closeMcpForm);
$('mcp-save').addEventListener('click', async () => {
  const http = mcpTransport.value === 'http';
  const pairs = parseKeyValues(mcpEnv.value);
  const server: Record<string, unknown> = {
    name: mcpName.value.trim(),
    transport: mcpTransport.value,
    ...(http
      ? { url: mcpUrl.value.trim(), headers: pairs, env: {} }
      : { command: mcpCommand.value.trim(), args: mcpArgs.value.split(/\s+/).filter(Boolean), env: pairs, headers: {} }),
    enabled: mcpEnabled.checked,
  };
  try {
    renderMcp(await window.naviSettings!.mcpSave(server));
    closeMcpForm();
  } catch (err) {
    mcpFormNote.textContent = err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'Could not save.';
  }
});

window.naviSettings?.onMcpServers(renderMcp);
void window.naviSettings?.mcpList().then(renderMcp).catch(() => undefined);

const ambientDelete = $<HTMLButtonElement>('ambient-delete');
const disarmAmbientDelete = (): void => {
  ambientDelete.dataset['armed'] = 'false';
  ambientDelete.textContent = 'Delete all data';
};
ambientDelete.addEventListener('click', async (e) => {
  e.stopPropagation();
  if (ambientDelete.dataset['armed'] !== 'true') {
    ambientDelete.dataset['armed'] = 'true';
    ambientDelete.textContent = 'Really delete it?';
    return;
  }
  await window.naviSettings?.ambientDeleteData();
  disarmAmbientDelete();
  flashSaved();
  void loadAmbientSnapshot();
});
document.addEventListener('click', disarmAmbientDelete);

// ---------------------------------------------------------------------------
// "What Navi sees" (NAV-118) — read-only, no model call and no network request of its own.
// ---------------------------------------------------------------------------

const ambientStatusNote = $('ambient-status-note');
const ambientCalendarSnapshot = $('ambient-calendar-snapshot');
const ambientActivity = $('ambient-activity');
const ambientJudgements = $('ambient-judgements');

/** One line per judgement, including the silent ones — the panel's whole point (backlog.md). */
function describeJudgement(entry: AmbientSnapshot['judgements'][number]): string {
  const time = new Date(entry.at).toLocaleTimeString();
  const facts =
    entry.facts.commitment === null
      ? 'nothing coming up'
      : `"${entry.facts.commitment.title}" in ${Math.round(entry.facts.minutesUntilLeaveBy ?? 0)} min`;

  if (entry.outcome === 'spoke') return `${time} — said: "${entry.remark ?? ''}" (${facts})`;
  if (entry.outcome === 'silent') return `${time} — thought about it, said nothing (${facts})`;
  return `${time} — stayed quiet: ${entry.reason} (${facts})`;
}

/**
 * No silent failure here either (NAV-118's own rule, applied to itself): every reason the panel
 * could be empty is named, with what to do about it — not an inert screen.
 */
function ambientCauses(snapshot: AmbientSnapshot, settings: SettingsView['settings']): string[] {
  const causes: string[] = [];
  if (snapshot.calendarStatus.state !== 'connected') {
    causes.push('No calendar connected — connect one above so she has something to notice.');
  }
  if (!snapshot.hasCloudProvider) {
    causes.push('No cloud key set in Settings › Model — the judgement call needs one and stays silent without it.');
  }
  if (settings.ambientPaused) {
    causes.push('Presence is paused above — nothing here is being read right now.');
  } else if (!settings.noticeActivity) {
    causes.push('"What she may notice" is off above — she is not watching which app has your attention.');
  }
  return causes;
}

async function loadAmbientSnapshot(): Promise<void> {
  const snapshot = await window.naviSettings?.ambientSnapshot();
  if (!snapshot || !current) return;

  ambientStatusNote.textContent = ambientCauses(snapshot, current.settings).join(' ');

  const next = nextCommitment(snapshot.calendar, Date.now());
  ambientCalendarSnapshot.textContent =
    snapshot.calendarStatus.state !== 'connected'
      ? 'Not connected.'
      : next === null
        ? `Connected. ${snapshot.calendar.events.length} event(s) cached, nothing coming up soon.`
        : `Connected. Next: "${next.title}" at ${new Date(next.start).toLocaleTimeString()}.`;

  ambientActivity.replaceChildren();
  if (snapshot.activity.length === 0) {
    const empty = document.createElement('div');
    empty.textContent = 'Nothing noticed yet.';
    ambientActivity.append(empty);
  } else {
    // Newest first, the same rule the audit log and the memory viewer already follow.
    for (const event of [...snapshot.activity].reverse()) {
      const line = document.createElement('div');
      line.textContent = `${new Date(event.at).toLocaleTimeString()} — ${event.app.name}`;
      ambientActivity.append(line);
    }
  }

  ambientJudgements.replaceChildren();
  if (snapshot.judgements.length === 0) {
    const empty = document.createElement('div');
    empty.textContent = 'No judgements made yet.';
    ambientJudgements.append(empty);
  } else {
    for (const entry of [...snapshot.judgements].reverse()) {
      const line = document.createElement('div');
      line.textContent = describeJudgement(entry);
      if (entry.outcome !== 'spoke') line.classList.add('silent');
      ambientJudgements.append(line);
    }
  }
}

$('refresh-ambient').addEventListener('click', () => {
  void loadAmbientSnapshot();
  void loadOutcomeLog();
});
void loadAmbientSnapshot();

// ---------------------------------------------------------------------------
// Muted (NAV-115) — permanent, separate from the bubble's own backoff. A mute here is the same
// store "Stop bringing this up" writes to; this panel is where one is reviewed, added by hand, or
// undone.
// ---------------------------------------------------------------------------

const outcomeMutedList = $('outcome-muted-list');
const outcomeMuteAdd = $<HTMLInputElement>('outcome-mute-add');

function mutedRow(label: string, onUnmute: () => Promise<unknown>): HTMLElement {
  const row = document.createElement('div');
  row.className = 'memory-item';

  const text = document.createElement('span');
  text.className = 'text';
  text.textContent = label;
  row.append(text);

  const unmute = document.createElement('button');
  unmute.className = 'btn small';
  unmute.textContent = 'Unmute';
  unmute.addEventListener('click', async () => {
    await onUnmute();
    flashSaved();
    void loadOutcomeLog();
  });
  row.append(unmute);

  return row;
}

async function loadOutcomeLog(): Promise<void> {
  const log = await window.naviSettings?.outcomes();
  outcomeMutedList.replaceChildren();
  if (!log || (log.mutedActivities.length === 0 && log.mutedSubjects.length === 0)) {
    const empty = document.createElement('div');
    empty.textContent = 'Nothing muted.';
    outcomeMutedList.append(empty);
    return;
  }

  for (const activity of log.mutedActivities) {
    outcomeMutedList.append(mutedRow(activity, () => window.naviSettings!.outcomesUnmuteActivity(activity)));
  }
  // The subject id (a bundle id today) is not a name anyone typed, so it is labelled as what it
  // is rather than dressed up as an activity name it might not match.
  for (const subject of log.mutedSubjects) {
    outcomeMutedList.append(mutedRow(`app: ${subject}`, () => window.naviSettings!.outcomesUnmuteSubject(subject)));
  }
}

$('outcome-mute-add-button').addEventListener('click', async () => {
  const value = outcomeMuteAdd.value.trim();
  if (value === '') return;
  outcomeMuteAdd.value = '';
  await window.naviSettings?.outcomesMuteActivity(value);
  flashSaved();
  void loadOutcomeLog();
});

void loadOutcomeLog();

// Diagnostics (NAV-157): what went wrong while she was thinking, with its cause and fix.
const diagnosticsList = $('diagnostics-list');
let shownDiagnostics: DiagnosticEntry[] = [];

async function loadDiagnostics(): Promise<void> {
  // Looking at the list while the window is open is what makes an entry seen.
  shownDiagnostics = newestFirst((await window.naviSettings?.diagnostics(document.visibilityState === 'visible')) ?? []);
  diagnosticsList.replaceChildren();
  $('diagnostics-badge').hidden = shownDiagnostics.length === 0;
  if (shownDiagnostics.length === 0) {
    const none = document.createElement('div');
    none.className = 'note';
    none.textContent = NO_DIAGNOSTICS;
    diagnosticsList.append(none);
    return;
  }
  for (const entry of shownDiagnostics) {
    const view = describeDiagnostic(entry);
    const card = document.createElement('div');
    card.className = 'diagnostic';
    const parts: [string, string][] = [['title', view.title], ['time', view.time], ['cause', view.cause], ['fix', view.fix]];
    for (const [cls, text] of parts) {
      const line = document.createElement('div');
      line.className = cls;
      line.textContent = text;
      card.append(line);
    }
    const more = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Details';
    const raw = document.createElement('pre');
    raw.textContent = view.detail;
    more.append(summary, raw);
    card.append(more);
    diagnosticsList.append(card);
  }
}

$('wake-her').addEventListener('click', () => {
  void window.naviSettings?.wake();
  // Core answers with events, not a reply; look again shortly for what the check found.
  setTimeout(() => void loadDiagnostics(), 1500);
});
$('copy-diagnostics').addEventListener('click', () => {
  void window.naviSettings?.copy(copyDetails(shownDiagnostics));
  flashSaved();
});
$('refresh-diagnostics').addEventListener('click', () => void loadDiagnostics());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void loadDiagnostics();
});
void loadDiagnostics();

// Where her brain lives, and what leaves this computer (NAV-165).
const brainHomeButtons = [...document.querySelectorAll<HTMLButtonElement>('#brain-home button')];
const brainElsewhere = $('brain-elsewhere');
const brainCheckNote = $('brain-check-note');
/** "Somewhere else" was pressed and no address has been entered yet, so nothing is saved. */
let pickingElsewhere = false;
let lastFacts: BrainFacts | null = null;

$('brain-question').textContent = BRAIN_QUESTION;
for (const button of brainHomeButtons) {
  button.textContent = BRAIN_ANSWERS[button.dataset['home'] === 'elsewhere' ? 'elsewhere' : 'here'].title;
  button.addEventListener('click', () => {
    if (button.dataset['home'] === 'here') {
      pickingElsewhere = false;
      void save(brainChoicePatch('here') ?? {});
    } else {
      pickingElsewhere = true;
      if (current) void renderBrain(current);
    }
  });
}

async function renderBrain(view: SettingsView): Promise<void> {
  const facts = await window.naviSettings?.brainFacts();
  if (!facts) return;
  lastFacts = facts;
  const home = facts.home === 'elsewhere' || pickingElsewhere ? 'elsewhere' : 'here';
  for (const button of brainHomeButtons) button.setAttribute('aria-pressed', String(button.dataset['home'] === home));
  $('brain-home-note').textContent = BRAIN_ANSWERS[home].detail;
  brainElsewhere.hidden = home !== 'elsewhere';
  $('brain-moving').textContent = MOVING_COPY;

  // Her model is set where she lives: shown, not editable, when that is somewhere else.
  const readOnly = modelFieldsReadOnly(facts.home);
  $('model-editable').hidden = readOnly;
  $('model-elsewhere').hidden = !readOnly;
  if (readOnly) {
    $<HTMLInputElement>('brain-provider').value = facts.model?.label ?? 'Not known yet';
    $<HTMLInputElement>('brain-model').value = facts.model?.model ?? 'Not known yet';
    $('brain-model-note').textContent = MODEL_SET_ELSEWHERE_COPY;
  }

  const statement = brainStatement(facts);
  const list = $('keeps-list');
  list.replaceChildren();
  for (const line of [...statement.keeps, ...statement.leaves]) {
    const item = document.createElement('li');
    item.textContent = line.text;
    list.append(item);
  }
  $('keeps-nothing').textContent = statement.nothingLeaves ?? '';

  // Shown again, once, whenever a change makes a new way out apply.
  const fresh = unseenLeaves(facts, view.settings.seenLeaves);
  $('keeps-new').hidden = fresh.length === 0;
}

$('keeps-seen').addEventListener('click', () => {
  if (lastFacts) void save({ seenLeaves: seenValue(lastFacts) });
});
$('keeps-memory').addEventListener('click', () => showPage('memory'));

$('brain-check').addEventListener('click', async () => {
  brainCheckNote.textContent = 'Checking…';
  try {
    const result = await window.naviSettings?.brainCheck();
    brainCheckNote.textContent = result ? describeBrainCheck(result) : '';
    void renderAbilities();
  } catch {
    // Not connected to her brain; the home says so in its own words, not as an error.
    brainCheckNote.textContent = 'She is not reachable from here yet.';
  }
});

/**
 * What she cannot do right now (NAV-167): the same list her prompt carries, in the app's words,
 * each with where to go to change it. Hidden when she can do everything.
 */
async function renderAbilities(): Promise<void> {
  const list = await window.naviSettings?.abilities().catch(() => null);
  const missing = list ? cannot(list) : [];
  $('abilities-section').hidden = missing.length === 0;
  const ul = $('abilities-list');
  ul.replaceChildren();
  for (const a of missing) {
    const item = document.createElement('li');
    item.textContent = `${abilityName(a)}. ${abilityCopy(a)} `;
    const go = fixTarget(a);
    if (go) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn small';
      button.textContent = go.label;
      button.addEventListener('click', go.run);
      item.append(button);
    }
    ul.append(item);
  }
}

/** The link to the cure for a `needs_setup`: the guide for a permission, else the setting itself. */
function fixTarget(a: Ability): { label: string; run(): void } | null {
  const fix = a.fix;
  if (a.status !== 'needs_setup' || !fix) return null;
  if (fix.kind === 'permission') return { label: 'Open setup', run: () => window.naviSettings?.openOnboarding() };
  return fix.kind === 'connector'
    ? { label: 'Go to Skills', run: () => showPage('skills') }
    : { label: 'Go to Keys & voice', run: () => showPage('voice') };
}

// ---------------------------------------------------------------------------------------------
// Her mind on this computer: offered when something is missing, fetched only on the person's yes
// ---------------------------------------------------------------------------------------------

interface MindStatus {
  here: boolean;
  plan: SetupStep[];
  offer: string;
  action: string;
  running: boolean;
  hotkey: string;
}

const mindSection = $('mind-section');
const mindOffer = $('mind-offer');
const mindBar = $('mind-bar');
const mindFill = $('mind-fill');
const mindNote = $('mind-note');
const mindGo = $<HTMLButtonElement>('mind-go');
let mindBusy = false;
let mindHotkey = 'Shift+Command+N';

async function renderMind(): Promise<void> {
  const status = await window.naviSettings?.mindStatus?.().catch(() => null);
  if (!status || mindBusy) return;
  mindHotkey = status.hotkey;
  const missing = status.here && status.plan.length > 0;
  // A mind that just arrived keeps its line until Settings is reopened.
  if (!missing && mindSection.dataset['done'] === 'true') return;
  mindSection.hidden = !missing;
  if (!missing) return;
  mindOffer.textContent = status.offer;
  mindGo.textContent = status.action;
  mindGo.hidden = false;
  mindGo.disabled = status.running;
  mindBar.hidden = !status.running;
}

mindGo.addEventListener('click', () => {
  mindBusy = true;
  mindGo.disabled = true;
  mindBar.hidden = false;
  mindNote.textContent = '';
  void window.naviSettings?.mindSetup?.().finally(() => {
    mindBusy = false;
    mindGo.disabled = false;
  });
});

window.naviSettings?.onMindProgress?.((p) => {
  mindBar.hidden = p.step === 'failed' || p.step === 'done';
  mindBar.classList.toggle('unknown', p.fraction === null);
  mindFill.style.width = p.fraction === null ? '' : `${Math.round(p.fraction * 100)}%`;
  if (p.step === 'done') {
    mindSection.dataset['done'] = 'true';
    mindOffer.textContent = `Her mind is connected. Press ${keyLabel(mindHotkey)} to talk to her.`;
    mindNote.textContent = '';
    mindGo.hidden = true;
    return;
  }
  mindNote.textContent = p.message;
  if (p.step === 'failed') mindGo.textContent = 'Try again';
});

void renderMind();
setInterval(() => {
  if (!document.hidden) void renderMind();
}, 3000);
