import { describe, expect, it } from 'vitest';
import { deviceLine } from '../src/shared/devices.js';

describe('deviceLine', () => {
  const now = 10_000_000;
  it('names this computer, a phone and another computer', () => {
    expect(deviceLine({ kind: 'desktop', id: 'a', address: '127.0.0.1', since: now }, now)).toBe('This computer · connected just now');
    expect(deviceLine({ kind: 'android', id: 'b', address: '::ffff:100.70.1.2', since: now - 5 * 60_000 }, now)).toBe('Android phone · 100.70.1.2 · connected 5 min');
    expect(deviceLine({ kind: 'desktop', id: 'c', address: '100.80.1.1', since: now - 125 * 60_000 }, now)).toBe('Another computer · 100.80.1.1 · connected 2 h 5 min');
  });
});
