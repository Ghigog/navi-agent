/**
 * Where the desktop's core link remembers how far it got (`ResumePoint`), so a restart resumes
 * instead of replaying. One small JSON file; a missing or damaged one means "start from nothing".
 */

import { readFileSync, writeFileSync } from 'node:fs';
import type { ResumePoint, ResumeStore } from './core-link.js';

export function createResumeStore(file: string): ResumeStore {
  return {
    load(): ResumePoint | null {
      try {
        const v = JSON.parse(readFileSync(file, 'utf8')) as Partial<ResumePoint>;
        return typeof v.lastSeq === 'number' && typeof v.epoch === 'string' ? { lastSeq: v.lastSeq, epoch: v.epoch } : null;
      } catch {
        return null;
      }
    },
    save(point) {
      try { writeFileSync(file, JSON.stringify(point)); } catch { /* losing the point costs a snapshot, not a message */ }
    },
  };
}
