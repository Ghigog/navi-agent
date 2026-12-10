import { describe, expect, it } from 'vitest';
import { STATIONARY, withStationary } from '../src/main/stationary.js';

describe('withStationary', () => {
  it('adds the Stationary bit and keeps the rest', () => {
    // CanJoinAllSpaces (1) | FullScreenAuxiliary (256), as Electron leaves her window.
    expect(withStationary(257n)).toBe(257n | STATIONARY);
    expect(withStationary(withStationary(1n))).toBe(17n);
  });
});
