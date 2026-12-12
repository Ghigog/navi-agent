/**
 * What the desktop does with each event core streams (ADR 0002 § 8): the chat window gets the
 * event, the voice reads it, the fairy takes the tint and the busy state, and an emoji shows when
 * she changes mood or is spoken to kindly or meanly (with a brief glow or dim; emotions.md §6). core-link's `onEvent` feeds this; nothing here knows about Electron —
 * the windows arrive as senders, so the fan-out runs under test with spies.
 *
 * Nothing here focuses, shows or raises a window. A reminder goes to the inactive bubble
 * (NAV-112) and is kept in the chat transcript; arriving events never take the user's focus.
 */

import type { EventFrame, WireEvent } from '../shared/protocol.js';
import type { TriforceLevels } from '../shared/triforce.js';
import { EMOJI_TRACK_START, trackEmoji } from '../shared/emoji.js';
import { bodyState, INITIAL_BODY, isBodyEvent, reduceBody, type BodyModel } from '../shared/body.js';
import type { Noise } from '../shared/babble.js';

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
  /**
   * Her body, as it matters here (NAV-158): called when she falls asleep or wakes, so following
   * can stop and resume, and when a look tool starts or ends.
   */
  onAsleep?(asleep: boolean): void;
  onLooking?(looking: boolean): void;
  /**
   * Her feelings or the Love Meter changed (each 0..1, `triforceLevels`'s own unit): how close she
   * keeps (NAV-182) and how fast she moves.
   */
  onFeelings?(levels: TriforceLevels): void;
  /** How she holds herself toward their hand for now (emotions.md §14). */
  onStance?(stance: 'away' | 'still' | 'closer' | 'push' | 'hit'): void;
  /** A sound she chose to make (`shared/babble.ts`): played as it comes, whatever her voice. */
  onSound?(noise: Noise): void;
  /**
   * She has started a turn this desktop will show: one of her own (a touch, a bid), or her answer
   * to something said here. Her bubble lives in the chat window, which may be closed by then (the
   * pill went away while she was still busy with an earlier turn), so it must come up to say it
   * in. Never focuses.
   */
  onOwnTurn?(): void;
  /** Injectable clock for the daze. */
  now?(): number;
}

export interface SurfaceEvents {
  /** core-link's `onEvent`. */
  handle(frame: EventFrame): void;
  /** The chat window has just loaded: show it where she is now, which it may have missed. */
  replayState(): void;
}

export function createSurfaceEvents(deps: SurfaceEventsDeps): SurfaceEvents {
  /** What she was feeling last, so a change can be spotted (emotions.md §9.2). */
  let emoji = EMOJI_TRACK_START;
  let lastProvider: WireEvent | null = null;
  let lastEmotionEvent: WireEvent | null = null;
  /** The goal checklist as core last sent it (NAV-166), for a chat window that opens later. */
  let lastGoal: WireEvent | null = null;
  let body: BodyModel = INITIAL_BODY;
  let asleep = false;
  let looking = false;
  /** The turn about to start answers something said on this desktop. */
  let askedHere = false;
  const now = deps.now ?? Date.now;

  /** The fairy draws her own body from the same events; main only needs the two facts below. */
  const track = (event: WireEvent): void => {
    if (!isBodyEvent(event)) return;
    deps.fairy.send('body', event);
    body = reduceBody(body, event, now());
    const state = bodyState(body, now());
    if ((state === 'asleep') !== asleep) {
      asleep = state === 'asleep';
      deps.onAsleep?.(asleep);
    }
    if ((state === 'looking') !== looking) {
      looking = state === 'looking';
      deps.onLooking?.(looking);
    }
  };

  const speak = (event: WireEvent): void => {
    if (!deps.voice.enabled()) return;
    const out = deps.voice.out();
    if (!out) return;
    // She speaks a sentence at a time as it finishes, rather than waiting for the reply.
    switch (event.type) {
      case 'start':
        out.stop();
        // Said the moment the turn starts, not once the first sentence is actually ready to
        // synthesise (NAV-182): that gap was enough for the chat window's fast, reading-paced
        // typewriter to race ahead and show the whole reply before she had made a sound of it.
        deps.chat.send('chat:speaking', true);
        break;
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
    // One emoji a turn at most; `trackEmoji` decides which (emotions.md §9.2).
    const tracked = trackEmoji(emoji, event);
    emoji = tracked.track;
    switch (event.type) {
      case 'near':
        if (tracked.char !== null) deps.fairy.send('emoji', tracked.char);
        break;
      case 'stance':
        deps.onStance?.(event.stance);
        break;
      case 'sound':
        deps.onSound?.({ sound: event.sound, loud: event.loud, long: event.long });
        break;
      case 'emotion': {
        deps.fairy.send('tint', event.tint);
        // A kind message brightens her briefly and a mean one dims her (§9.1).
        if (event.reaction) deps.fairy.send('glow', event.reaction);
        if (tracked.char !== null) deps.fairy.send('emoji', tracked.char);
        if (event.triforce) deps.onFeelings?.(event.triforce);
        break;
      }
      case 'start':
        deps.fairy.send('busy', true);
        // Her answer to what was said here, too: once it came while the pill had gone, and she
        // was heard saying it with nothing on the screen (Nico, 12 Dec 2026).
        if (event.own === true || askedHere) deps.onOwnTurn?.();
        askedHere = false;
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
      if (event.type === 'user') askedHere = event.from === deps.surfaceId;
      // Typed or spoken here, it is already in the transcript.
      if (event.type === 'user' && event.from === deps.surfaceId) return;
      if (event.type === 'provider') lastProvider = event;
      if (event.type === 'emotion') lastEmotionEvent = event;
      if (event.type === 'goal') lastGoal = event;
      deps.chat.send('chat:event', event);
      speak(event);
      apply(event);
      track(event);
    },
    replayState() {
      if (lastProvider) deps.chat.send('chat:event', lastProvider);
      if (lastEmotionEvent) deps.chat.send('chat:event', lastEmotionEvent);
      if (lastGoal) deps.chat.send('chat:event', lastGoal);
    },
  };
}
