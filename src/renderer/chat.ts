/**
 * The chat surface.
 *
 * Deliberately thin. It renders what the main process reports and sends what the user types;
 * it holds no conversation state, decides nothing about tools, and never touches the reply
 * text. Streamed deltas are appended exactly as they arrive — NAV-84 is the reason that is
 * worth stating: the Godot build parsed control tags out of the stream it was rendering, so a
 * partial tag reached the screen and any model that merely mentioned one triggered it. Text is
 * only ever text.
 */

import type { ChatEvent, WireEvent } from '../shared/protocol.js';
import { createChatModel, type ChatOp } from '../shared/chat-model.js';
import type { Checklist } from '../shared/goals.js';
import { createRecorder } from './mic.js';

/** Which core she is on (EPIC-4). Pushed by main; the window only renders it. */
type CoreState = 'remote' | 'local' | 'reconnecting';

declare global {
  interface Window {
    naviChat?: {
      ready(): void;
      send(text: string): void;
      cancel(): void;
      approve(liked: boolean): void;
      confirm(id: number, said: boolean): void;
      hide(): void;
      openSettings(): void;
      quit(): void;
      onEvent(fn: (event: ChatEvent | WireEvent) => void): void;
      onCoreStatus(fn: (status: { state: CoreState }) => void): void;
      onFocus(fn: () => void): void;
      onListen(fn: (on: boolean) => void): void;
      onTranscript(fn: (text: string) => void): void;
      audio(wav: Uint8Array | null): void;
      voiceError(message: string): void;
      /** A reply that was a JSON object and was not drawn: recorded as a diagnostic, never shown. */
      stray(text: string): void;
      advanceGuide(): void;
      dropGoal(id: string): void;
    };
  }
}

const transcript = document.getElementById('transcript') as HTMLDivElement;
const empty = document.getElementById('empty') as HTMLDivElement;
const input = document.getElementById('input') as HTMLTextAreaElement;
const status = document.getElementById('status') as HTMLSpanElement;
const mood = document.getElementById('mood') as HTMLDivElement;
const provider = document.getElementById('provider') as HTMLDivElement;
const dot = document.getElementById('dot') as HTMLDivElement;
const goalPanel = document.getElementById('goal') as HTMLDivElement;

const model = createChatModel();
/** The bubble of the message just sent, until core takes it: a refusal takes it back out. */
let sentBubble: HTMLDivElement | null = null;
let headerTimer: ReturnType<typeof setTimeout> | null = null;
let busy = false;
/** Open confirm cards by id, so a `confirmClosed` from another surface can withdraw one. */
const openConfirms = new Map<number, HTMLDivElement>();
/** Once core has reported where she is, that owns the provider line's text. */
let coreState: CoreState | null = null;
/** The bubble currently being streamed into, if any. */
let reply: HTMLDivElement | null = null;
/** True while a walk-through (NAV-106) is showing a step, so a keypress knows what it means. */
let guiding = false;
/** The current step's bubble, updated in place rather than appended anew each time. */
let guideBar: HTMLDivElement | null = null;

function atBottom(): boolean {
  return transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 40;
}

function bubble(kind: 'user' | 'navi' | 'error' | 'note', text: string): HTMLDivElement {
  empty.remove();
  // Follow the stream only when the user is already at the bottom. Scrolling up to re-read
  // something and being yanked back down by the next token is worse than missing a line.
  const follow = atBottom();
  const el = document.createElement('div');
  el.className = `msg ${kind}`;
  el.textContent = text;
  transcript.append(el);
  if (follow) transcript.scrollTop = transcript.scrollHeight;
  return el;
}

/**
 * The approval affordance (NAV-101).
 *
 * One click on the reply it is about, rather than a command she has to interpret. The central
 * loop of the pet relationship had no input at all before this: the user could be nice to her,
 * and could not tell her she was right.
 *
 * It disappears once used. A second press would score the same reply twice, and leaving it there
 * afterwards invites exactly that.
 */
function attachApproval(target: HTMLDivElement): void {
  const row = document.createElement('div');
  row.className = 'approval';

  const press = (liked: boolean) => () => {
    window.naviChat?.approve(liked);
    row.replaceChildren(document.createTextNode(liked ? 'she took that to heart' : 'noted'));
    row.classList.add('used');
  };

  for (const [label, liked, title] of [
    ['👍', true, 'Tell her that was right. It raises her confidence and she remembers how you liked it.'],
    ['👎', false, 'Tell her that was not what you wanted.'],
  ] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.title = title;
    button.addEventListener('click', press(liked));
    row.append(button);
  }

  target.append(row);
}

/**
 * The confirmation card (NAV-91).
 *
 * Says what she wants to do, where, and why she is being asked, and defaults to nothing: an
 * unanswered card is a no, and there is no way to answer one by pressing return without reading
 * it. The user is being asked to let something change their machine, and the card is the only
 * moment they get to say no.
 */
function askToAct(event: Extract<ChatEvent, { type: 'confirm' }>): void {
  const card = bubble('note', '');
  card.classList.add('confirm');
  openConfirms.set(event.id, card);

  const what = document.createElement('div');
  what.className = 'what';
  const mcp = event.server !== undefined;
  what.textContent = mcp
    ? `Navi wants to ${event.tool ?? event.action} on ${event.server}.`
    : event.app === '' ? `Navi wants to ${event.action}.` : `Navi wants to ${event.action} in ${event.app}.`;

  // An MCP card shows the exact arguments, one per line, in full: what is approved is what goes out.
  const why = document.createElement('div');
  why.className = 'why';
  if (mcp) {
    for (const [key, value] of Object.entries(event.args ?? {})) {
      const line = document.createElement('div');
      line.className = 'arg';
      line.textContent = `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`;
      why.append(line);
    }
  } else {
    why.textContent = event.detail === '' ? event.reason : `${event.detail} — ${event.reason}`;
  }

  const row = document.createElement('div');
  row.className = 'approval';

  const answer = (said: boolean) => () => {
    window.naviChat?.confirm(event.id, said);
    openConfirms.delete(event.id);
    card.replaceChildren(document.createTextNode(said ? `Allowed: ${event.action}` : `Refused: ${event.action}`));
  };

  const no = document.createElement('button');
  no.type = 'button';
  no.textContent = 'No';
  no.addEventListener('click', answer(false));

  const yes = document.createElement('button');
  yes.type = 'button';
  yes.textContent = 'Let her';
  yes.addEventListener('click', answer(true));

  // No in front of yes, and neither is focused. This is not a dialog to dismiss.
  row.append(no, yes);
  card.append(what, why, row);
}

/**
 * The step bar for a walk-through (NAV-106).
 *
 * One element, updated in place across steps, rather than a new bubble per step: a transcript
 * that grew a line per step would read as a log of the walk-through rather than a place showing
 * her current one.
 */
function showGuideStep(event: Extract<ChatEvent, { type: 'guide' }>): void {
  guiding = true;
  if (guideBar === null) {
    guideBar = bubble('note', '');
    guideBar.classList.add('guide');

    const label = document.createElement('div');
    label.className = 'what';

    const next = document.createElement('button');
    next.type = 'button';
    next.textContent = 'Next →';
    next.title = 'Move to the next step. Enter or Space does the same.';
    next.addEventListener('click', () => window.naviChat?.advanceGuide());

    guideBar.append(label, next);
  }
  (guideBar.querySelector('.what') as HTMLDivElement).textContent =
    `Step ${event.index + 1}/${event.total}: ${event.text}`;
}

function endGuideStep(): void {
  guiding = false;
  guideBar?.remove();
  guideBar = null;
}

function setBusy(next: boolean): void {
  busy = next;
  input.disabled = next;
  dot.classList.toggle('busy', next);
  if (!next) {
    status.textContent = '';
    input.focus();
  }
}

function send(): void {
  const text = input.value.trim();
  if (text === '' || busy) return;
  input.value = '';
  input.style.height = 'auto';
  sentBubble = bubble('user', text);
  model.sent(text);
  window.naviChat?.send(text);
}

input.addEventListener('input', () => {
  // Grow with the message, up to the max-height the stylesheet sets.
  input.style.height = 'auto';
  input.style.height = `${input.scrollHeight}px`;
});

input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    send();
  }
});

// Escape stops the turn if one is running, and otherwise closes the window. Two jobs for one
// key because it is the key people press to get out of something, and mid-reply "get out of
// this" means the reply, not the window.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (busy) window.naviChat?.cancel();
  else window.naviChat?.hide();
});

document.getElementById('settings')?.addEventListener('click', () => window.naviChat?.openSettings());
document.getElementById('quit')?.addEventListener('click', () => window.naviChat?.quit());

// The conventional shortcut, handled here because a frameless overlay app has no menu bar to
// hang it on.
document.addEventListener('keydown', (e) => {
  if (e.key === ',' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    window.naviChat?.openSettings();
  }
});

// Advancing a walk-through (NAV-106): a keypress or a click, per its ticket. The click is the
// "Next →" button; this is the keypress half, gated on `guiding` so Enter and Space keep their
// ordinary meaning — sending a message, typing a space — the rest of the time.
document.addEventListener('keydown', (e) => {
  if (!guiding || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  window.naviChat?.advanceGuide();
});

const CORE_LINE: Record<CoreState, string> = {
  remote: 'NUC · connected',
  local: 'local core',
  reconnecting: 'reconnecting…',
};

// Reconnecting pulses the dot like thinking does, and nothing else changes: the input stays
// enabled with its draft, and no banner or modal appears.
window.naviChat?.onCoreStatus(({ state }) => {
  coreState = state;
  provider.textContent = CORE_LINE[state];
  dot.classList.toggle('reconnecting', state === 'reconnecting');
});

window.naviChat?.onFocus(() => input.focus());

/** Draws what the model decided. */
function run(ops: ChatOp[]): void {
  for (const op of ops) {
    switch (op.op) {
      case 'busy':
        setBusy(op.on);
        if (!op.on) reply = null;
        break;
      case 'reply':
        reply ??= bubble('navi', '');
        reply.textContent = op.text;
        if (atBottom()) transcript.scrollTop = transcript.scrollHeight;
        break;
      case 'approval':
        // Only on a reply she actually gave: nothing to approve of about silence or a cancelled turn.
        if (reply !== null) attachApproval(reply);
        break;
      case 'stopped':
        bubble('note', 'stopped');
        break;
      case 'header':
        if (headerTimer !== null) clearTimeout(headerTimer);
        headerTimer = null;
        status.textContent = op.text;
        if (op.clearAfterMs !== undefined) {
          headerTimer = setTimeout(() => {
            status.textContent = '';
          }, op.clearAfterMs);
        }
        break;
      case 'restore':
        sentBubble?.remove();
        sentBubble = null;
        input.value = input.value === '' ? op.text : `${op.text}\n${input.value}`;
        input.style.height = 'auto';
        input.style.height = `${input.scrollHeight}px`;
        break;
      case 'receipts':
        drawReceipts(reply, op.items);
        break;
      case 'stray':
        window.naviChat?.stray(op.text);
        break;
    }
  }
}

/** The small marks under her message: what her skills really did, struck through when one failed. */
function drawReceipts(under: HTMLDivElement | null, items: { label: string; struck: boolean }[]): void {
  const row = document.createElement('div');
  row.className = 'receipts';
  for (const item of items) {
    const mark = document.createElement('span');
    mark.className = item.struck ? 'receipt failed' : 'receipt';
    mark.textContent = item.label;
    row.append(mark);
  }
  if (under !== null) under.append(row);
  else {
    empty.remove();
    transcript.append(row);
  }
}

/**
 * The goal in hand as a small checklist (NAV-166): steps ticked, the one she is on marked, a
 * blocked one with its reason in the app's words. Drawn from the `goal` event, which core builds
 * from the goals store alone; nothing here reads what she said.
 */
function drawGoal(list: Checklist | null): void {
  goalPanel.hidden = list === null;
  if (list === null) {
    goalPanel.replaceChildren();
    return;
  }
  const title = document.createElement('div');
  title.className = 'title';
  const name = document.createElement('span');
  name.textContent = list.parked > 0 ? `${list.goal} (${list.parked} more waiting)` : list.goal;
  const drop = document.createElement('button');
  drop.type = 'button';
  drop.textContent = 'Drop';
  drop.title = 'Stop working on this goal.';
  drop.addEventListener('click', () => window.naviChat?.dropGoal(list.id));
  title.append(name, drop);

  const steps = document.createElement('ol');
  for (const step of list.steps) {
    const item = document.createElement('li');
    item.className = step.mark;
    item.textContent = step.text;
    if (step.reason !== undefined) {
      const why = document.createElement('span');
      why.className = 'why';
      why.textContent = ` · ${step.reason}`;
      item.append(why);
    }
    steps.append(item);
  }
  goalPanel.replaceChildren(title, steps);
}

window.naviChat?.onEvent((event) => {
  switch (event.type) {
    case 'provider':
      if (coreState === null) provider.textContent = `${event.remote ? 'cloud' : 'local'} · ${event.model}`;
      provider.classList.toggle('remote', event.remote);
      provider.title = event.remote
        ? 'What you type is sent to a hosted provider.'
        : 'What you type stays on this machine.';
      break;

    case 'emotion':
      // Her three stats, in the order a person cares about them: how she feels, how she carries
      // herself, and what she calls you. A pet whose stats are invisible cannot be looked after.
      mood.textContent = `${event.emotion} · ${event.confidence} · ${event.relationship.replace('_', ' ')}`;
      dot.style.background = `rgb(${event.tint.r}, ${event.tint.g}, ${event.tint.b})`;
      break;

    case 'start':
    case 'delta':
    case 'action':
    case 'done':
    case 'error':
    case 'state':
    case 'presence':
      // Everything about a turn, and about her state, is decided in `chat-model.ts`: no text is
      // ever drawn for a failure, and a stray JSON reply is never drawn at all.
      if (event.type === 'start') {
        sentBubble = null;
        reply = null;
      }
      run(model.handle(event));
      break;

    case 'reminder':
      bubble('note', `⏰ ${event.text}`);
      break;

    case 'confirm':
      askToAct(event);
      break;

    case 'user':
      // Said on another surface: still the owner's message, and it belongs in this transcript.
      bubble('user', event.text);
      break;

    case 'confirmClosed':
      // Answered elsewhere (or timed out). Withdraw the card; nothing more for the user to do.
      openConfirms.get(event.id)?.remove();
      openConfirms.delete(event.id);
      break;

    case 'listening':
      // Shown rather than assumed. A recording nobody can see running is a recording nobody
      // knows how to stop.
      status.textContent = event.on ? 'listening…' : '';
      dot.classList.toggle('listening', event.on);
      break;

    case 'guide':
      showGuideStep(event);
      break;

    case 'guideEnd':
      endGuideStep();
      break;

    case 'goal':
      drawGoal(event.checklist);
      break;
  }
});

/**
 * The talk key (NAV-104).
 *
 * The main process decides when to listen — it owns the global shortcut — and this window does
 * the listening, because the microphone is only reachable from a renderer. A failure here shows
 * up in the transcript and stops there: not being able to hear must never cost a turn she could
 * still have had by keyboard.
 */
const recorder = createRecorder((message) => window.naviChat?.voiceError(message));

// A spoken message is the user's message. It appears in the transcript the same way a typed
// one does; the difference is only how it got here.
window.naviChat?.onTranscript((text) => bubble('user', text));

window.naviChat?.onListen((on) => {
  if (on) {
    void recorder.start();
    return;
  }
  void recorder.stop().then((wav) => window.naviChat?.audio(wav));
});

window.naviChat?.ready();
