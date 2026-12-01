/**
 * The compact chat's page on Android (EPIC-9). chat.html and chat.ts run unforked in a WebView;
 * this file installs the `window.naviChat` they expect, with the same methods as
 * `main/chat-preload.ts`, and carries each call to Kotlin over one JavascriptInterface.
 * Kotlin pushes back through `window.naviChatHost`: wire events as JSON, and the link state.
 * Voice, settings and the guide bar are no-ops here (voice is out of scope).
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
  | { t: 'hide' };

export const OFFLINE_LINE = "can't reach home; I'll keep trying";

export interface ShimDeps {
  post(json: string): void;
  /** The offline state of the page itself: header line and input. */
  setOffline(offline: boolean): void;
}

export interface NaviChatHost {
  event(wireEventJson: string): void;
  linkState(state: LinkState): void;
}

type Listener<T> = (value: T) => void;

export function createShim(deps: ShimDeps) {
  const events: Listener<ChatEvent | WireEvent>[] = [];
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
    onEvent: (fn: Listener<ChatEvent | WireEvent>) => void events.push(fn),
    onCoreStatus: (fn: Listener<{ state: CoreState }>) => void statuses.push(fn),
    // Not on a phone: settings live in the app, there is no talk key, no guide bar.
    openSettings: noop,
    onFocus: noop,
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
  };

  return { naviChat, host };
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
  const { naviChat, host } = createShim({
    post: (json) => window.NaviChatBridge?.post(json),
    setOffline(offline) {
      // chat.ts has just written its own reconnecting line; ours replaces it. The draft in the
      // textarea is untouched: disabling keeps its value.
      input.disabled = offline;
      if (offline) provider.textContent = OFFLINE_LINE;
    },
  });
  (window as unknown as { naviChat: typeof naviChat }).naviChat = naviChat;
  window.naviChatHost = host;
  // chat.ts reads window.naviChat as it loads, so it can only be loaded once the shim is in.
  void import('./chat.js');
}
