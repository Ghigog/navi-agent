/**
 * The first-run guide (NAV-92), as a conversation.
 *
 * She introduces herself the way she talks everywhere else: a line of hers condenses in a glass
 * bubble, and the answers you can give appear under it. Picking one sends it up as smoke and she
 * says the next thing. Every beat is in onboarding.html; this file decides which one is showing,
 * what she says on it, and wires the controls on it to settings, as the old form did.
 *
 * Thin otherwise: it renders what the main process reports and sends what the user chooses. The
 * ticket's rule still holds — nothing here fails silently. The permission rows show their live
 * state, and the last beat says what is still missing.
 *
 * The checklist polls rather than waiting for a restart. macOS grants these permissions in
 * another application entirely, and a checklist that only updates when Navi relaunches teaches
 * the user that granting the permission did not work.
 */

import { brainChoicePatch, brainStatement, describeBrainCheck, MOVING_COPY, seenValue, type BrainCheckResult, type BrainFacts } from '../shared/brain.js';
import { providerById } from '../shared/providers.js';
import {
  blockers,
  PERMISSION_COPY,
  cloudVendors,
  keyLabel,
  ollamaDefault,
  ollamaVersionNote,
  pathOf,
  vendorCopy,
  type OnboardingState,
  type PermissionKind,
  type PermissionState,
} from '../shared/onboarding.js';
import { pauseAfter, typeStep } from '../shared/whisper.js';
import { openGift } from './gift.js';
import { mountHer } from './her.js';

type Status = OnboardingState & {
  ollamaModels: string[];
  ollamaVersion?: string | null;
  hasApiKey: Record<string, boolean>;
  hotkey?: string;
};

declare global {
  interface Window {
    naviOnboarding?: {
      status(): Promise<Status>;
      save(patch: Record<string, unknown>): Promise<unknown>;
      request(kind: string): Promise<PermissionState>;
      open(url: string): Promise<void>;
      finish(): void;
      release(at: { x: number; y: number }): void;
      gifted(): void;
      onboarded(): Promise<boolean>;
      brainCheck(): Promise<BrainCheckResult>;
      brainFacts(): Promise<BrainFacts>;
    };
  }
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const say = $('say');
const orb = mountHer($<HTMLCanvasElement>('orb'), 120).fairy;
const smoke = $('smoke');
const leaves = $('leaves');
const back = $<HTMLButtonElement>('back');
const skip = $<HTMLButtonElement>('skip');
const dots = [...document.querySelectorAll<HTMLElement>('#dots span')];
const vendorBar = $('vendors');
const vendorCopyEl = $('vendor-copy');
const vendorPrivacy = $('vendor-privacy');
const chooseCloud = $<HTMLButtonElement>('choose-cloud');
const keyInput = $<HTMLInputElement>('key');
const keyDetail = $('key-detail');
const permissionRows = $('permissions');
const permissionsNote = $('permissions-note');
const ready = $('ready');

/** How often the checklist re-reads the world. Fast enough to feel live, slow enough to be free. */
const POLL_MS = 1500;

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, reduceMotion ? 0 : ms));

let last: Status | null = null;

// ---------------------------------------------------------------------------------------------
// What she says on each beat
// ---------------------------------------------------------------------------------------------

type Beat = 'brain' | 'mac' | 'cloud' | 'else' | 'sight' | 'ready';

/** The brain beats: "What leaves this computer" sits under them, and they can be skipped. */
const BRAIN_BEATS: Beat[] = ['brain', 'mac', 'cloud', 'else'];

function macLine(): string {
  if (last === null) return 'Then I’ll think with Ollama, right here.';
  if (!last.provider.ollamaReachable) {
    return 'Then I’ll think with Ollama. It isn’t running yet: install it, pull my model, and leave it open. I’ll notice.';
  }
  const model = last.ollamaModels[0];
  return model === undefined
    ? 'Ollama is running, but I don’t have a model yet. Pull mine and I’ll notice.'
    : `Then I’ll think with Ollama. It’s running, and I found ${model}, so I’m ready.`;
}

const LINES: Record<Beat, () => string> = {
  brain: () => 'Where should I think?',
  mac: macLine,
  cloud: () => 'Which one? I’ll need a key. It stays on this computer, but what you ask me goes to them.',
  else: () => 'Tell me where. My model is chosen there, so there’s nothing else to pick.',
  sight: () => 'Now, what may I see? macOS asks about each one. I’ll light up as you allow them.',
  ready: () => `That’s everything. Press ${keyLabel(last?.hotkey ?? 'Shift+Command+N')} whenever you want me, or just click me.`,
};

// ---------------------------------------------------------------------------------------------
// Her words, condensing; your answers, going up as smoke
// ---------------------------------------------------------------------------------------------

let speaking = 0;

/** Types a line into her bubble the way the chat does: by glyph, each one condensing, with breaths. */
function speak(text: string): Promise<void> {
  const id = ++speaking;
  say.classList.remove('gone');
  say.replaceChildren();
  if (reduceMotion) {
    say.textContent = text;
    return Promise.resolve();
  }
  const glyphs = [...text];
  let shown = 0;
  let drawn = 0;
  let hold = 0;
  let word: HTMLSpanElement | null = null;
  let then = performance.now();
  return new Promise((done) => {
    const tick = (now: number): void => {
      if (id !== speaking) return done();
      const dt = Math.min(64, now - then);
      then = now;
      if (hold > 0) {
        hold -= dt;
      } else {
        shown = Math.min(glyphs.length, shown + typeStep(glyphs.length - shown, dt));
        while (drawn < Math.floor(shown)) {
          const ch = glyphs[drawn++] ?? '';
          if (/\s/.test(ch)) {
            say.append(ch);
            word = null;
          } else {
            if (word === null) {
              word = document.createElement('span');
              word.className = 'w';
              say.append(word);
            }
            const g = document.createElement('span');
            g.className = 'g';
            g.textContent = ch;
            word.append(g);
          }
          const after = glyphs[drawn];
          if (after === undefined || /\s/.test(after)) {
            hold = pauseAfter(ch, glyphs.length - drawn);
            if (hold > 0) {
              shown = drawn;
              break;
            }
          }
        }
      }
      if (drawn < glyphs.length) requestAnimationFrame(tick);
      else done();
    };
    requestAnimationFrame(tick);
  });
}

/** The answer you picked lifts off where it was, letter by letter, like anything you send her. */
function puff(from: HTMLElement): void {
  const label = (from.firstChild?.textContent ?? from.textContent ?? '').trim();
  if (label === '') return;
  const rect = from.getBoundingClientRect();
  const cloud = document.createElement('div');
  cloud.className = 'cloud';
  const style = getComputedStyle(from);
  cloud.style.left = `${rect.left + parseFloat(style.paddingLeft)}px`;
  cloud.style.top = `${rect.top + parseFloat(style.paddingTop)}px`;
  if (from.classList.contains('solo')) {
    cloud.style.left = `${rect.left}px`;
    cloud.style.width = `${rect.width}px`;
    cloud.style.textAlign = 'center';
  }
  const letters = [...label];
  const spread = Math.min(9, 360 / Math.max(1, letters.length));
  letters.forEach((ch, i) => {
    const span = document.createElement('span');
    span.textContent = ch;
    span.style.animationDelay = `${Math.round(i * spread)}ms`;
    span.style.setProperty('--dx', `${(Math.random() - 0.4) * 12}px`);
    span.style.setProperty('--dy', `${-10 - Math.random() * 16}px`);
    span.style.setProperty('--rot', `${(Math.random() - 0.5) * 10}deg`);
    cloud.append(span);
  });
  smoke.append(cloud);
  setTimeout(() => cloud.remove(), 1000 + letters.length * spread);
}

// ---------------------------------------------------------------------------------------------
// Moving between beats
// ---------------------------------------------------------------------------------------------

const beats = new Map<Beat, HTMLElement>(
  [...document.querySelectorAll<HTMLElement>('[data-beat]')].map((el) => [el.dataset['beat'] as Beat, el]),
);
const trail: Beat[] = [];
let current: Beat = 'brain';
let showing = 0;

async function show(beat: Beat, remember = true): Promise<void> {
  const id = ++showing;
  current = beat;
  if (remember) trail.push(beat);
  for (const el of beats.values()) {
    el.hidden = true;
    el.classList.remove('released');
  }
  leaves.hidden = true;
  leaves.classList.remove('released');
  const el = beats.get(beat);
  const section = Number(el?.dataset['section'] ?? 0);
  dots.forEach((dot, i) => dot.classList.toggle('on', i === section));
  back.hidden = trail.length < 2;
  skip.hidden = !BRAIN_BEATS.includes(beat);
  document.querySelector('main')?.scrollTo({ top: 0 });

  await speak(LINES[beat]());
  if (id !== showing || !el) return;
  await pause(250);
  if (id !== showing) return;
  [...el.children].forEach((child, i) => (child as HTMLElement).style.setProperty('--i', String(i)));
  el.hidden = false;
  leaves.hidden = !BRAIN_BEATS.includes(beat) || beat === 'brain';
  // Enter answers straight away; the ring only shows once someone is using the keyboard.
  el.querySelector<HTMLElement>('input:not(:disabled), .choice:not(:disabled)')?.focus({
    preventScroll: true,
    focusVisible: false,
  } as FocusOptions);
}

/** Leave this beat for another: what you picked goes up as smoke, her words thin away. */
async function advance(to: Beat, from?: HTMLElement): Promise<void> {
  if (from) puff(from);
  beats.get(current)?.classList.add('released');
  leaves.classList.add('released');
  say.classList.add('gone');
  await pause(600);
  await show(to);
}

for (const el of document.querySelectorAll<HTMLButtonElement>('[data-to]')) {
  el.addEventListener('click', () => void advance(el.dataset['to'] as Beat, el));
}
back.addEventListener('click', () => {
  if (trail.length < 2) return;
  trail.pop();
  void show(trail[trail.length - 1] ?? 'brain', false);
});
skip.addEventListener('click', () => void advance('sight'));

/** She brightens a moment when you give her something. */
function glow(): void {
  orb.react('kind');
}

// ---------------------------------------------------------------------------------------------
// What she may see
// ---------------------------------------------------------------------------------------------

const ORDER: PermissionKind[] = ['screen', 'accessibility', 'helperAccessibility', 'microphone'];

/** Her own words for each permission; System Settings' name for it is on the row's tooltip. */
const ASK: Record<PermissionKind, { title: string; why: string }> = {
  screen: {
    title: 'See your screen',
    why: 'So I can look when you ask. Without it I say so, never guess.',
  },
  accessibility: {
    title: 'Hear my summon key anywhere',
    why: 'So my key works while you’re in another app.',
  },
  helperAccessibility: {
    title: 'Use buttons and fields for you',
    why: 'So I can click and type for you. If navi-helper isn’t listed, press +.',
  },
  microphone: {
    title: 'Listen when you hold the talk key',
    why: 'Only if you want to talk instead of type.',
  },
};

const rows = new Map<PermissionKind, { row: HTMLElement; lamp: HTMLElement; action: HTMLButtonElement }>();
const asked = new Set<PermissionKind>();
const granted = new Set<PermissionKind>();

function renderPermissions(state: OnboardingState): void {
  for (const kind of ORDER) {
    const status = state.permissions[kind];
    let entry = rows.get(kind);
    if (status === 'not-required') {
      entry?.row.remove();
      rows.delete(kind);
      continue;
    }
    if (!entry) {
      const row = document.createElement('div');
      row.className = 'row';
      row.title = PERMISSION_COPY[kind].title;
      const lamp = document.createElement('span');
      const body = document.createElement('div');
      body.className = 't';
      const title = document.createElement('b');
      title.textContent = ASK[kind].title;
      const why = document.createElement('span');
      why.className = 'why';
      why.textContent = ASK[kind].why;
      body.append(title, why);
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'btn small primary perm-action';
      action.addEventListener('click', () => {
        asked.add(kind);
        lamp.className = 'lamp wait';
        void window.naviOnboarding?.request(kind).then(refresh);
      });
      row.append(lamp, body, action);
      // Kept in ORDER even when a row comes back after being not-required.
      const after = ORDER.slice(ORDER.indexOf(kind) + 1)
        .map((k) => rows.get(k)?.row)
        .find((r) => r !== undefined);
      permissionRows.insertBefore(row, after ?? null);
      entry = { row, lamp, action };
      rows.set(kind, entry);
    }
    const on = status === 'granted';
    if (on && !granted.has(kind)) {
      if (asked.has(kind)) glow();
      granted.add(kind);
    }
    if (!on) granted.delete(kind);
    entry.lamp.className = on ? 'lamp on' : asked.has(kind) ? 'lamp wait' : 'lamp';
    entry.action.disabled = on;
    entry.action.textContent = on ? 'Allowed' : 'Allow';
  }

  permissionsNote.textContent =
    state.permissions.screen === 'unknown' ? 'macOS will ask about the screen the first time I try to look.' : '';
}

// ---------------------------------------------------------------------------------------------
// Where she thinks
// ---------------------------------------------------------------------------------------------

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
      keyInput.focus();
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

  vendorCopyEl.replaceChildren(`Needs ${/^[AEIOU]/i.test(copy.label) ? 'an' : 'a'} ${copy.label} key`);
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
  // Preselect only a vendor that is already configured, and only once: the poll must not undo
  // a choice the person is in the middle of making.
  if (!vendorsSeeded) {
    vendorsSeeded = true;
    if (current === 'cloud') vendor = state.provider.provider;
  }
  renderVendor();

  const live = state.provider.ollamaReachable;
  const model = state.ollamaModels[0];
  $('ollama-tag').textContent = !live ? 'Ollama isn’t running' : model === undefined ? 'Ollama is running, no model yet' : 'Ollama is running';
  $('ollama-light').className = live && model !== undefined ? 'lamp on' : live ? 'lamp wait' : 'lamp';
  let detail = !live
    ? 'Nothing answering yet.'
    : model === undefined
      ? 'Pull a model and I’ll notice.'
      : `${state.ollamaModels.slice(0, 3).join(', ')} · nothing leaves this computer`;
  const old = live ? ollamaVersionNote(state.ollamaVersion) : null;
  if (old !== null) detail += ` ${old}`;
  $('ollama-detail').textContent = detail;
  $('ollama-steps').hidden = live && model !== undefined;
}

function renderReady(state: OnboardingState): void {
  const problems = blockers(state);
  const fatal = problems.filter((b) => b.fatal);
  ready.classList.toggle('blocked', fatal.length > 0);
  ready.textContent = fatal.length > 0 ? (fatal[0]?.message ?? '') : (problems[0]?.message ?? '');
}

async function refresh(): Promise<void> {
  const state = await window.naviOnboarding?.status();
  if (!state) return;
  last = state;
  renderProvider(state);
  renderPermissions(state);
  renderReady(state);
}

// The pull instruction names the registry's default, so it cannot drift from what she runs (NAV-153).
$('ollama-pull').textContent = `ollama pull ${ollamaDefault()}`;

/** "Here" is the local core; a provider choice made on this computer moves her brain back here. */
const herePatch = (): Record<string, unknown> => ({ ...(brainChoicePatch('here') ?? {}) });

$('choose-ollama').addEventListener('click', (e) => {
  const from = e.currentTarget as HTMLElement;
  void window.naviOnboarding?.save({ ...herePatch(), provider: 'ollama' }).then(refresh).then(renderBrain);
  glow();
  void advance('sight', from);
});

chooseCloud.addEventListener('click', () => {
  const entry = vendor ? providerById(vendor) : undefined;
  if (!entry) return;
  const key = keyInput.value.trim();
  // An empty box means "keep whatever is stored", the same rule the settings window follows —
  // so choosing this path twice does not erase the key you pasted the first time.
  const patch: Record<string, unknown> = { ...herePatch(), provider: entry.id };
  if (key !== '' && entry.keySetting) patch[entry.keySetting] = key;
  keyInput.value = '';
  void window.naviOnboarding?.save(patch).then(refresh).then(renderBrain);
  glow();
  void advance('sight', chooseCloud);
});
keyInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !chooseCloud.disabled) chooseCloud.click();
});

$('ollama-link').addEventListener('click', () => {
  void window.naviOnboarding?.open('https://ollama.com/download');
});

$('finish').addEventListener('click', () => {
  // Reading the statement here is what makes it read: it is not announced again until it changes.
  void (async () => {
    puff($('finish'));
    glow();
    const facts = await window.naviOnboarding?.brainFacts().catch(() => null);
    if (facts) await window.naviOnboarding?.save({ seenLeaves: seenValue(facts) });
    await pause(500);
    window.naviOnboarding?.finish();
  })();
});

// Where her brain lives, and what leaves this computer (NAV-165).
$('brain-moving').textContent = MOVING_COPY;

async function renderBrain(): Promise<void> {
  const facts = await window.naviOnboarding?.brainFacts().catch(() => null);
  if (!facts) return;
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

$('brain-use').addEventListener('click', () => {
  const patch = brainChoicePatch('elsewhere', $<HTMLInputElement>('brain-address').value, $<HTMLInputElement>('brain-token').value);
  if (!patch) {
    $('brain-use-note').textContent = 'That address doesn’t look right. It starts with ws://.';
    return;
  }
  $('brain-use-note').textContent = '';
  $<HTMLInputElement>('brain-token').value = '';
  void window.naviOnboarding?.save(patch).then(renderBrain);
  glow();
  void advance('sight', $('brain-use'));
});

$('brain-check').addEventListener('click', async () => {
  $('brain-check-note').textContent = 'Checking…';
  try {
    const result = await window.naviOnboarding?.brainCheck();
    $('brain-check-note').textContent = result ? describeBrainCheck(result) : '';
  } catch {
    $('brain-check-note').textContent = 'I’m not reachable from here yet.';
  }
});

buildVendorPicker();
void refresh();
setInterval(() => void refresh(), POLL_MS);
void renderBrain();
/**
 * A new owner gets the gift and nothing else: the envelope, her release, the letter. The letter
 * says what comes next (connect her mind with the summon key), so the window closes on the
 * promise and Settings does the rest. Reopened from Settings, this is the setup guide.
 */
void (async () => {
  const done = await window.naviOnboarding?.onboarded().catch(() => false);
  if (done) return void show('brain');
  await openGift({
    release: (at) => window.naviOnboarding?.release(at),
    promised: (from) => {
      puff(from);
      glow();
    },
    reduceMotion,
    shortcut: keyLabel((await window.naviOnboarding?.status().catch(() => null))?.hotkey ?? 'Shift+Command+N'),
  });
  window.naviOnboarding?.gifted();
  // The window is kept, so the next time it opens (from Settings) it is the setup guide.
  const reopen = (): void => {
    document.body.classList.remove('gifting');
    if (![...beats.values()].some((el) => !el.hidden)) void show('brain');
  };
  window.addEventListener('focus', reopen);
  document.addEventListener('visibilitychange', () => !document.hidden && reopen());
})();
