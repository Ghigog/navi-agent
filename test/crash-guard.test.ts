import { describe, expect, it } from 'vitest';
import { createCrashGuard, SAME_ERROR_QUIET_MS } from '../src/main/crash-guard.js';

describe('an error nobody caught', () => {
  const setup = () => {
    const lines: string[] = [];
    const recorded: unknown[] = [];
    const clock = { t: 1000 };
    const guard = createCrashGuard({ log: (l) => lines.push(l), record: (e) => recorded.push(e), now: () => clock.t });
    return { lines, recorded, clock, guard };
  };

  it('is written to the log and to Diagnostics, with where it came from', () => {
    const t = setup();
    const err = new TypeError('Error processing argument at index 0, conversion failure from ');
    t.guard(err);
    expect(t.lines).toHaveLength(1);
    expect(t.lines[0]).toContain('uncaughtException');
    expect(t.lines[0]).toContain('conversion failure');
    expect(t.lines[0]).toContain('crash-guard.test');
    expect(t.recorded).toEqual([err]);
  });

  it('thrown on every tick, it is written once and then counted', () => {
    const t = setup();
    const err = new Error('tick');
    for (let i = 0; i < 500; i++) t.guard(err);
    expect(t.lines).toHaveLength(1);
    t.clock.t += SAME_ERROR_QUIET_MS;
    t.guard(err);
    expect(t.lines).toHaveLength(2);
    expect(t.lines[1]).toContain('499 more times');
    t.guard(new Error('another'), 'unhandledRejection');
    expect(t.lines[2]).toContain('unhandledRejection');
  });

  it('never throws itself, whatever it is handed or whatever its log does', () => {
    const guard = createCrashGuard({ log: () => { throw new Error('disk full'); }, record: () => { throw new Error('no'); } });
    expect(() => guard(new Error('x'))).not.toThrow();
    expect(() => guard(undefined)).not.toThrow();
    expect(() => guard({ toString: () => { throw new Error('y'); } })).not.toThrow();
  });
});
