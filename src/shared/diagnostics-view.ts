/**
 * What Settings shows for a stored diagnostic (NAV-157): the app's plain cause and fix, when it
 * happened, and the raw detail behind a disclosure. Pure, so the wording is testable; the window
 * only turns it into elements.
 */

import { coreKind, explainFailure, type FailureKind } from './failures.js';
import { DEFAULTS } from './settings.js';

/** The core kinds' words do not depend on the provider. */
const explainCore = (kind: FailureKind) => explainFailure(kind, DEFAULTS);

/** The shape core stores and serves (`diagnostics:list`). */
export interface DiagnosticEntry {
  at: number;
  kind: FailureKind;
  detail: string;
  cause: string;
  fix: string;
}

export interface DiagnosticView {
  /** The kind in words, e.g. "model unreachable". */
  title: string;
  cause: string;
  fix: string;
  time: string;
  detail: string;
}

export const NO_DIAGNOSTICS = 'Nothing has gone wrong.';

const TITLES: Partial<Record<FailureKind, string>> = {
  core_port_taken: 'her mind could not start',
  core_failed: 'her mind stopped',
};

export function describeDiagnostic(d: DiagnosticEntry, formatTime: (at: number) => string = (at) => new Date(at).toLocaleString()): DiagnosticView {
  // Kept before core failures had a kind of their own: named from their detail now.
  const kind = d.kind === 'unknown' ? coreKind(d.detail) ?? d.kind : d.kind;
  const text = kind === d.kind ? d : explainCore(kind);
  return {
    title: TITLES[kind] ?? kind.replace(/_/g, ' '),
    cause: text.cause,
    fix: text.fix,
    time: formatTime(d.at),
    detail: d.detail === '' ? 'No detail was kept.' : d.detail,
  };
}

/** The list, newest first, whatever order it arrived in. */
export const newestFirst = (list: readonly DiagnosticEntry[]): DiagnosticEntry[] => [...list].sort((a, b) => b.at - a.at);

/** Plain text for "Copy details": everything shown, for pasting into a bug report. */
export function copyDetails(list: readonly DiagnosticEntry[]): string {
  return newestFirst(list)
    .map((d) => [`${new Date(d.at).toISOString()}  ${d.kind}`, `Cause: ${d.cause}`, `Fix: ${d.fix}`, `Detail: ${d.detail}`].join('\n'))
    .join('\n\n');
}
