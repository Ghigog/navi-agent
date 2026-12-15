/**
 * The log on disk: what was said to her, what she said, every tool call with its arguments and
 * result, and every error, with times. Before this it all went to a terminal and was gone.
 *
 * One readable line per entry (a multi-line text is indented under it), appended as it happens,
 * never held in memory. The file rotates by size: past `maxBytes` it becomes `.1`, `.1` becomes
 * `.2`, and so on up to `keep` old files, so the whole log is bounded at `(keep + 1) * maxBytes`.
 *
 * Writing never throws: a log that cannot be written is a log that is missing, not a crash.
 * Plain Node: core uses it, and so does the desktop for its own console.
 */

import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import type { TraceEntry } from '../main/conversation.js';

/** 5 MB a file, four files: at most 20 MB on disk. */
export const LOG_MAX_BYTES = 5 * 1024 * 1024;
export const LOG_KEEP = 3;
/** A tool result or argument longer than this is cut: a whole screen read is not worth 100 KB a turn. */
export const LOG_MAX_ENTRY = 4000;

export interface ActivityLog {
  readonly file: string;
  /** One entry. `kind` is a short tag (user, navi, tool, result, error, core). */
  write(kind: string, text: string): void;
}

export interface ActivityLogOptions {
  file: string;
  maxBytes?: number;
  keep?: number;
  maxEntry?: number;
  now?(): Date;
  /** Applied to every entry before it is written: keys never reach the file. */
  redact?(text: string): string;
}

/** A value as one entry's text: strings as they are, the rest as compact JSON. Cut to `max`. */
export function logText(value: unknown, max = LOG_MAX_ENTRY): string {
  let text: string;
  if (typeof value === 'string') text = value;
  else if (value instanceof Error) text = value.stack ?? `${value.name}: ${value.message}`;
  else {
    try {
      text = JSON.stringify(value) ?? String(value);
    } catch {
      text = String(value);
    }
  }
  return text.length > max ? `${text.slice(0, max)}… (${text.length - max} more chars)` : text;
}

/** `2026-12-07 23:21:47.123 tool    text`, with any further lines of the text indented beneath it. */
export function formatEntry(at: Date, kind: string, text: string): string {
  const pad = (n: number, w = 2): string => String(n).padStart(w, '0');
  const stamp = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}.${pad(at.getMilliseconds(), 3)}`;
  const body = text.replace(/\r\n?/g, '\n').replace(/\n/g, '\n    ');
  return `${stamp} ${kind.padEnd(7)} ${body}\n`;
}

export function createActivityLog(opts: ActivityLogOptions): ActivityLog {
  const maxBytes = opts.maxBytes ?? LOG_MAX_BYTES;
  const keep = opts.keep ?? LOG_KEEP;
  const maxEntry = opts.maxEntry ?? LOG_MAX_ENTRY;
  const now = opts.now ?? (() => new Date());
  const { file } = opts;
  let size: number | null = null;

  const currentSize = (): number => {
    if (size === null) {
      try {
        mkdirSync(dirname(file), { recursive: true });
        size = statSync(file).size;
      } catch {
        size = 0;
      }
    }
    return size;
  };

  const rotate = (): void => {
    rmSync(`${file}.${keep}`, { force: true });
    for (let i = keep - 1; i >= 1; i--) {
      try {
        renameSync(`${file}.${i}`, `${file}.${i + 1}`);
      } catch {
        // Not there yet.
      }
    }
    if (keep > 0) renameSync(file, `${file}.1`);
    else rmSync(file, { force: true });
    size = 0;
  };

  return {
    file,
    write(kind, text) {
      try {
        let body = text.length > maxEntry ? `${text.slice(0, maxEntry)}… (${text.length - maxEntry} more chars)` : text;
        if (opts.redact) body = opts.redact(body);
        const line = formatEntry(now(), kind, body);
        const bytes = Buffer.byteLength(line);
        if (currentSize() > 0 && currentSize() + bytes > maxBytes) rotate();
        appendFileSync(file, line, 'utf8');
        size = currentSize() + bytes;
      } catch {
        // Missing from the log, and nothing worse.
        size = null;
      }
    },
  };
}

/**
 * Copies everything the process prints to the console into `log` as well, so the terminal and the
 * file agree. The console still prints as before.
 */
export function teeConsole(log: ActivityLog, target: Pick<Console, 'log' | 'info' | 'warn' | 'error'> = console): void {
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    const original = target[level].bind(target);
    target[level] = (...args: unknown[]): void => {
      // The terminal she was started from can close under her (EIO). The file still gets the line.
      try {
        original(...args);
      } catch {
        // Nothing to print to; nothing to do.
      }
      log.write(level === 'log' || level === 'info' ? 'info' : level, args.map((a) => logText(a, Infinity)).join(' '));
    };
  }
}

/** One step of a turn as a log entry. */
export function traceLine(entry: TraceEntry): [kind: string, text: string] {
  switch (entry.kind) {
    case 'user': return ['user', entry.text + (entry.images > 0 ? ` [${entry.images} image${entry.images === 1 ? '' : 's'}]` : '')];
    case 'tool': return ['tool', `${entry.name} ${logText(entry.args)}`];
    case 'result': return ['result', `${entry.name} ${entry.ok ? 'ok' : 'FAILED'}: ${entry.content}`];
    case 'reply': return ['navi', entry.cancelled ? `${entry.text} [cancelled]` : entry.text];
    case 'gut': return ['gut', `needs a skill ${entry.feeling.needsSkill.toFixed(2)}, reports an action ${entry.feeling.reportsAction.toFixed(2)}${entry.saidNotDone ? ': said it, and nothing ran' : ''}`];
    case 'failed': return ['error', `${entry.failure}: ${logText(entry.error)}`];
  }
}
