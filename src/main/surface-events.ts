/**
 * What the desktop does with each event core streams (ADR 0002 § 8): the chat window gets the
 * event, the voice reads it, the fairy takes the tint and the busy state, and an emoji shows only
 * when she changes mood. core-link's `onEvent` feeds this; nothing here knows about Electron —
 * the windows arrive as senders, so the fan-out runs under test with spies.
 *
 * Nothing here focuses, shows or raises a window. A reminder goes to the inactive bubble
 * (NAV-112) and is kept in the chat transcript; arriving events never take the user's focus.
 */

import type { EventFrame, WireEvent } from '../shared/protocol.js';
import { emojiFor } from '../shared/emoji.js';
import type { Emotion } from '../shared/emotion.js';

/** The slice of a window this module may use: send a message to its renderer. */
export interface Sender {
  send(channel: string, payload?: unknown): void;
}

/** The speaker, as far as events are concerned. */
export interface VoiceOut {
  push(text: string): void;
  finish(): void;
  stop(): void;
}

export interface SurfaceEventsDeps {
  chat: Sender;
  fairy: Sender;
  /** The Settings window, when open: it hears every MCP status change so its rows update live. */
  settings?: Sender;
  /** The inactive bubble (NAV-112). Must not focus or raise anything. */
  bubble(text: string): void;
  /** Read per event: settings can change while she is running. */
  voice: { enabled(): boolean; out(): VoiceOut | null };
  /** The id this desktop says hello with; its own messages come back as `user` events and are not repeated. */
  surfaceId: string;
}

export interface SurfaceEvents {
  /** core-link's `onEvent`. */
  handle(frame: EventFrame): void;
  /** The chat window has just loaded: show it where she is now, which it may have missed. */
  replayState(): void;
}

export function createSurfaceEvents(deps: SurfaceEventsDeps): SurfaceEvents {
  /** What she was feeling last, so a change can be spotted (emotions.md §9.2). */
  let lastEmotion: Emotion | null = null;
  let lastProvider: WireEvent | null = null;
  let lastEmotionEvent: WireEvent | null = null;

  const speak = (event: WireEvent): void => {
    if (!deps.voice.enabled()) return;
    const out = deps.voice.out();
    if (!out) return;
    // She speaks a sentence at a time as it finishes, rather than waiting for the reply.
    switch (event.type) {
      case 'start': out.stop(); break;
      case 'delta': out.push(event.text); break;
      case 'done': if (event.cancelled) out.stop(); else out.finish(); break;
      case 'error': out.stop(); break;
      // A failure says nothing (NAV-156); `busy` leaves the reply being spoken alone.
      case 'state': if (event.state !== 'busy') out.stop(); break;
      case 'reminder':
        out.push(`You asked me to remind you: ${event.text}. `);
        out.finish();
        break;
    }
  };

  const apply = (event: WireEvent): void => {
    switch (event.type) {
      case 'emotion': {
        deps.fairy.send('tint', event.tint);
        const next = event.emotion as Emotion;
        // The first reading is where she already is, not a reaction. After that, only a change.
        const char = lastEmotion === null ? null : emojiFor(lastEmotion, next);
        lastEmotion = next;
        if (char !== null) deps.fairy.send('emoji', char);
        break;
      }
      case 'start':
        deps.fairy.send('busy', true);
        break;
      case 'done':
      case 'error':
        deps.fairy.send('busy', false);
        break;
      case 'state':
        if (event.state !== 'busy') deps.fairy.send('busy', false);
        break;
      case 'mcp':
        deps.settings?.send('mcp:servers', event.servers);
        break;
      case 'reminder':
        deps.bubble(`⏰ ${event.text}`);
        deps.fairy.send('summoned');
        break;
    }
  };

  return {
    handle({ event }) {
      // Typed or spoken here, it is already in the transcript.
      if (event.type === 'user' && event.from === deps.surfaceId) return;
      if (event.type === 'provider') lastProvider = event;
      if (event.type === 'emotion') lastEmotionEvent = event;
      deps.chat.send('chat:event', event);
      speak(event);
      apply(event);
    },
    replayState() {
      if (lastProvider) deps.chat.send('chat:event', lastProvider);
      if (lastEmotionEvent) deps.chat.send('chat:event', lastEmotionEvent);
    },
  };
}
