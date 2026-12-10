import { describe, expect, it } from 'vitest';
import { createShim, OFFLINE_LINE } from '../src/renderer/android-chat.js';

function setup() {
  const posted: unknown[] = [];
  const offline: boolean[] = [];
  const { naviChat, host } = createShim({
    post: (json) => posted.push(JSON.parse(json)),
    setOffline: (o) => offline.push(o),
  });
  return { naviChat, host, posted, offline };
}

describe('android chat shim', () => {
  it('maps each naviChat call to its bridge message', () => {
    const t = setup();
    t.naviChat.ready();
    t.naviChat.send('hi');
    t.naviChat.cancel();
    t.naviChat.approve(true);
    t.naviChat.confirm(3, false);
    t.naviChat.hide();
    expect(t.posted).toEqual([
      { t: 'ready' },
      { t: 'send', text: 'hi' },
      { t: 'cancel' },
      { t: 'approve', liked: true },
      { t: 'confirm', id: 3, said: false },
      { t: 'hide' },
    ]);
  });

  it('has voice, settings and guide methods as silent no-ops', () => {
    const t = setup();
    t.naviChat.openSettings();
    t.naviChat.audio(null);
    t.naviChat.voiceError('x');
    t.naviChat.advanceGuide();
    t.naviChat.onListen(() => {});
    t.naviChat.onTranscript(() => {});
    t.naviChat.onFocus(() => {});
    expect(t.posted).toEqual([]);
  });

  it('delivers wire events to listeners and ignores malformed ones', () => {
    const t = setup();
    const got: unknown[] = [];
    t.naviChat.onEvent((e) => got.push(e));
    t.host.event('{"type":"delta","text":"he"}');
    t.host.event('{"type":"delta","text":"llo"}');
    t.host.event('nope');
    expect(got).toEqual([
      { type: 'delta', text: 'he' },
      { type: 'delta', text: 'llo' },
    ]);
  });

  it('reports the link as core status and takes the page offline unless live', () => {
    const t = setup();
    const states: string[] = [];
    t.naviChat.onCoreStatus(({ state }) => states.push(state));
    t.host.linkState('live');
    t.host.linkState('reconnecting');
    t.host.linkState('connecting');
    t.host.linkState('live');
    expect(states).toEqual(['remote', 'reconnecting', 'reconnecting', 'remote']);
    expect(t.offline).toEqual([false, true, true, false]);
    expect(OFFLINE_LINE).toBe("can't reach home; I'll keep trying");
  });
});

describe('android chat shim: opening, voice and size', () => {
  it('focus reaches the page, blur and voice reach their handlers', async () => {
    const { createShim } = await import('../src/renderer/android-chat.js');
    const seen: string[] = [];
    const { naviChat, host, post } = createShim({
      post: () => {}, setOffline: () => {},
      blur: () => seen.push('blur'),
      listening: (on) => seen.push(`listening ${on}`),
      heard: (text, final) => seen.push(`heard ${text} ${final}`),
    });
    naviChat.onFocus(() => seen.push('focus'));
    host.focus();
    host.blur();
    host.listening(true);
    host.heard('hi there', false);
    host.heard('hi there', true);
    expect(seen).toEqual(['focus', 'blur', 'listening true', 'heard hi there false', 'heard hi there true']);
    expect(typeof post).toBe('function');
  });

  it('measures the glass that is showing, and nothing when none is', async () => {
    const { glassHeight } = await import('../src/renderer/android-chat.js');
    expect(glassHeight([{ bottom: 80, width: 300, height: 52 }, { bottom: 200, width: 0, height: 0 }])).toBe(124);
    expect(glassHeight([])).toBe(0);
  });
});
