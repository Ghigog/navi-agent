/**
 * Her Settings on the phone (shared/settings-relay.ts): the phone's `settings:relay` query is
 * carried to the desktop as a `settings` call, and the desktop's answer comes back as the reply.
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEmotionStore } from '../src/core/stores/index.js';
import { createRuntime } from '../src/core/runtime.js';
import type { Surface } from '../src/core/server.js';
import { DEFAULTS } from '../src/shared/settings.js';
import type { CoreFrame, SurfaceFrame, SurfaceKind } from '../src/shared/protocol.js';
import { relayRequest, RELAYED_CHANNELS } from '../src/shared/settings-relay.js';
import { createSettingsShim, METHOD_CHANNELS, OPEN_LOG_ELSEWHERE } from '../src/renderer/android-settings.js';

function fakeSurface(id: string, kind: SurfaceKind, capabilities: string[] = []) {
  const frames: CoreFrame[] = [];
  let onFrame: (f: SurfaceFrame) => void = () => {};
  let onClose: () => void = () => {};
  const surface = {
    hello: { t: 'hello', v: 2, token: '', surface: { id, kind }, capabilities, lastSeq: 0, epoch: '' },
    address: 'test',
    send: (f: CoreFrame) => void frames.push(f),
    close: () => {},
    onFrame: (h: (f: SurfaceFrame) => void) => { onFrame = h; },
    onClose: (h: () => void) => { onClose = h; },
  } as unknown as Surface;
  return { surface, frames, say: (f: SurfaceFrame) => onFrame(f), close: () => onClose() };
}

function setup(macCaps: string[] = ['settings']) {
  const runtime = createRuntime({
    settings: () => DEFAULTS,
    createProvider: () => { throw new Error('no provider'); },
    registry: { schemas: () => [], run: () => { throw new Error('no tools'); } } as never,
    emotion: createEmotionStore(mkdtempSync(join(tmpdir(), 'navi-relay-'))),
    memory: { snapshot: () => '', episode: () => {}, prefer: () => {} },
  });
  const mac = fakeSurface('mac', 'desktop', macCaps);
  const phone = fakeSurface('phone', 'android');
  runtime.onSurface(mac.surface);
  runtime.onSurface(phone.surface);
  return { mac, phone };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('settings relay', () => {
  it('accepts only the Settings window’s channels', () => {
    expect(relayRequest({ channel: 'settings:save', args: [{ voice: 'x' }] })).toEqual({ channel: 'settings:save', args: [{ voice: 'x' }] });
    expect(relayRequest({ channel: 'clipboard:write', args: ['x'] })).toBeNull();
    expect(relayRequest({ channel: 'settings:get' })).toEqual({ channel: 'settings:get', args: [] });
    expect(relayRequest('settings:get')).toBeNull();
  });

  it('asks the Mac and answers the phone with what the Mac said', async () => {
    const { mac, phone } = setup();
    phone.say({ t: 'query', id: 7, name: 'settings:relay', args: { channel: 'settings:get', args: [] } });
    await tick();
    const call = mac.frames.find((f) => f.t === 'call');
    expect(call).toMatchObject({ t: 'call', tool: 'settings', needs: 'settings', args: { channel: 'settings:get', args: [] } });
    mac.say({ t: 'result', callId: (call as { callId: string }).callId, ok: true, data: { settings: { voice: 'p276' } } });
    await tick();
    expect(phone.frames).toContainEqual({ t: 'reply', id: 7, ok: true, data: { settings: { voice: 'p276' } } });
  });

  it('passes on the Mac’s refusal', async () => {
    const { mac, phone } = setup();
    phone.say({ t: 'query', id: 1, name: 'settings:relay', args: { channel: 'memory:reset', args: [] } });
    await tick();
    const call = mac.frames.find((f) => f.t === 'call') as { callId: string };
    mac.say({ t: 'result', callId: call.callId, ok: false, reason: 'nope' });
    await tick();
    expect(phone.frames).toContainEqual({ t: 'reply', id: 1, ok: false, reason: 'nope' });
  });

  it('says so when no Mac can answer, and refuses a channel it may not carry', async () => {
    const { mac, phone } = setup([]);
    phone.say({ t: 'query', id: 2, name: 'settings:relay', args: { channel: 'settings:get', args: [] } });
    phone.say({ t: 'query', id: 3, name: 'settings:relay', args: { channel: 'clipboard:write', args: ['x'] } });
    await tick();
    expect(mac.frames.some((f) => f.t === 'call')).toBe(false);
    expect(phone.frames).toContainEqual(expect.objectContaining({ t: 'reply', id: 2, ok: false }));
    expect(phone.frames).toContainEqual(expect.objectContaining({ t: 'reply', id: 3, ok: false }));
  });

  it('fails a waiting question when the Mac goes away', async () => {
    const { mac, phone } = setup();
    phone.say({ t: 'query', id: 4, name: 'settings:relay', args: { channel: 'mind:setup', args: ['voice'] } });
    await tick();
    mac.close();
    await tick();
    expect(phone.frames).toContainEqual(expect.objectContaining({ t: 'reply', id: 4, ok: false }));
  });
});

describe('the phone’s settings page', () => {
  it('relays only channels the Mac will answer', () => {
    for (const channel of Object.values(METHOD_CHANNELS)) expect(RELAYED_CHANNELS).toContain(channel);
  });

  it('sends each call to Kotlin and resolves with the Mac’s answer', async () => {
    const posted: string[] = [];
    const { naviSettings, host } = createSettingsShim({ post: (j) => posted.push(j) });
    const saved = naviSettings.save({ voice: 'p276' });
    expect(JSON.parse(posted[0]!)).toEqual({ t: 'invoke', id: 1, channel: 'settings:save', args: [{ voice: 'p276' }] });
    host.reply(1, true, JSON.stringify({ view: 1 }), null);
    await expect(saved).resolves.toEqual({ view: 1 });
  });

  it('rejects and reports a failure; copy and the log stay on the phone', async () => {
    const posted: string[] = [];
    const failures: string[] = [];
    const { naviSettings, host } = createSettingsShim({ post: (j) => posted.push(j), failed: (r) => failures.push(r) });
    const got = naviSettings.get();
    host.reply(1, false, null, 'Mac away');
    await expect(got).rejects.toThrow('Mac away');
    expect(failures).toEqual(['Mac away']);
    await naviSettings.copy('token');
    expect(JSON.parse(posted.at(-1)!)).toEqual({ t: 'copy', text: 'token' });
    await expect(naviSettings.openLog()).resolves.toBe(OPEN_LOG_ELSEWHERE);
  });
});
