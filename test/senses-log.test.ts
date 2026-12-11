import { describe, expect, it } from 'vitest';
import { createSensesLog, hardness, noticeLines, sightLine, touchLine } from '../src/shared/senses-log.js';

describe('senses log', () => {
  it('keeps entries in order, drops the oldest past its size, and tells a listener', () => {
    const seen: string[] = [];
    let t = 0;
    const log = createSensesLog({ now: () => ++t, max: 2, onEntry: (e) => seen.push(e.text) });
    log.add('user', 'hello');
    log.add('navi', 'Hello!');
    log.add('touch', '[soft] pat');
    expect(log.list().map((e) => e.text)).toEqual(['Hello!', '[soft] pat']);
    expect(seen).toEqual(['hello', 'Hello!', '[soft] pat']);
    expect(log.add('sight', '   ')).toBeNull();
  });

  it('writes a touch with its hardness and velocity', () => {
    expect(touchLine({ kind: 'hit', force: 1.2, durationMs: 200 })).toBe('[hard] hit · 120% velocity · 0.2 s');
    expect(hardness(0.1)).toBe('soft');
    expect(hardness(0.5)).toBe('firm');
  });

  it('names a look and what it saw, and ignores other tools', () => {
    expect(sightLine('look_at_screen', true, 'A Safari window')).toBe('looked at the screen: A Safari window');
    expect(sightLine('act_on_ui', true, 'clicked')).toBeNull();
  });

  it('notices only a change of app or title, and any banner', () => {
    expect(noticeLines(null, { app: 'Safari' })).toEqual(['Safari is in front']);
    expect(noticeLines({ app: 'Safari' }, { app: 'Safari' })).toEqual([]);
    expect(noticeLines({ app: 'Safari' }, { app: 'Safari', notification: ['Mail', 'New message'] })).toEqual(['a notification: Mail · New message']);
  });
});
