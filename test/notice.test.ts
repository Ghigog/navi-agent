import { describe, expect, it } from 'vitest';
import { coerceNoticeLog, dueNotice, noticeText, NOTICE_INTERVAL_MS, recordNotice, type NoticeInput } from '../src/shared/notice.js';

const NOW = new Date(2026, 8, 22, 10, 0).getTime();
const base: NoticeInput = { now: NOW, log: {}, calendar: { state: 'connected' }, cloudConfigured: true, paused: false };

/** Runs the decision at each given time, recording what fires, the way the caller does. */
function fires(input: Omit<NoticeInput, 'now' | 'log'>, times: number[]) {
  let log = {};
  const out: [number, string][] = [];
  for (const now of times) {
    const kind = dueNotice({ ...input, now, log });
    if (kind) {
      out.push([now, kind]);
      log = recordNotice(log, kind, now);
    }
  }
  return out;
}

describe('dueNotice', () => {
  it('is silent once the calendar is connected and a cloud provider is set', () => {
    expect(dueNotice(base)).toBeNull();
  });

  it.each([{ state: 'disconnected' }, { state: 'reconnect-required' }, { state: 'admin-blocked' }] as const)(
    'fires the calendar notice for %j, at most once in 7 days',
    (calendar) => {
      const day = 24 * 60 * 60 * 1000;
      const times = Array.from({ length: 15 }, (_, i) => NOW + i * day);
      expect(fires({ ...base, calendar }, times).map(([t]) => t)).toEqual([NOW, NOW + 7 * day, NOW + 14 * day]);
    },
  );

  it('fires the cloud notice at most once in 7 days', () => {
    const times = [NOW, NOW + NOTICE_INTERVAL_MS - 1, NOW + NOTICE_INTERVAL_MS];
    expect(fires({ ...base, cloudConfigured: false }, times)).toEqual([
      [NOW, 'cloud'],
      [NOW + NOTICE_INTERVAL_MS, 'cloud'],
    ]);
  });

  it('keeps a separate clock for each kind', () => {
    const log = recordNotice({}, 'calendar', NOW);
    const input = { ...base, calendar: { state: 'disconnected' } as const, cloudConfigured: false, log };
    expect(dueNotice(input)).toBe('cloud');
  });

  it('is suppressed by the ambient pause switch', () => {
    expect(dueNotice({ ...base, calendar: { state: 'disconnected' }, cloudConfigured: false, paused: true })).toBeNull();
  });
});

describe('noticeText and coerceNoticeLog', () => {
  it('says what to do for each reason', () => {
    expect(noticeText('calendar', { state: 'reconnect-required' })).toContain('Reconnect');
    expect(noticeText('calendar', { state: 'disconnected' })).toContain('Connect');
    expect(noticeText('cloud', { state: 'connected' })).toContain('cloud provider');
  });

  it('drops junk from a stored log', () => {
    expect(coerceNoticeLog({ calendar: 5, cloud: 'x', other: 1 })).toEqual({ calendar: 5 });
    expect(coerceNoticeLog(null)).toEqual({});
  });
});
