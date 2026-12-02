/**
 * The first-run guide (NAV-92).
 *
 * Thin, like the chat surface: it renders what the main process reports and sends what the user
 * chooses. The one rule it enforces on its own is the ticket's rule — nothing here is allowed
 * to fail silently, so every row shows its live state and every unmet requirement names the
 * next step.
 *
 * The checklist polls rather than waiting for a restart. macOS grants these permissions in
 * another application entirely, and a checklist that only updates when Navi relaunches teaches
 * the user that granting the permission did not work.
 */

import {
  BRAIN_ANSWERS, BRAIN_QUESTION, brainChoicePatch, brainStatement, describeBrainCheck, MOVING_COPY, seenValue,
  type BrainCheckResult, type BrainFacts,
} from '../shared/brain.js';
import { providerById } from '../shared/providers.js';
import {
  blockers,
  PERMISSION_COPY,
  cloudVendors,
  ollamaDefault,
  ollamaVersionNote,
  pathOf,
  vendorCopy,
  type OnboardingState,
  type PermissionKind,
  type PermissionState,
} from '../shared/onboarding.js';

declare global {
  interface Window {
    naviOnboarding?: {
      status(): Promise<
        OnboardingState & { ollamaModels: string[]; ollamaVersion?: string | null; hasApiKey: Record<string, boolean> }
      >;
      save(patch: Record<string, unknown>): Promise<unknown>;
      request(kind: string): Promise<PermissionState>;
      open(url: string): Promise<void>;
      finish(): void;
      brainCheck(): Promise<BrainCheckResult>;
      brainFacts(): Promise<BrainFacts>;
    };
  }
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const paths = { local: $('path-local'), cloud: $('path-cloud') };
const vendorBar = $('vendors');
const vendorCopyEl = $('vendor-copy');
const vendorPrivacy = $('vendor-privacy');
const chooseCloud = $<HTMLButtonElement>('choose-cloud');
const ollamaTag = $('ollama-tag');
const ollamaDetail = $('ollama-detail');
const keyInput = $<HTMLInputElement>('key');
const keyDetail = $('key-detail');
const permissionRows = $('permissions');
const permissionsNote = $('permissions-note');
const ready = $('ready');

/** How often the checklist re-reads the world. Fast enough to feel live, slow enough to be free. */
const POLL_MS = 1500;

const ORDER: PermissionKind[] = ['screen', 'accessibility', 'helperAccessibility', 'microphone'];

function renderPermissions(state: OnboardingState): void {
  // Rebuilt each poll rather than diffed: three rows, and the alternative is a cache that can
  // disagree with what the OS just said.
  permissionRows.replaceChildren();

  for (const kind of ORDER) {
    const status = state.permissions[kind];
    if (status === 'not-required') continue;

    const row = document.createElement('div');
    row.className = 'perm';

    const dot = document.createElement('span');
    dot.className = `light ${status}`;

    const body = document.createElement('div');
    body.className = 'body';

    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = PERMISSION_COPY[kind].title;

    const why = document.createElement('div');
    why.className = 'why';
    why.textContent = PERMISSION_COPY[kind].why;

    body.append(title, why);

    const action = document.createElement('button');
    action.type = 'button';
    action.className = status === 'granted' ? 'btn small' : 'btn small primary';
    action.textContent = status === 'granted' ? 'Granted' : kind === 'helperAccessibility' ? 'Add navi-helper' : 'Allow…';
    action.disabled = status === 'granted';
    action.addEventListener('click', () => {
      void window.naviOnboarding?.request(kind).then(refresh);
    });

    row.append(dot, body, action);
    permissionRows.append(row);
  }

  permissionsNote.textContent =
    state.permissions.screen === 'unknown'
      ? 'Screen Recording has not been asked for yet. macOS will ask the first time I try to look.'
      : '';
}

type Status = OnboardingState & { ollamaModels: string[]; ollamaVersion?: string | null; hasApiKey: Record<string, boolean> };

/** The vendor the person has picked in the cloud card; null until they (or their config) choose. */
let vendor: string | null = null;
let vendorsSeeded = false;
let savedKeys: Record<string, boolean> = {};

/** Built from the registry, so a new cloud entry is a new segment with no change here. */
function buildVendorPicker(): void {
  vendorBar.replaceChildren();
  for (const v of cloudVendors()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset['provider'] = v.id;
    b.textContent = v.label;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      vendor = v.id;
      renderVendor();
    });
    vendorBar.append(b);
  }
}

function renderVendor(): void {
  for (const b of vendorBar.querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(b.dataset['provider'] === vendor));
  }
  const entry = vendor ? providerById(vendor) : undefined;
  chooseCloud.disabled = !entry;
  keyInput.disabled = !entry;
  if (!entry) return;

  const copy = vendorCopy(entry, savedKeys[entry.id] === true);
  keyInput.placeholder = copy.keyPlaceholder;
  keyDetail.textContent = savedKeys[entry.id] ? 'A key is saved.' : '';
  vendorPrivacy.textContent = copy.privacy;

  vendorCopyEl.replaceChildren(`Needs a ${copy.label} key`);
  if (copy.keyUrl) {
    const url = copy.keyUrl;
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'btn quiet small';
    link.textContent = copy.keyHost;
    link.addEventListener('click', () => void window.naviOnboarding?.open(url));
    vendorCopyEl.append(', from ', link);
  }
  const code = document.createElement('code');
  code.textContent = copy.defaultModel;
  vendorCopyEl.append('. I start with ', code, '.');
}

function renderProvider(state: Status): void {
  savedKeys = state.hasApiKey;
  const current = pathOf(state.provider.provider);
  for (const [name, el] of Object.entries(paths)) {
    el.setAttribute('aria-selected', String(current === name));
  }
  // Preselect only a vendor that is already configured, and only once: the poll must not undo
  // a choice the person is in the middle of making.
  if (!vendorsSeeded) {
    vendorsSeeded = true;
    if (current === 'cloud') vendor = state.provider.provider;
  }
  renderVendor();

  // The chosen card says so on its button, rather than offering to choose it again.
  $('choose-ollama').textContent = current === 'local' ? 'Using this Mac' : 'Use this Mac';
  const live = state.provider.ollamaReachable;
  ollamaTag.textContent = live ? 'Ollama is running' : 'Ollama is not running';
  $('ollama-light').className = `light ${live ? 'good' : 'warn'}`;

  ollamaDetail.textContent = !live
    ? 'Nothing answering yet.'
    : state.ollamaModels.length === 0
      ? 'Running, but no models pulled yet.'
      : `Running · ${state.ollamaModels.slice(0, 3).join(', ')}`;
  const old = live ? ollamaVersionNote(state.ollamaVersion) : null;
  if (old !== null) ollamaDetail.textContent += ` ${old}`;
}

// The pull instruction names the registry's default, so it cannot drift from what she runs (NAV-153).
const pullCommand = document.getElementById('ollama-pull');
if (pullCommand) pullCommand.textContent = `ollama pull ${ollamaDefault()}`;

function renderReady(state: OnboardingState): void {
  const problems = blockers(state);
  const fatal = problems.filter((b) => b.fatal);

  ready.classList.toggle('blocked', fatal.length > 0);
  ready.textContent =
    fatal.length > 0
      ? (fatal[0]?.message ?? '')
      : problems.length > 0
        ? `Ready. ${problems[0]?.message ?? ''}`
        : 'Ready when you are.';
}

async function refresh(): Promise<void> {
  const state = await window.naviOnboarding?.status();
  if (!state) return;
  renderProvider(state);
  renderPermissions(state);
  renderReady(state);
}

$('choose-ollama').addEventListener('click', () => {
  void window.naviOnboarding?.save({ provider: 'ollama' }).then(refresh);
});

chooseCloud.addEventListener('click', () => {
  const entry = vendor ? providerById(vendor) : undefined;
  if (!entry) return;
  const key = keyInput.value.trim();
  // An empty box means "keep whatever is stored", the same rule the settings window follows —
  // so choosing this path twice does not erase the key you pasted the first time.
  const patch: Record<string, unknown> = { provider: entry.id };
  if (key !== '' && entry.keySetting) patch[entry.keySetting] = key;
  keyInput.value = '';
  void window.naviOnboarding?.save(patch).then(refresh);
});

$('ollama-link').addEventListener('click', () => {
  void window.naviOnboarding?.open('https://ollama.com/download');
});
$('finish').addEventListener('click', () => {
  // Reading the statement here is what makes it read: it is not announced again until it changes.
  void (async () => {
    const facts = await window.naviOnboarding?.brainFacts().catch(() => null);
    if (facts) await window.naviOnboarding?.save({ seenLeaves: seenValue(facts) });
    window.naviOnboarding?.finish();
  })();
});

buildVendorPicker();
void refresh();
setInterval(() => void refresh(), POLL_MS);

// Where her brain lives, and what leaves this computer (NAV-165). Its own functions and elements,
// so the provider guide above is untouched.
const brainButtons = [...document.querySelectorAll<HTMLButtonElement>('#brain-home button')];
let brainPicking: 'here' | 'elsewhere' | null = null;

$('brain-question').textContent = BRAIN_QUESTION;
$('brain-moving').textContent = MOVING_COPY;
for (const b of brainButtons) b.textContent = BRAIN_ANSWERS[b.dataset['home'] === 'elsewhere' ? 'elsewhere' : 'here'].title;

async function renderBrain(): Promise<void> {
  const facts = await window.naviOnboarding?.brainFacts().catch(() => null);
  if (!facts) return;
  const home = brainPicking ?? facts.home;
  for (const b of brainButtons) b.setAttribute('aria-pressed', String(b.dataset['home'] === home));
  $('brain-home-note').textContent = BRAIN_ANSWERS[home].detail;
  $('brain-elsewhere').hidden = home !== 'elsewhere';
  // Somewhere else, her model is chosen where she lives: there is nothing to pick here.
  $('model-paths').hidden = home === 'elsewhere';
  const statement = brainStatement(facts);
  const list = $('keeps-list');
  list.replaceChildren();
  for (const line of [...statement.keeps, ...statement.leaves]) {
    const item = document.createElement('li');
    item.textContent = line.text;
    list.append(item);
  }
  $('keeps-nothing').textContent = statement.nothingLeaves ?? '';
}

for (const b of brainButtons) {
  b.addEventListener('click', () => {
    if (b.dataset['home'] === 'here') {
      brainPicking = null;
      void window.naviOnboarding?.save(brainChoicePatch('here') ?? {}).then(renderBrain);
    } else {
      brainPicking = 'elsewhere';
      void renderBrain();
    }
  });
}

$('brain-use').addEventListener('click', () => {
  const patch = brainChoicePatch('elsewhere', $<HTMLInputElement>('brain-address').value, $<HTMLInputElement>('brain-token').value);
  if (!patch) {
    $('brain-check-note').textContent = 'That address does not look right. It starts with ws://.';
    return;
  }
  $<HTMLInputElement>('brain-token').value = '';
  brainPicking = null;
  void window.naviOnboarding?.save(patch).then(renderBrain);
});

$('brain-check').addEventListener('click', async () => {
  $('brain-check-note').textContent = 'Checking…';
  try {
    const result = await window.naviOnboarding?.brainCheck();
    $('brain-check-note').textContent = result ? describeBrainCheck(result) : '';
  } catch {
    $('brain-check-note').textContent = 'She is not reachable from here yet.';
  }
});

void renderBrain();

// The steps (hello, where she thinks, what she may see, ready). Forward is always allowed: the
// last step says plainly what is still missing, and nothing is lost by coming back to it later.
const steps = [...document.querySelectorAll<HTMLElement>('[data-step]')];
const dots = [...document.querySelectorAll<HTMLElement>('#dots span')];
const back = $<HTMLButtonElement>('back');
const next = $<HTMLButtonElement>('next');
const finish = $<HTMLButtonElement>('finish');
let at = 0;

function go(to: number): void {
  at = Math.max(0, Math.min(steps.length - 1, to));
  steps.forEach((step, i) => (step.hidden = i !== at));
  dots.forEach((dot, i) => dot.classList.toggle('on', i === at));
  const last = at === steps.length - 1;
  back.hidden = at === 0;
  next.hidden = last;
  finish.hidden = !last;
  ready.hidden = !last;
  next.textContent = at === 0 ? 'Let’s start' : 'Next';
  document.querySelector('main')?.scrollTo({ top: 0 });
  (last ? finish : next).focus();
}
back.addEventListener('click', () => go(at - 1));
next.addEventListener('click', () => go(at + 1));
go(0);
