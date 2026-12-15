import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createActivityLog, formatEntry, logText, teeConsole, traceLine } from '../src/core/activity-log.js';
import { logDir } from '../src/core/paths.js';

const at = new Date(2026, 11, 7, 23, 21, 47, 5);
const fresh = () => join(mkdtempSync(join(tmpdir(), 'navi-log-')), 'logs', 'navi.log');

describe('activity log', () => {
  it('writes one stamped line per entry and indents further lines', () => {
    expect(formatEntry(at, 'user', 'hi\nthere')).toBe('2026-12-07 23:21:47.005 user    hi\n    there\n');
  });

  it('appends to a file it creates, directory and all', () => {
    const file = fresh();
    const log = createActivityLog({ file, now: () => at });
    log.write('user', 'hello');
    log.write('navi', 'hi');
    expect(readFileSync(file, 'utf8')).toBe(`${formatEntry(at, 'user', 'hello')}${formatEntry(at, 'navi', 'hi')}`);
  });

  it('rotates past the size limit and keeps only so many old files', () => {
    const file = fresh();
    const log = createActivityLog({ file, now: () => at, maxBytes: 100, keep: 2 });
    for (let i = 0; i < 20; i++) log.write('tool', `entry ${i} ${'x'.repeat(30)}`);
    const names = readdirSync(join(file, '..')).sort();
    expect(names).toEqual(['navi.log', 'navi.log.1', 'navi.log.2']);
    for (const name of names) expect(readFileSync(join(file, '..', name), 'utf8').length).toBeLessThanOrEqual(100);
    expect(readFileSync(file, 'utf8')).toContain('entry 19');
  });

  it('cuts a long entry and redacts before writing', () => {
    const file = fresh();
    const log = createActivityLog({ file, now: () => at, maxEntry: 10, redact: (t) => t.replace('secret', '***') });
    log.write('result', `secret${'y'.repeat(20)}`);
    expect(readFileSync(file, 'utf8')).toContain('***yyyy… (16 more chars)');
  });

  it('never throws when it cannot write', () => {
    const log = createActivityLog({ file: '/dev/null/cannot/navi.log' });
    expect(() => log.write('core', 'x')).not.toThrow();
  });

  it('copies console output into the log and still prints it', () => {
    const file = fresh();
    const printed = vi.fn();
    const target = { log: printed, info: printed, warn: printed, error: printed };
    teeConsole(createActivityLog({ file, now: () => at }), target);
    target.warn('could not', { a: 1 });
    expect(printed).toHaveBeenCalledWith('could not', { a: 1 });
    expect(readFileSync(file, 'utf8')).toContain('warn    could not {"a":1}');
  });

  it('still logs when the terminal it printed to is gone (EIO)', () => {
    const file = fresh();
    const eio = (..._args: unknown[]): never => { throw Object.assign(new Error('write EIO'), { code: 'EIO' }); };
    const target = { log: eio, info: eio, warn: eio, error: eio };
    teeConsole(createActivityLog({ file, now: () => at }), target);
    expect(() => target.error('after the terminal closed')).not.toThrow();
    expect(readFileSync(file, 'utf8')).toContain('after the terminal closed');
  });

  it('describes each step of a turn', () => {
    expect(traceLine({ kind: 'user', text: 'look', images: 1 })).toEqual(['user', 'look [1 image]']);
    expect(traceLine({ kind: 'tool', name: 'notes', args: { op: 'save' } })).toEqual(['tool', 'notes {"op":"save"}']);
    expect(traceLine({ kind: 'result', name: 'notes', ok: false, content: 'FAILED: no' })).toEqual(['result', 'notes FAILED: FAILED: no']);
    expect(traceLine({ kind: 'reply', text: 'ok', cancelled: true })).toEqual(['navi', 'ok [cancelled]']);
    expect(traceLine({ kind: 'failed', failure: 'unknown', error: 'boom' })[0]).toBe('error');
    expect(traceLine({ kind: 'gut', feeling: { needsSkill: 0.912, reportsAction: 0.2 }, saidNotDone: false })).toEqual(['gut', 'needs a skill 0.91, reports an action 0.20']);
    expect(traceLine({ kind: 'gut', feeling: { needsSkill: 0.9, reportsAction: 0.8 }, saidNotDone: true })[1]).toMatch(/said it, and nothing ran$/);
    expect(logText('z'.repeat(5), 2)).toBe('zz… (3 more chars)');
  });

  it('puts the log in ~/Library/Logs/Navi on a Mac, beside explicit data elsewhere', () => {
    expect(logDir({ env: {}, platform: 'darwin', home: '/h' })).toBe('/h/Library/Logs/Navi');
    expect(logDir({ env: { NAVI_LOG_DIR: '/l' }, platform: 'darwin', home: '/h' })).toBe('/l');
    expect(logDir({ env: { NAVI_DATA_DIR: '/d' }, platform: 'darwin', home: '/h' })).toBe('/d/logs');
    expect(logDir({ env: {}, platform: 'linux', home: '/h' })).toBe('/h/.local/share/navi-core/logs');
  });
});
