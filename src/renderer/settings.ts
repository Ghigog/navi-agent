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

import { makeDraggable } from './drag.js';

/** The height of a panel's top bar, the only part that drags it (settings.html, `body.panel main::before`). */
const PANEL_GRIP_PX = 22;

/** The commit this build came from (build.mjs), so the running Navi can be checked against main. */
declare const __NAVI_COMMIT__: string | undefined;
const buildLine = document.getElementById('build-commit');
if (buildLine) buildLine.textContent = `Build ${typeof __NAVI_COMMIT__ === 'string' ? __NAVI_COMMIT__ : 'from source'}`;
import type { FeelingsGuide, WheelMark } from '../shared/feelings-view.js';
import { PAGE_PIECE, PIECE_COLOR } from '../shared/triforce.js';
import { VOICE_CHOICES } from '../shared/voices.js';
import { VOICE_OFFER, type SetupProgress, type SetupScope, type SetupStep } from '../shared/mind-setup.js';
import { BRAIN_ANSWERS, brainChoicePatch, modelFieldsReadOnly, MODEL_SET_ELSEWHERE_COPY, MOVING_COPY, type BrainFacts } from '../shared/brain.js';
import { cloudProviderToSelect, PROVIDERS, providerById, type ProviderId } from '../shared/providers.js';
import { entries, factTokens, FACT_BUDGET, MAX_EPISODES, type MemoryView } from '../shared/memory.js';
import { upcoming, type Notes } from '../shared/notes.js';
import { describeWhen } from '../shared/when.js';
import { statusMessage, type CalendarStatus } from '../shared/calendar-oauth.js';
import { copyDetails, describeDiagnostic, newestFirst, NO_DIAGNOSTICS, type DiagnosticEntry } from '../shared/diagnostics-view.js';

import type { PromptRecord } from '../prompt/inspector.js';
import { ollamaModelSuggestion } from '../shared/onboarding.js';
import type { ConnectedDevice, McpServerView } from '../shared/protocol.js';
import { deviceLine } from '../shared/devices.js';
import type { SettingsView } from '../shared/settings.js';
import { acceleratorFromKey } from '../shared/hotkey.js';
import { describeEpisode, type TouchEpisode } from '../shared/touch.js';
import { progress, TEST_CHECKLIST, UPDATED, type TestSection } from '../shared/test-checklist.js';

declare global {
  interface Window {
    naviSettings?: {
      get(): Promise<SettingsView>;
      save(patch: Record<string, unknown>): Promise<{
        view: SettingsView;
        keyProblems: string[];
      }>;
      lastPrompt(): Promise<PromptRecord | null>;
      memory(): Promise<MemoryView>;
      memoryForget(id: string): Promise<MemoryView>;
      memoryRemember(text: string): Promise<MemoryView>;
      memoryReset(): Promise<MemoryView>;
      notes(): Promise<Notes>;
      noteDelete(id: string): Promise<Notes>;
      calendarStatus(): Promise<CalendarStatus>;
      calendarConnect(): Promise<CalendarStatus>;
      calendarDisconnect(): Promise<void>;
      mcpList(): Promise<McpServerView[]>;
      mcpSave(server: Record<string, unknown>): Promise<McpServerView[]>;
      mcpRemove(name: string): Promise<McpServerView[]>;
      onMcpServers(cb: (servers: McpServerView[]) => void): void;
      emotion(): Promise<string>;
      feelings?(): Promise<FeelingsGuide>;
      copy(text: string): Promise<void>;
      diagnostics(seen: boolean): Promise<DiagnosticEntry[]>;
      openLog(): Promise<string | null>;
      clearDiagnostics(one?: { at: number; kind: string }): Promise<void>;
      touches?(): Promise<TouchEpisode[]>;
      wake(): Promise<void>;
      brainFacts(): Promise<BrainFacts>;
      phoneDetails?(): Promise<{ address: string | null; port: number; token: string } | null>;
      devices?(): Promise<ConnectedDevice[]>;
      relaunch?(): Promise<void>;
      request?(kind: 'screen' | 'microphone'): Promise<string>;
      access?(): Promise<{ screen: string; microphone: string }>;
      onPage?(cb: (page: string) => void): void;
      mindStatus?(): Promise<MindStatus>;
      mindSetup?(scope: SetupScope): Promise<boolean>;
      sessions(): Promise<Array<{ id: string; at: number; lines: string[]; live?: boolean }>>;
      onMindProgress?(cb: (p: SetupProgress) => void): void;
      close(): void;
      panelSize?(height: number): void;
      drag?(phase: 'start' | 'move' | 'end'): void;
      onPanelMotion?(fn: (kind: 'emerge' | 'recede', from: { x: number; y: number } | null) => void): void;
    };
  }
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/**
 * A triforce panel (main/settings-panel.ts): one page, no sidebar, in the pill's glass. The panel
 * window grows to the page, so the page says how tall it is whenever that changes.
 */
const inPanel = new URLSearchParams(location.search).has('panel');
document.body.classList.toggle('panel', inPanel);
if (inPanel) {
  const sheet = document.querySelector('main')!;
  // Watching the pages, not the sheet: the sheet is capped at the window, and a page is not.
  const report = new ResizeObserver(() => {
    const page = sheet.querySelector<HTMLElement>(':scope > .page:not([hidden])');
    const sheetPad = parseFloat(getComputedStyle(sheet).paddingTop) + parseFloat(getComputedStyle(sheet).paddingBottom);
    const bodyPad = parseFloat(getComputedStyle(document.body).paddingTop) + parseFloat(getComputedStyle(document.body).paddingBottom);
    const pad = sheetPad + bodyPad;
    // Layout height, not the box on screen: while it grows or folds the box is scaled.
    if (page) window.naviSettings?.panelSize?.(Math.ceil(page.offsetHeight + pad) + 2);
  });
  for (const page of sheet.querySelectorAll(':scope > .page')) report.observe(page);
  // Holding the panel by its top bar moves it, with the pill. Anywhere else a press selects text.
  makeDraggable(sheet, (phase) => window.naviSettings?.drag?.(phase), (e) => e.clientY - sheet.getBoundingClientRect().top <= PANEL_GRIP_PX);

  // It grows out of the piece that was pressed, with a little spring, and folds back into it.
  window.naviSettings?.onPanelMotion?.((kind, from) => {
    const r = sheet.getBoundingClientRect();
    sheet.style.transformOrigin = from ? `${from.x - r.left}px ${from.y - r.top}px` : '50% 100%';
    const folded = { transform: 'scale(0.05)', opacity: 0, filter: 'blur(6px)' };
    const open = { transform: 'scale(1)', opacity: 1, filter: 'blur(0px)' };
    sheet.getAnimations().forEach((a) => a.cancel());
    if (kind === 'emerge') {
      sheet.animate([folded, { transform: 'scale(1.015)', opacity: 1, filter: 'blur(0px)', offset: 0.75 }, open], {
        duration: 340,
        easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)',
        fill: 'both',
      });
    } else {
      sheet.animate([open, folded], { duration: 180, easing: 'cubic-bezier(0.5, 0, 0.9, 0.5)', fill: 'both' });
    }
  });
}

const saved = $('saved');
const warning = $('warning');
const keyInput = $<HTMLInputElement>('apiKey');
const cloudModelInput = $<HTMLInputElement>('cloudModel');
const vendorsRow = $('vendors');
const vendorSegmented = $('vendor');
const keyNote = $('key-note');
const coreTokenInput = $<HTMLInputElement>('coreToken');
const coreTokenNote = $('core-token-note');
const providerNote = $('provider-note');
const ollamaModelSuggestionNote = $('ollama-model-suggestion');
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
type PageName = 'navi' | 'interact' | 'actions' | 'diagnostics';
const pages = [...document.querySelectorAll<HTMLElement>('[data-page]')];
const navButtons = [...document.querySelectorAll<HTMLButtonElement>('nav [data-go]')];

function showPage(name: PageName): void {
  // A panel wears its piece's colour: green for Navi, blue for Interact, red for Actions, and
  // Diagnostics, the empty triangle between them, no colour at all.
  const piece = PAGE_PIECE[name];
  document.body.style.setProperty('--piece', piece ? PIECE_COLOR[piece] : '#8e8e93');
  for (const page of pages) page.hidden = page.dataset['page'] !== name;
  for (const button of navButtons) button.setAttribute('aria-selected', String(button.dataset['go'] === name));
  document.querySelector('main')?.scrollTo({ top: 0 });
  if (name === 'diagnostics') {
    void loadDiagnostics();
    void loadFeelings();
    void loadMemory();
    void loadChatLog();
    void loadPrompt();
  }
  if (name === 'actions') void loadActions();
}
for (const button of navButtons) button.addEventListener('click', () => showPage(button.dataset['go'] as PageName));
window.naviSettings?.onPage?.((name) => {
  // Connect to another Navi (her menu): the Navi page, with Somewhere else pressed and the address ready.
  if (name === 'connect') {
    showPage('navi');
    pickingElsewhere = true;
    void renderBrain().then(() => $<HTMLInputElement>('coreUrl').focus());
    return;
  }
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
  for (const button of vendorSegmented.querySelectorAll<HTMLButtonElement>('button')) {
    button.setAttribute('aria-pressed', String(button.dataset['provider'] === cloud?.id));
  }
  for (const field of document.querySelectorAll<HTMLElement>('[data-mode-only]')) {
    field.hidden = field.dataset['modeOnly'] !== mode || (mode === 'cloud' && !cloud);
  }
  // After the loop: the vendor row is marked mode-only too, and shows whenever cloud is pressed.
  vendorsRow.hidden = mode !== 'cloud';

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

  renderInteract(view);
  renderConnections();
  void renderBrain();
  void renderMind();
}

function cloudKeySetting(): string {
  const p = current && providerById(current.settings.provider);
  return p?.keySetting ?? 'openaiApiKey';
}

async function save(patch: Record<string, unknown>): Promise<void> {
  const result = await window.naviSettings?.save(patch);
  if (!result) return;
  render(result.view);
  // The keys are the settings that can be rejected: by the checks in shared/hotkey.ts, or by
  // another app that owns the key. Main keeps the last working one and says why.
  warning.textContent = result.keyProblems.join(' ');
  flashSaved();
}

// The key fields record a press instead of taking typed text, so what is saved is the physical
// key that was pressed, not a character whose meaning depends on the keyboard layout.
for (const id of ['hotkey', 'killHotkey', 'voiceHotkey']) {
  const field = document.getElementById(id);
  if (!(field instanceof HTMLInputElement)) continue;
  field.readOnly = true;
  field.placeholder = 'Press a shortcut';
  field.addEventListener('keydown', (e) => {
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    if (plain && e.key === 'Tab') return;
    e.preventDefault();
    if (plain && e.key === 'Escape') { field.blur(); return; }
    const accelerator = acceleratorFromKey(e);
    if (accelerator === null || accelerator === field.value) return;
    field.value = accelerator;
    field.dispatchEvent(new Event('change'));
  });
}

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

/** Her relationship line, under her name in the sidebar. */
function showRelationship(text: string): void {
  // How she feels and what she calls you; the numbers behind it are a hover away.
  const [feeling = '', level = ''] = text.split(' · ');
  const short = [feeling.replace(/\s*\(.*\)$/, ''), level.replace('_', ' ')].filter(Boolean).join(' · ');
  const line = $('relationship-short');
  line.textContent = short;
  line.title = text;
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

// Loaded alongside the chat log (see `loadChatLog`), not behind its own refresh: it is diagnostic
// state of the same kind as the sessions above it, and the text is selectable (`.layer > pre`),
// so there is nothing a copy button would do that dragging and ⌘C does not already do.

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

  if (memory.facts.length === 0 && memory.episodes.length === 0 && preferences.length === 0) {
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

// ---------------------------------------------------------------------------
// The chat log: every kept conversation, whole, one fold each
// ---------------------------------------------------------------------------

const chatLog = $('chat-log');

/** "User: hi" as a speaker in bold and what they said. */
function logLine(line: string): HTMLElement {
  const p = document.createElement('p');
  const m = /^(User|Navi|Assistant|Tool):\s?(.*)$/.exec(line);
  if (m) {
    const who = document.createElement('b');
    who.textContent = `${m[1] === 'User' ? 'You' : m[1] === 'Assistant' ? 'Navi' : m[1]}: `;
    p.append(who, m[2] ?? '');
  } else p.textContent = line;
  return p;
}

async function loadChatLog(): Promise<void> {
  const sessions = (await window.naviSettings?.sessions().catch(() => null)) ?? [];
  chatLog.replaceChildren();
  if (sessions.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'note';
    empty.style.padding = '12px 0';
    empty.textContent = 'No conversations yet.';
    chatLog.append(empty);
    return;
  }
  for (const s of sessions) {
    const fold = document.createElement('details');
    const summary = document.createElement('summary');
    const text = document.createElement('span');
    text.className = 'text';
    const first = s.lines.find((l) => l.startsWith('User: ')) ?? s.lines[0] ?? '';
    text.textContent = first.replace(/^User:\s?/, '');
    const when = document.createElement('span');
    when.className = 'when';
    when.textContent = s.live === true ? 'Now' : new Date(s.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    const lines = document.createElement('div');
    lines.className = 'lines';
    lines.append(...s.lines.map(logLine));
    if (s.live === true) {
      // Still going: kept, and forgettable, once it ends.
      fold.open = true;
      summary.append(text, when);
      fold.append(summary, lines);
      chatLog.append(fold);
      continue;
    }
    const forget = document.createElement('button');
    forget.type = 'button';
    forget.className = 'btn small';
    forget.textContent = 'Forget';
    forget.addEventListener('click', async (e) => {
      e.preventDefault();
      await window.naviSettings?.memoryForget(s.id);
      void loadChatLog();
      flashSaved();
    });
    summary.append(text, when, forget);
    fold.append(summary, lines);
    chatLog.append(fold);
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
// Interact: keys, voice, and her eyes
// ---------------------------------------------------------------------------

const voiceOn = $<HTMLInputElement>('voice-on');
const seeScreen = $<HTMLInputElement>('seeScreen');
const nuzzleSwitch = $<HTMLInputElement>('nuzzle');

/**
 * What macOS allows. A switch is on only when the thing works: wanted and allowed. Turning one on
 * asks macOS, which opens the System Settings pane where it is granted, and the switch comes on by
 * itself once it is.
 */
let access: { screen: string; microphone: string } = { screen: 'granted', microphone: 'granted' };
const allowed = (state: string): boolean => state === 'granted' || state === 'not-required';
let interactView: SettingsView | null = null;

async function refreshAccess(): Promise<void> {
  const next = await window.naviSettings?.access?.().catch(() => null);
  if (next) access = next;
  if (interactView) renderInteract(interactView);
}

/**
 * After a switch asks macOS, look again every second for a couple of minutes, so it comes on as
 * soon as the person allows it in System Settings, without coming back to this window first.
 */
let watching: ReturnType<typeof setInterval> | null = null;
function watchAccess(kind: 'screen' | 'microphone'): void {
  if (watching !== null) clearInterval(watching);
  const until = Date.now() + 120_000;
  watching = setInterval(() => {
    void refreshAccess().then(() => {
      if ((allowed(access[kind]) || Date.now() > until) && watching !== null) {
        clearInterval(watching);
        watching = null;
      }
    });
  }, 1000);
}

async function ask(kind: 'screen' | 'microphone'): Promise<void> {
  await window.naviSettings?.request?.(kind);
  await refreshAccess();
  if (!allowed(access[kind])) watchAccess(kind);
}

function renderInteract(view: SettingsView): void {
  interactView = view;
  const s = view.settings;
  // One switch for both directions: she speaks aloud and hears you, or neither.
  const voiceWanted = s.voiceOutput || s.voiceInput;
  voiceOn.checked = voiceWanted && allowed(access.microphone);
  $('talk-field').hidden = !voiceOn.checked;
  seeScreen.checked = s.seeScreen && allowed(access.screen);
  nuzzleSwitch.checked = s.nuzzle;
  for (const b of voicePickButtons) b.setAttribute('aria-pressed', String(b.dataset['voice'] === s.voice));
}

// Which voice she speaks in. A voice not downloaded yet shows the download under it.
const voicePickButtons = VOICE_CHOICES.map((v) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset['voice'] = v.id;
  b.textContent = v.label;
  b.addEventListener('click', () => void save({ voice: v.id }).then(() => renderMind()));
  return b;
});
$('voice-pick').append(...voicePickButtons);

voiceOn.addEventListener('change', async () => {
  const on = voiceOn.checked;
  await save({ voiceOutput: on, voiceInput: on });
  if (on) await ask('microphone');
  else void refreshAccess();
});

seeScreen.addEventListener('change', async () => {
  // Read before saving: the save re-renders, and a switch whose permission is missing renders off,
  // which used to skip the ask below, so System Settings never opened.
  const on = seeScreen.checked;
  await save({ seeScreen: on });
  if (on) await ask('screen');
  else void refreshAccess();
});

nuzzleSwitch.addEventListener('change', async () => {
  await save({ nuzzle: nuzzleSwitch.checked });
});

// macOS changes these behind her back (System Settings), so look again whenever she is looked at.
window.addEventListener('focus', () => void refreshAccess());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void refreshAccess();
});
void refreshAccess();

// ---------------------------------------------------------------------------
// Actions: her connections, in one list
// ---------------------------------------------------------------------------

let calendar: CalendarStatus | null = null;

async function loadActions(): Promise<void> {
  calendar = (await window.naviSettings?.calendarStatus()) ?? null;
  renderConnections();
}
void loadActions();

const CALENDAR_STATE: Record<CalendarStatus['state'], string> = {
  disconnected: 'Not connected',
  connected: 'Connected',
  'reconnect-required': 'Lost access',
  'admin-blocked': 'Blocked by your Workspace admin',
};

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
  renderConnections();
}

/** A built-in connection's row: its name, a status, and one or two buttons. */
function builtinRow(label: string, state: string, failed: boolean, buttons: Array<[string, () => void, boolean?]>): HTMLElement {
  const row = document.createElement('div');
  row.className = 'row mcp-row';
  const name = document.createElement('span');
  name.className = 'mcp-name';
  name.textContent = label;
  const status = document.createElement('span');
  status.className = `mcp-status${failed ? ' failed' : ''}`;
  status.textContent = state;
  row.append(name, status);
  for (const [text, run, danger] of buttons) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn small${danger ? ' danger' : ''}`;
    b.textContent = text;
    b.addEventListener('click', run);
    row.append(b);
  }
  return row;
}

/** Every connection, built in or added, as one list: the calendar, apps on this computer, then the rest. */
function renderConnections(): void {
  const rows: HTMLElement[] = [];
  if (calendar && calendar.state !== 'disconnected') {
    const ok = calendar.state === 'connected';
    rows.push(builtinRow('Google Calendar', statusMessage(calendar) ?? CALENDAR_STATE[calendar.state], !ok, [
      ok
        ? ['Disconnect', () => void disconnectCalendar()]
        : ['Reconnect', () => void connectCalendar()],
    ]));
  }
  const apps = String(current?.settings.allowedApps ?? '').split(',').map((a) => a.trim()).filter(Boolean);
  if (apps.length > 0) {
    rows.push(builtinRow('Apps on this computer', apps.join(', '), false, [
      ['Edit', () => openAppsForm()],
      ['Remove', () => void save({ allowedApps: '' }), true],
    ]));
  }
  rows.push(...mcpServers.map(mcpRow));
  mcpList.replaceChildren(...rows);
  $('connections-empty').hidden = rows.length > 0;
}

async function connectCalendar(): Promise<void> {
  calendar = (await window.naviSettings?.calendarConnect()) ?? calendar;
  renderConnections();
  flashSaved();
}
async function disconnectCalendar(): Promise<void> {
  await window.naviSettings?.calendarDisconnect();
  await loadActions();
  flashSaved();
}

const appsForm = $('apps-form');
function openAppsForm(): void {
  appsForm.hidden = false;
  $('allowedApps').focus();
}
$('apps-done').addEventListener('click', () => {
  appsForm.hidden = true;
});

function mcpRow(s: McpServerView): HTMLElement {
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

const addButton = $<HTMLButtonElement>('mcp-add');
const addMenu = $('add-menu');
const closeAddMenu = (): void => {
  addMenu.hidden = true;
  addButton.setAttribute('aria-expanded', 'false');
};
addButton.addEventListener('click', (e) => {
  e.stopPropagation();
  addMenu.hidden = !addMenu.hidden;
  addButton.setAttribute('aria-expanded', String(!addMenu.hidden));
});
document.addEventListener('click', closeAddMenu);
for (const item of addMenu.querySelectorAll<HTMLButtonElement>('[data-add]')) {
  item.addEventListener('click', () => {
    closeAddMenu();
    if (item.dataset['add'] === 'calendar') void connectCalendar();
    else if (item.dataset['add'] === 'apps') openAppsForm();
    else openMcpForm(null);
  });
}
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
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'btn small clear-one';
    clear.textContent = 'Clear';
    clear.addEventListener('click', () => {
      void window.naviSettings?.clearDiagnostics({ at: entry.at, kind: entry.kind }).then(() => loadDiagnostics());
    });
    card.append(clear);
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
$('open-log').addEventListener('click', () => void window.naviSettings?.openLog());
$('clear-diagnostics').addEventListener('click', () => {
  void window.naviSettings?.clearDiagnostics().then(() => loadDiagnostics());
});
// Touch (emotions.md §14): the runs of touches she has felt, newest first.
const touchList = $('touch-list');
async function loadTouches(): Promise<void> {
  const episodes = (await window.naviSettings?.touches?.()) ?? [];
  touchList.replaceChildren();
  if (episodes.length === 0) {
    const none = document.createElement('div');
    none.className = 'note';
    none.textContent = 'Nothing has touched her yet.';
    touchList.append(none);
    return;
  }
  for (const episode of episodes) {
    const line = document.createElement('div');
    line.className = 'note';
    line.textContent = `${new Date(episode.startedAt).toLocaleTimeString()} · ${describeEpisode(episode)}`;
    touchList.append(line);
  }
}
$('refresh-touches').addEventListener('click', () => void loadTouches());

// How she feels, as the numbers in her state: read only, nothing here changes her.
const feelingsList = $('feelings-list');
const feelingsWheel = $('feelings-wheel');

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** A unit-hexagon position (y up) as a percentage of the wheel's box. */
const at = (x: number, y: number, el: HTMLElement): void => {
  el.style.left = `${50 + 50 * x}%`;
  el.style.top = `${50 - 50 * y}%`;
};

/**
 * The colour guide: six emotions round a hexagon at the colour their High values light, happiness
 * and oblivion on a strip beside it (both sit in the hexagon's middle and differ only in how lit
 * she is), her colour as a dot on each, and what she actually feels outlined.
 */
function drawWheel(guide: FeelingsGuide): void {
  const hex = document.createElement('div');
  hex.className = 'hex';
  const face = document.createElement('div');
  face.className = 'face';
  hex.append(face);
  const middle = (m: WheelMark): boolean => Math.abs(m.x) < 0.01 && Math.abs(m.y) < 0.01;
  const tag = (m: WheelMark): HTMLElement => {
    const el = document.createElement('span');
    el.className = m.emotion === guide.emotion ? 'tag now' : 'tag';
    el.textContent = cap(m.emotion);
    el.title = m.high.length ? `${m.high.map(cap).join(', ')} High; the rest Low` : 'All three Low';
    return el;
  };
  for (const m of guide.marks.filter((m) => !middle(m))) {
    const el = tag(m);
    at(m.x * 1.38, m.y * 1.2, el);
    hex.append(el);
  }
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = guide.point.color;
  dot.title = `Her colour: ${guide.point.color}`;
  at(guide.point.x, guide.point.y, dot);
  hex.append(dot);

  const strip = document.createElement('div');
  strip.className = 'strip';
  const ends = guide.marks.filter(middle).sort((a, b) => b.lightness - a.lightness);
  const bar = document.createElement('div');
  bar.className = 'bar';
  const mark = document.createElement('span');
  mark.className = 'dot';
  mark.style.background = guide.point.color;
  mark.style.top = `${100 - 100 * guide.point.lightness}%`;
  bar.append(mark);
  strip.append(...(ends[0] ? [tag(ends[0])] : []), bar, ...(ends[1] ? [tag(ends[1])] : []));

  feelingsWheel.append(hex, strip);
}
async function loadFeelings(): Promise<void> {
  const guide = await window.naviSettings?.feelings?.().catch(() => null);
  feelingsList.replaceChildren();
  feelingsWheel.replaceChildren();
  if (!guide) {
    const none = document.createElement('div');
    none.className = 'note';
    none.textContent = 'She is asleep, so there is nothing to read.';
    feelingsList.append(none);
    return;
  }
  for (const row of guide.rows) {
    const line = document.createElement('div');
    line.className = 'feeling';
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = row.label;
    const value = document.createElement('span');
    value.className = 'value';
    value.textContent = row.value;
    const bar = document.createElement('span');
    bar.className = row.fill === undefined ? 'swatch' : 'bar';
    if (row.fill !== undefined) {
      const fill = document.createElement('i');
      fill.style.width = `${Math.round(row.fill * 100)}%`;
      if (row.color) fill.style.background = row.color;
      bar.append(fill);
    } else if (row.color) {
      bar.style.background = row.color;
    } else {
      bar.style.visibility = 'hidden';
    }
    const detail = document.createElement('span');
    detail.className = 'detail';
    detail.textContent = row.detail ?? '';
    line.append(label, bar, value, detail);
    feelingsList.append(line);
  }
  drawWheel(guide);
  // The emotion line in the sidebar comes from the same state; keep the two in step.
  showRelationship((await window.naviSettings?.emotion().catch(() => '')) ?? '');
}
$('refresh-feelings').addEventListener('click', () => void loadFeelings());

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    void loadDiagnostics();
    void loadTouches();
    void loadFeelings();
  }
});
void loadDiagnostics();
void loadTouches();
// The hands-on test checklist. Ticks are kept in this window's own storage, by step id, so a
// reworded step keeps its tick and a removed one simply drops out of the count.
const TICKS_KEY = 'navi.test-checklist.ticks';
const OPEN_KEY = 'navi.test-checklist.open';
const readSet = (key: string): Set<string> => {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return new Set(Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
};
const writeSet = (key: string, set: Set<string>): void => localStorage.setItem(key, JSON.stringify([...set]));
const ticks = readSet(TICKS_KEY);
const openSections = readSet(OPEN_KEY);
const testSections = $('test-sections');

function renderTestChecklist(): void {
  const all = progress(TEST_CHECKLIST, ticks);
  $('test-progress').textContent = `${all.done} of ${all.total} checked · list updated ${UPDATED}`;
  testSections.replaceChildren(...TEST_CHECKLIST.map(testSection));
}

function testSection(section: TestSection): HTMLElement {
  const details = document.createElement('details');
  details.className = 'more';
  details.open = openSections.has(section.id);
  details.addEventListener('toggle', () => {
    if (details.open) openSections.add(section.id);
    else openSections.delete(section.id);
    writeSet(OPEN_KEY, openSections);
  });

  const summary = document.createElement('summary');
  const { done, total } = progress([section], ticks);
  const count = document.createElement('span');
  count.className = done === total ? 'count done' : 'count';
  count.textContent = `${done}/${total}`;
  summary.append(section.title, count);
  details.append(summary);

  if (section.intro) {
    const intro = document.createElement('p');
    intro.className = 'note';
    intro.textContent = section.intro;
    details.append(intro);
  }

  for (const step of section.steps) {
    const row = document.createElement('label');
    row.className = 'test-step';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = ticks.has(step.id);
    box.addEventListener('change', () => {
      if (box.checked) ticks.add(step.id);
      else ticks.delete(step.id);
      writeSet(TICKS_KEY, ticks);
      renderTestChecklist();
    });
    const what = document.createElement('span');
    what.textContent = step.do;
    row.append(box, what);
    if (step.watch) {
      const watch = document.createElement('span');
      watch.className = 'watch';
      watch.textContent = `Watch: ${step.watch}`;
      row.append(watch);
    }
    details.append(row);
  }
  return details;
}

$('test-clear').addEventListener('click', () => {
  ticks.clear();
  writeSet(TICKS_KEY, ticks);
  renderTestChecklist();
});
renderTestChecklist();

// Where her brain lives (NAV-165).
const brainHomeButtons = [...document.querySelectorAll<HTMLButtonElement>('#brain-home button')];
const brainElsewhere = $('brain-elsewhere');
/** "Somewhere else" was pressed and no address has been entered yet, so nothing is saved. */
let pickingElsewhere = false;

$('brain-moving').textContent = MOVING_COPY;
for (const button of brainHomeButtons) {
  button.textContent = BRAIN_ANSWERS[button.dataset['home'] === 'elsewhere' ? 'elsewhere' : 'here'].title;
  button.addEventListener('click', () => {
    if (button.dataset['home'] === 'here') {
      pickingElsewhere = false;
      void save(brainChoicePatch('here') ?? {});
    } else {
      pickingElsewhere = true;
      void renderBrain();
    }
  });
}

$('connect-now').addEventListener('click', async () => {
  const patch = brainChoicePatch('elsewhere', $<HTMLInputElement>('coreUrl').value, coreTokenInput.value);
  if (!patch) {
    $('brain-moving').textContent = 'Enter the other Navi’s address first, like ws://100.101.102.103:7420.';
    return;
  }
  await save(patch);
  await window.naviSettings?.relaunch?.();
});

async function renderBrain(): Promise<void> {
  const facts = await window.naviSettings?.brainFacts();
  if (!facts) return;
  const home = facts.home === 'elsewhere' || pickingElsewhere ? 'elsewhere' : 'here';
  for (const button of brainHomeButtons) button.setAttribute('aria-pressed', String(button.dataset['home'] === home));
  $('brain-home-note').textContent = BRAIN_ANSWERS[home].detail;
  brainElsewhere.hidden = home !== 'elsewhere';
  void renderPhone(home === 'here');

  // Her model is set where she lives: shown, not editable, when that is somewhere else.
  const readOnly = modelFieldsReadOnly(facts.home);
  $('model-editable').hidden = readOnly;
  $('model-elsewhere').hidden = !readOnly;
  if (readOnly) {
    $<HTMLInputElement>('brain-provider').value = facts.model?.label ?? 'Not known yet';
    $<HTMLInputElement>('brain-model').value = facts.model?.model ?? 'Not known yet';
    $('brain-model-note').textContent = MODEL_SET_ELSEWHERE_COPY;
  }
}

// More devices: the phone, or another computer, reach her here over Tailscale (ADR 0003).
let devicesTimer: ReturnType<typeof setInterval> | null = null;
const phoneSwitch = $<HTMLInputElement>('phoneAccess');
phoneSwitch.addEventListener('change', () => void save({ phoneAccess: phoneSwitch.checked }));
$('phone-copy').addEventListener('click', () => void window.naviSettings?.copy($<HTMLInputElement>('phone-token').value));

async function renderPhone(livesHere: boolean): Promise<void> {
  $('phone-field').hidden = !livesHere;
  if (!livesHere) return;
  const details = await window.naviSettings?.phoneDetails?.();
  $('devices').hidden = !details;
  if (details) {
    void renderDevices();
    devicesTimer ??= setInterval(() => void renderDevices(), 5000);
  } else if (devicesTimer !== null) {
    clearInterval(devicesTimer);
    devicesTimer = null;
  }
  phoneSwitch.checked = Boolean(details);
  $('phone-token-row').hidden = !details;
  $<HTMLInputElement>('phone-token').value = details?.token ?? '';
  $('phone-note').textContent = !details
    ? 'Lets your phone or another computer reach her here, over Tailscale.'
    : details.address
      ? `Connect with ws://${details.address}:${details.port} and this token.`
      : `Turn on Tailscale on this Mac first.`;
}

/** Everything connected to her right now, this computer first. */
async function renderDevices(): Promise<void> {
  const list = $('devices');
  const devices = (await window.naviSettings?.devices?.()) ?? [];
  list.replaceChildren(...devices.map((d) => {
    const li = document.createElement('li');
    li.textContent = deviceLine(d);
    return li;
  }));
  if (devices.length === 0) list.textContent = 'Nothing is connected right now.';
}

// ---------------------------------------------------------------------------------------------
// Her mind on this computer: offered when something is missing, fetched only on the person's yes
// ---------------------------------------------------------------------------------------------

interface MindStatus {
  here: boolean;
  plan: SetupStep[];
  offer: string;
  action: string;
  voiceMissing: boolean;
  /** What the voice section offers, for what is actually missing. */
  voiceOffer: string;
  voiceAction: string;
  running: SetupScope | null;
  hotkey: string;
}

/** One download section: her mind (Navi page) or her voice (under Interact › Voice). Each has its own bar and button. */
function setupPart(scope: SetupScope, prefix: string) {
  const part = {
    scope,
    section: $(`${prefix}-section`),
    offer: $(`${prefix}-offer`),
    bar: $(`${prefix}-bar`),
    fill: $(`${prefix}-fill`),
    note: $(prefix === 'mind' ? 'mind-note' : 'voice-progress'),
    go: $<HTMLButtonElement>(`${prefix}-go`),
  };
  part.go.addEventListener('click', () => {
    active = scope;
    part.go.disabled = true;
    part.bar.hidden = false;
    part.note.textContent = '';
    void window.naviSettings?.mindSetup?.(scope).finally(() => {
      active = null;
      part.go.disabled = false;
      void renderMind();
    });
  });
  return part;
}

/** The part a press started, so progress lands under the button that was pressed. */
let active: SetupScope | null = null;
const mindPart = setupPart('mind', 'mind');
const voicePart = setupPart('voice', 'voice');

async function renderMind(): Promise<void> {
  const status = await window.naviSettings?.mindStatus?.().catch(() => null);
  if (!status || active) return;
  const missing = status.plan.length > 0;
  mindPart.section.hidden = !missing;
  if (missing) {
    mindPart.offer.textContent = status.offer;
    mindPart.go.textContent = status.action;
    mindPart.go.disabled = status.running !== null;
    mindPart.bar.hidden = status.running !== 'mind';
  }

  // Her voice sits under the Voice switch, and only while it still has to be fetched.
  voicePart.section.hidden = !status.voiceMissing;
  voicePart.offer.textContent = status.voiceOffer || VOICE_OFFER;
  // A failed attempt keeps its "Try again" until it is pressed.
  if (voicePart.go.textContent !== 'Try again' && status.running !== 'voice') voicePart.go.textContent = status.voiceAction || 'Download her voice';
  voicePart.go.disabled = status.running !== null;
  voicePart.bar.hidden = status.running !== 'voice';
}

window.naviSettings?.onMindProgress?.((p) => {
  const part = (active ?? (p.step === 'voice' ? 'voice' : 'mind')) === 'voice' ? voicePart : mindPart;
  part.bar.hidden = p.step === 'failed' || p.step === 'done';
  part.bar.classList.toggle('unknown', p.fraction === null);
  part.fill.style.width = p.fraction === null ? '' : `${Math.round(p.fraction * 100)}%`;
  if (p.step === 'done') {
    part.note.textContent = '';
    return;
  }
  if (p.step === 'failed') {
    part.note.textContent = p.message;
    part.go.textContent = 'Try again';
    return;
  }
  // The button already says what is happening; the note underneath does not need to repeat it.
  part.note.textContent = '';
  part.go.textContent = p.message;
});

void renderMind();
setInterval(() => {
  if (!document.hidden) void renderMind();
}, 3000);
