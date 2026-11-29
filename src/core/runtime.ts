/**
 * navi-core's runtime (ADR 0002 § 3): one conversation, one turn at a time, every event to every
 * connected surface in an event frame with one in-memory, strictly increasing seq.
 *
 * It does not route on the user's text: a `send` is a turn, whatever it says. The durable log,
 * replay, tool calls to surfaces and presence are later tickets (NAV-123, NAV-126 to 128); their
 * frames are accepted here and ignored.
 *
 * Plain Node: no Electron.
 */

import { randomUUID } from 'node:crypto';
import { createConversation, type ChatEvent, type Conversation, type ConversationDeps } from '../main/conversation.js';
import type { SurfaceFrame, WireEvent } from '../shared/protocol.js';
import type { Resume, Surface } from './server.js';

/** Sends waiting behind the running turn. A fourth is refused. */
export const MAX_QUEUED = 3;
export const BUSY_MESSAGE = "I'm still busy";

export type RuntimeDeps = Omit<ConversationDeps, 'emit' | 'onSend'> & { now?: () => number };

export interface Runtime {
  /** Pass to `createCoreServer` as `onSurface`. */
  onSurface(surface: Surface): Resume;
  /** An event with no turn behind it, such as a reminder coming due. */
  emit(event: ChatEvent): void;
  endSession(): Promise<void>;
}

interface Queued { text: string; from: string }

export function createRuntime(deps: RuntimeDeps): Runtime {
  const now = deps.now ?? Date.now;
  const epoch = randomUUID();
  const surfaces = new Set<Surface>();
  const queue: Queued[] = [];
  let seq = 0;
  let turn = 0;
  let running = false;

  const broadcast = (event: WireEvent): void => {
    const frame = { t: 'event' as const, seq: ++seq, at: now(), turn, event };
    for (const s of surfaces) s.send(frame);
  };

  const emit = (event: ChatEvent): void => {
    // `listening` is the desktop's own mic state, never core's (protocol.ts).
    if (event.type !== 'listening') broadcast(event);
  };

  const conversation: Conversation = createConversation({ ...deps, emit });

  async function drain(): Promise<void> {
    if (running) return;
    running = true;
    for (let next = queue.shift(); next; next = queue.shift()) {
      turn++;
      broadcast({ type: 'user', text: next.text, from: next.from });
      try {
        await conversation.send(next.text);
      } catch (err) {
        emit({ type: 'error', message: err instanceof Error ? err.message : String(err) });
      }
    }
    running = false;
  }

  function send(text: string, from: string): void {
    if (queue.length >= MAX_QUEUED) {
      emit({ type: 'error', message: BUSY_MESSAGE });
      return;
    }
    queue.push({ text, from });
    void drain();
  }

  function handle(surface: Surface, frame: SurfaceFrame): void {
    switch (frame.t) {
      case 'send': return send(frame.text, surface.hello.surface.id);
      case 'cancel': return conversation.cancel();
      case 'feedback': conversation.approve(frame.up); return;
      // answer, result, ack, presence, activity, caps, clear_logs: later tickets.
      default: return;
    }
  }

  return {
    onSurface(surface) {
      surfaces.add(surface);
      surface.onFrame((frame) => handle(surface, frame));
      surface.onClose(() => surfaces.delete(surface));
      // After hello_ok, which the server sends as soon as this returns.
      queueMicrotask(() => conversation.describeState());
      return { epoch, head: seq, resume: 'snapshot' };
    },
    emit,
    endSession: () => conversation.endSession(),
  };
}
