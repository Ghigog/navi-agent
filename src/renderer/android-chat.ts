/**
 * The compact chat's page on Android (EPIC-9). chat.html and chat.ts run unforked in a WebView;
 * this file installs the `window.naviChat` they expect, with the same methods as
 * `main/chat-preload.ts`, and carries each call to Kotlin over one JavascriptInterface.
 * Kotlin pushes back through `window.naviChatHost`: wire events as JSON, and the link state.
 * Settings and the guide bar are no-ops here. Voice is the phone's own: a mic button in the pill
 * asks Kotlin to listen (Android's recogniser), what it hears is written into the same text box,
 * and the final words are sent from there as if typed.
 *
 * The window is sized to what is on the glass (`size`), so the empty air around it never takes a
 * touch meant for the app underneath.
 *
 * When the link is not live the header says so and the input is disabled with its draft kept
 * (ADR 0002 § 8). Nothing here ever answers on the phone.
 */

import type { ChatEvent, WireEvent } from '../shared/protocol.js';

export type LinkState = 'live' | 'connecting' | 'reconnecting';
export type CoreState = 'remote' | 'local' | 'reconnecting';

/** What the page sends to Kotlin, as JSON through `NaviChatBridge.post`. */
export type BridgeMessage =
  | { t: 'ready' }
  | { t: 'send'; text: string }
  | { t: 'cancel' }
  | { t: 'approve'; liked: boolean }
  | { t: 'confirm'; id: number; said: boolean }
  | { t: 'hide' }
  | { t: 'listen'; on: boolean }
  /** The text box was touched: the phone's keyboard should come up. */
  | { t: 'keyboard' }
  /** How tall the glass is, in CSS px from the top of the page, so the window can fit it. */
  | { t: 'size'; height: number };

export const OFFLINE_LINE = "can't reach home; I'll keep trying";

export interface ShimDeps {
  post(json: string): void;
  /** The offline state of the page itself: header line and input. */
  setOffline(offline: boolean): void;
}

export interface NaviChatHost {
  event(wireEventJson: string): void;
  linkState(state: LinkState): void;
  /** The pill opens: she was tapped. */
  focus(): void;
  /** A touch outside the window: the same as a click away on the desktop. */
  blur(): void;
  /** The phone's recogniser: listening or not, words so far, the final words, or nothing caught. */
  listening(on: boolean): void;
  heard(text: string, final: boolean): void;
}

/** What the page does with voice; the shim only routes it. */
export interface VoiceDeps {
  listening(on: boolean): void;
  heard(text: string, final: boolean): void;
}

type Listener<T> = (value: T) => void;

export function createShim(deps: ShimDeps & Partial<VoiceDeps> & { blur?(): void }) {
  const events: Listener<ChatEvent | WireEvent>[] = [];
  const focuses: (() => void)[] = [];
  const statuses: Listener<{ state: CoreState }>[] = [];
  const post = (m: BridgeMessage): void => deps.post(JSON.stringify(m));
  // Accepts anything, does nothing: the shapes match chat-preload.ts's.
  const noop = (..._args: unknown[]): void => {};

  const naviChat = {
    ready: () => post({ t: 'ready' }),
    send: (text: string) => post({ t: 'send', text }),
    cancel: () => post({ t: 'cancel' }),
    approve: (liked: boolean) => post({ t: 'approve', liked }),
    confirm: (id: number, said: boolean) => post({ t: 'confirm', id, said }),
    hide: () => post({ t: 'hide' }),
    // Her "which one?" card is the Mac's: the chain that asks runs there.
    choose: noop,
    onEvent: (fn: Listener<ChatEvent | WireEvent>) => void events.push(fn),
    onCoreStatus: (fn: Listener<{ state: CoreState }>) => void statuses.push(fn),
    onFocus: (fn: () => void) => void focuses.push(fn),
    // Not on a phone: settings live in the app, there is no talk key, no guide bar.
    openSettings: noop,
    onListen: noop,
    onTranscript: noop,
    audio: noop,
    voiceError: noop,
    stray: noop,
    advanceGuide: noop,
  };

  const host: NaviChatHost = {
    event(json) {
      let event: ChatEvent | WireEvent;
      try {
        event = JSON.parse(json) as ChatEvent | WireEvent;
      } catch {
        return;
      }
      events.forEach((fn) => fn(event));
    },
    linkState(state) {
      const status = { state: state === 'live' ? ('remote' as const) : ('reconnecting' as const) };
      statuses.forEach((fn) => fn(status));
      deps.setOffline(state !== 'live');
    },
    focus() {
      focuses.forEach((fn) => fn());
    },
    blur() {
      deps.blur?.();
    },
    listening(on) {
      deps.listening?.(on);
    },
    heard(text, final) {
      deps.heard?.(text, final);
    },
  };

  return { naviChat, host, post };
}

/** The bottom of the lowest visible glass, plus room for its haze; 0 when nothing is showing. */
export function glassHeight(rects: readonly { bottom: number; width: number; height: number }[], haze = 44): number {
  const shown = rects.filter((r) => r.width > 0 && r.height > 0);
  return shown.length === 0 ? 0 : Math.ceil(Math.max(...shown.map((r) => r.bottom)) + haze);
}

declare global {
  interface Window {
    NaviChatBridge?: { post(json: string): void };
    naviChatHost?: NaviChatHost;
  }
}

if (typeof document !== 'undefined') {
  const input = document.getElementById('input') as HTMLTextAreaElement;
  const provider = document.getElementById('provider') as HTMLElement;
  const ask = document.getElementById('ask') as HTMLFormElement;
  const status = document.getElementById('status') as HTMLElement;
  // The pill sits at the top of the screen, where the keyboard never covers it; her words stack under it.
  document.body.classList.add('above', 'phone');

  let listening = false;
  const mic = document.createElement('button');
  mic.type = 'button';
  mic.id = 'mic';
  mic.setAttribute('aria-label', 'Talk to Navi');
  mic.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4"/></svg>';
  ask.append(mic);
  const style = document.createElement('style');
  style.textContent = `
    body.phone #stage { padding-top: 12px; }
    #mic { flex: none; width: 34px; height: 34px; margin-left: 6px; border: 0; border-radius: 17px; background: transparent; color: var(--ink-2); display: grid; place-items: center; }
    #mic svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; }
    #mic.on { background: rgba(255, 80, 80, 0.85); color: white; }
  `;
  document.head.append(style);

  const { naviChat, host, post } = createShim({
    post: (json) => window.NaviChatBridge?.post(json),
    setOffline(offline) {
      // chat.ts has just written its own reconnecting line; ours replaces it. The draft in the
      // textarea is untouched: disabling keeps its value.
      input.disabled = offline;
      mic.disabled = offline;
      if (offline) provider.textContent = OFFLINE_LINE;
    },
    blur: () => window.dispatchEvent(new Event('blur')),
    listening(on) {
      listening = on;
      mic.classList.toggle('on', on);
      status.textContent = on ? 'listening…' : '';
    },
    heard(text, final) {
      // The same box as typing: the words appear in it, and the last ones are sent from it.
      if (!final) {
        input.value = text;
        input.dispatchEvent(new Event('input'));
        return;
      }
      if (text.trim() === '') {
        status.textContent = 'I didn’t catch that. Try again?';
        setTimeout(() => { if (!listening) status.textContent = ''; }, 3000);
        return;
      }
      input.value = text;
      input.dispatchEvent(new Event('input'));
      ask.requestSubmit();
    },
  });
  // Pressing the mic must not take the caret away or close the pill.
  mic.addEventListener('mousedown', (e) => e.preventDefault());
  mic.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    post({ t: 'listen', on: !listening });
  });

  // A WebView does not always raise the keyboard for a box that already has the caret, so a
  // touch on it asks Kotlin to.
  input.addEventListener('pointerup', () => {
    if (!input.disabled) post({ t: 'keyboard' });
  });

  // While the chat is up, tell Kotlin how much of the page is glass whenever that changes.
  let lastHeight = -1;
  let measuring = false;
  const measure = (): void => {
    if (!measuring) return;
    const glass = [...document.querySelectorAll<HTMLElement>('#stage > *')].map((el) => el.getBoundingClientRect());
    const height = glassHeight(glass);
    if (height !== lastHeight) {
      lastHeight = height;
      post({ t: 'size', height });
    }
    requestAnimationFrame(measure);
  };
  naviChat.onFocus(() => {
    if (measuring) return;
    measuring = true;
    lastHeight = -1;
    requestAnimationFrame(measure);
  });
  const hide = naviChat.hide;
  naviChat.hide = () => {
    measuring = false;
    hide();
  };

  (window as unknown as { naviChat: typeof naviChat }).naviChat = naviChat;
  window.naviChatHost = host;
  // chat.ts reads window.naviChat as it loads, so it can only be loaded once the shim is in.
  void import('./chat.js');
}
