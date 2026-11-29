/**
 * Weekly-notice persistence: `lastNoticedAt` for each kind of notice (`shared/notice.ts`).
 */

import { app } from 'electron';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { coerceNoticeLog, type NoticeLog } from '../shared/notice.js';

let cached: NoticeLog | null = null;

function file(): string {
  return join(app.getPath('userData'), 'notice.json');
}

export function load(): NoticeLog {
  if (cached) return cached;
  try {
    cached = coerceNoticeLog(JSON.parse(readFileSync(file(), 'utf8')));
  } catch {
    cached = {};
  }
  return cached;
}

export function save(next: NoticeLog): NoticeLog {
  cached = next;
  mkdirSync(dirname(file()), { recursive: true });
  writeFileSync(file(), JSON.stringify(next, null, 2), 'utf8');
  return next;
}
