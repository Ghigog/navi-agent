/**
 * Her one key (Nico, 11 Dec 2026): the double tap that opens the pill, the tap-and-hold that
 * talks, how the open pill tells talking from typing, which microphone it uses, and the helper's
 * event lines.
 */

import { describe, expect, it, vi } from 'vitest';
import { createTapGesture, GAP_MS, HOLD_MS, TAP_MS } from '../src/shared/tap-gesture.js';
import { createSpeechStart, END_MS, START_MS } from '../src/shared/speech-start.js';
import { builtInMic } from '../src/shared/mic-pick.js';
import { parseEventLine, parseResponseLine } from '../src/shared/ui-protocol.js';
import { coerce, DEFAULTS } from '../src/shared/settings.js';

function gesture() {
  const calls: string[] = [];
  let pending: { fn: () => void; at: number } | null = null;
  const g = createTapGesture(
    {
      onDoubleTap: () => calls.push('double'),
      onHoldStart: () => calls.push('hold'),
      onHoldEnd: (send) => calls.push(send ? 'send' : 'drop'),
    },
    {
      set: (fn, ms) => (pending = { fn, at: ms }),
      clear: () => (pending = null),
    },
  );
  /** Lets time pass for the hold timer. */
  const wait = (ms: number): void => {
    if (pending !== null && ms >= pending.at) {
      const { fn } = pending;
      pending = null;
      fn();
    }
  };
  return { g, calls, wait };
}

describe('the talk key gesture', () => {
  it('opens on two quick taps', () => {
    const { g, calls } = gesture();
    g.down(0);
    g.up(80);
    g.down(200);
    g.up(280);
    expect(calls).toEqual(['double']);
  });

  it('does nothing for one tap, one hold, or taps too far apart', () => {
    const { g, calls, wait } = gesture();
    g.down(0);
    g.up(80);
    g.down(1000);
    wait(HOLD_MS + 100);
    g.up(2000);
    g.down(3000);
    g.up(3050);
    g.down(3050 + GAP_MS + 50);
    g.up(3050 + GAP_MS + 100);
    expect(calls).toEqual([]);
  });

  it('a slow first press is not a tap', () => {
    const { g, calls } = gesture();
    g.down(0);
    g.up(TAP_MS + 10);
    g.down(TAP_MS + 100);
    g.up(TAP_MS + 150);
    expect(calls).toEqual([]);
  });

  it('tap then hold talks until the key comes up', () => {
    const { g, calls, wait } = gesture();
    g.down(0);
    g.up(80);
    g.down(200);
    wait(HOLD_MS);
    expect(calls).toEqual(['hold']);
    g.up(3000);
    expect(calls).toEqual(['hold', 'send']);
  });

  it('another key pressed while held cancels, and drops a hold already listening', () => {
    const a = gesture();
    a.g.down(0);
    a.g.up(80);
    a.g.down(200);
    a.g.chord();
    a.g.up(260);
    expect(a.calls).toEqual([]);

    const b = gesture();
    b.g.down(0);
    b.g.up(80);
    b.g.down(200);
    b.wait(HOLD_MS);
    b.g.chord();
    b.g.up(900);
    expect(b.calls).toEqual(['hold', 'drop']);
  });

  it('a chord on the first tap means it does not count', () => {
    const { g, calls } = gesture();
    g.down(0);
    g.chord();
    g.up(80);
    g.down(200);
    g.up(260);
    expect(calls).toEqual([]);
  });

  it('runs on real timers by default', () => {
    vi.useFakeTimers();
    const hold = vi.fn();
    const g = createTapGesture({ onDoubleTap: () => {}, onHoldStart: hold, onHoldEnd: () => {} });
    g.down(0);
    g.up(50);
    g.down(100);
    vi.advanceTimersByTime(HOLD_MS);
    expect(hold).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});

describe('telling talking from typing', () => {
  const voice = { level: 0.5, pitch: 180 };
  const click = { level: 0.6, pitch: null };
  const quiet = { level: 0.05, pitch: null };

  it('a voice held for a moment is talking, and a long pause after it is the end', () => {
    const s = createSpeechStart();
    let t = 0;
    expect(s.hear(quiet, t)).toBe('waiting');
    for (; t <= START_MS + 40; t += 20) s.hear(voice, t);
    expect(s.hear(voice, t)).toBe('talking');
    t += 20;
    expect(s.hear(quiet, t)).toBe('talking');
    expect(s.hear(quiet, t + END_MS + 20)).toBe('done');
  });

  it('key clicks, however loud, are not talking', () => {
    const s = createSpeechStart();
    let state = 'waiting';
    for (let t = 0; t < 2000; t += 20) state = s.hear(t % 100 === 0 ? click : quiet, t);
    expect(state).toBe('waiting');
  });

  it('a voice barely over a loud room is not talking', () => {
    const s = createSpeechStart();
    let t = 0;
    for (; t < 3000; t += 20) s.hear({ level: 0.4, pitch: null }, t);
    for (; t < 3400; t += 20) s.hear({ level: 0.45, pitch: 150 }, t);
    expect(s.hear({ level: 0.45, pitch: 150 }, t)).toBe('waiting');
  });
});

describe('the microphone she listens with', () => {
  it('picks the Mac’s own over AirPods and the default entry', () => {
    expect(
      builtInMic([
        { deviceId: 'default', kind: 'audioinput', label: 'Default - MacBook Pro Microphone (Built-in)' },
        { deviceId: 'pods', kind: 'audioinput', label: 'AirPods Pro' },
        { deviceId: 'mac', kind: 'audioinput', label: 'MacBook Pro Microphone (Built-in)' },
        { deviceId: 'out', kind: 'audiooutput', label: 'MacBook Pro Speakers (Built-in)' },
      ]),
    ).toBe('mac');
  });

  it('is none when there is no built-in one, or labels are hidden', () => {
    expect(builtInMic([{ deviceId: 'pods', kind: 'audioinput', label: 'AirPods Pro' }])).toBeNull();
    expect(builtInMic([{ deviceId: 'x', kind: 'audioinput', label: '' }])).toBeNull();
  });
});

describe('the helper’s key lines', () => {
  it('reads key events and nothing else as events', () => {
    expect(parseEventLine('{"event":"key","kind":"down"}')).toEqual({ event: 'key', kind: 'down' });
    expect(parseEventLine('{"event":"key","kind":"chord"}')).toEqual({ event: 'key', kind: 'chord' });
    expect(parseEventLine('{"event":"key","kind":"e"}')).toBeNull();
    expect(parseEventLine('{"id":1,"ok":true,"result":null}')).toBeNull();
    expect(parseEventLine('not json')).toBeNull();
    expect(parseResponseLine('{"event":"key","kind":"down"}')).toBeNull();
  });
});

describe('talk key settings', () => {
  it('defaults to right Option and the Mac’s own microphone', () => {
    expect(DEFAULTS.talkKey).toBe('rightOption');
    expect(DEFAULTS.builtInMic).toBe(true);
  });

  it('refuses a key it cannot watch, and forgets the old talk key', () => {
    const s = coerce({ talkKey: 'leftShift', voiceHotkey: 'Shift+Command+V' });
    expect(s.talkKey).toBe('rightOption');
    expect('voiceHotkey' in s).toBe(false);
  });
});
