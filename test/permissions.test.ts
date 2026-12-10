/**
 * Asking for navi-helper's Accessibility grant (NAV-90 follow-up): the helper has to ask macOS
 * itself before it shows up in the list, then Navi reveals the binary and opens the pane.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const shell = vi.hoisted(() => ({ showItemInFolder: vi.fn(), openExternal: vi.fn() }));
const desktopCapturer = vi.hoisted(() => ({ getSources: vi.fn().mockRejectedValue(new Error('denied')) }));
const systemPreferences = vi.hoisted(() => ({ getMediaAccessStatus: vi.fn(() => 'not-determined') }));
vi.mock('electron', () => ({ shell, systemPreferences, desktopCapturer }));
vi.mock('node:fs', () => ({ existsSync: () => true }));
vi.mock('../src/main/helper.js', () => ({ helperBinaryPath: () => '/app/bin/navi-helper' }));

Object.defineProperty(process, 'platform', { value: 'darwin' });
const { request } = await import('../src/main/permissions.js');

describe("request('helperAccessibility')", () => {
  beforeEach(() => vi.clearAllMocks());

  it('asks the helper for trust exactly once', async () => {
    const requestTrust = vi.fn().mockResolvedValue({ trusted: false });
    await request('helperAccessibility', requestTrust);
    expect(requestTrust).toHaveBeenCalledTimes(1);
  });

  it('reveals the binary and opens the Accessibility pane', async () => {
    await request('helperAccessibility', async () => ({ trusted: false }));
    expect(shell.showItemInFolder).toHaveBeenCalledWith('/app/bin/navi-helper');
    expect(shell.openExternal).toHaveBeenCalledWith(expect.stringContaining('Privacy_Accessibility'));
  });

  it('reports unknown, not denied, when the request rejects', async () => {
    const state = await request('helperAccessibility', () => Promise.reject(new Error('helper exited')));
    expect(state).toBe('unknown');
    expect(shell.openExternal).toHaveBeenCalledTimes(1);
  });

  it('still reveals and opens when there is no helper to ask', async () => {
    const state = await request('helperAccessibility');
    expect(state).toBe('unknown');
    expect(shell.showItemInFolder).toHaveBeenCalledTimes(1);
    expect(shell.openExternal).toHaveBeenCalledTimes(1);
  });
});

describe("request('screen')", () => {
  beforeEach(() => vi.clearAllMocks());

  it('tries a capture first, so Navi is in the Screen Recording list, then opens it', async () => {
    await request('screen');
    expect(desktopCapturer.getSources).toHaveBeenCalledOnce();
    expect(shell.openExternal).toHaveBeenCalledWith(expect.stringContaining('Privacy_ScreenCapture'));
    expect(desktopCapturer.getSources.mock.invocationCallOrder[0]).toBeLessThan(shell.openExternal.mock.invocationCallOrder[0]!);
  });

  it('opens the pane even when the capture never settles, as Electron does while refused', async () => {
    vi.useFakeTimers();
    desktopCapturer.getSources.mockReturnValueOnce(new Promise(() => {}));
    const done = request('screen');
    await vi.advanceTimersByTimeAsync(1500);
    await done;
    vi.useRealTimers();
    expect(shell.openExternal).toHaveBeenCalledWith(expect.stringContaining('Privacy_ScreenCapture'));
  });

  it('asks navi-helper for its own Screen Recording too, and survives an older helper', async () => {
    const requestCapture = vi.fn().mockRejectedValue(new Error('unknown_op'));
    await request('screen', undefined, requestCapture);
    expect(requestCapture).toHaveBeenCalledOnce();
    expect(shell.openExternal).toHaveBeenCalledOnce();
  });

  it('does not capture when already allowed', async () => {
    systemPreferences.getMediaAccessStatus.mockReturnValueOnce('granted');
    expect(await request('screen')).toBe('granted');
    expect(desktopCapturer.getSources).not.toHaveBeenCalled();
    expect(shell.openExternal).not.toHaveBeenCalled();
  });
});
