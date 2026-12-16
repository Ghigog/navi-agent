/**
 * Real-screen trial of Claude as her hands (experiment): `NAVI_HANDS_TRIAL=eval/hands-jobs.json
 * npm start` runs each job in the file through the same runner as `ask_claude`, on the real
 * screen with the real helper and gate, and writes what happened to the log folder. Her model is
 * not asked anything: this measures the hands alone. With `NAVI_HANDS_TRIAL_VIA=navi` each job is
 * sent to her as if typed instead, and her reply and every Claude run in her turn are kept: that is
 * the whole path, her choosing and Claude carrying it out.
 *
 * Electron-free: the app passes in what it needs.
 */

import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { HandsOutcome } from '../agent/claude-hands.js';
import type { ToolResult } from '../agent/tools.js';

export interface TrialJob {
  id: string;
  job: string;
  /** A shell command run first, to put something on the screen (a table, a text file). */
  setup?: string;
}

export interface TrialDeps {
  run(job: string): Promise<HandsOutcome>;
  /** Through her: send the job as their message, and wait for her reply. */
  ask?(text: string): Promise<{ reply: string; outcomes: HandsOutcome[] }>;
  /** A fresh turn: look ids and the write budget start again. */
  beginTurn(): void;
  /** The screen as text after the job, to judge it by. */
  look(): Promise<ToolResult>;
  logDir: string;
  log(line: string): void;
}

const sh = (command: string): Promise<void> =>
  new Promise((resolve) => execFile('/bin/sh', ['-c', command], { timeout: 30_000 }, () => resolve()));

export async function runHandsTrial(file: string, deps: TrialDeps): Promise<string> {
  const jobs = JSON.parse(await readFile(file, 'utf8')) as TrialJob[];
  const results: Array<TrialJob & { ms: number; reply?: string; outcomes: HandsOutcome[]; after: string }> = [];
  for (const [i, j] of jobs.entries()) {
    if (j.setup) {
      await sh(j.setup);
      await new Promise((r) => setTimeout(r, 2500));
    }
    deps.beginTurn();
    deps.log(`hands trial ${i + 1}/${jobs.length} ${j.id}: ${j.job}`);
    const started = Date.now();
    const asked = deps.ask ? await deps.ask(j.job) : null;
    const outcomes = asked ? asked.outcomes : [await deps.run(j.job)];
    const ms = Date.now() - started;
    deps.beginTurn();
    const after = await deps.look().then((r) => r.content.slice(0, 4000), (err: unknown) => `look failed: ${String(err)}`);
    results.push({ ...j, ms, ...(asked ? { reply: asked.reply } : {}), outcomes, after });
    const runs = outcomes
      .map((o) => `${o.ok ? 'ok' : 'FAILED'} ${(o.ms / 1000).toFixed(1)} s, first action ${o.firstCallMs ?? '-'} ms, ${o.calls.length} calls, $${o.costUsd.toFixed(3)}: ${o.text.slice(0, 200)}`)
      .join(' | ');
    deps.log(`hands trial ${j.id}: ${(ms / 1000).toFixed(1)} s in all; Claude ran ${outcomes.length}x${runs ? `: ${runs}` : ''}${asked ? `; she said: ${asked.reply.slice(0, 200)}` : ''}`);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = join(deps.logDir, `hands-trial-${stamp}.json`);
  await writeFile(out, `${JSON.stringify(results, null, 2)}\n`);
  deps.log(`hands trial: wrote ${out}`);
  return out;
}
