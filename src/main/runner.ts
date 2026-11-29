/**
 * Running a process to completion. Electron-free, so core (and the Telegram surface inside it)
 * can run ffmpeg and whisper-cli without importing `electron`. `main/exec.ts` re-exports it.
 */

import { execFile } from 'node:child_process';
import type { Runner, RunResult } from './voice.js';

/**
 * A process, run to completion.
 *
 * Non-zero exit codes come back as a result rather than as a rejection, because for these two
 * binaries a non-zero exit *is* the answer: piper exits 127 when the Python module is missing,
 * and that is a sentence to show the user, not an exception to unwind a turn with.
 *
 * The output cap is not tidiness. `whisper-cli` with `-np` still writes progress lines, and a
 * long recording produces a lot of them; an unbounded buffer is a way for a recording to become
 * a memory problem.
 */
const MAX_OUTPUT = 1 << 20;

export function createRunner(): Runner {
  return {
    run(command, args, opts) {
      return new Promise<RunResult>((resolvePromise) => {
        const child = execFile(
          command,
          [...args],
          { maxBuffer: MAX_OUTPUT, ...(opts?.signal ? { signal: opts.signal } : {}) },
          (err, stdout, stderr) => {
            if (err && typeof (err as { code?: unknown }).code === 'number') {
              resolvePromise({ code: (err as unknown as { code: number }).code, stdout, stderr });
              return;
            }
            if (err) {
              // ENOENT, EACCES, or an abort. `message` carries the path, which is the useful part.
              resolvePromise({ code: -1, stdout, stderr: stderr === '' ? err.message : stderr });
              return;
            }
            resolvePromise({ code: 0, stdout, stderr });
          },
        );
        child.on('error', () => {
          // Handled by the callback above; this stops an unhandled 'error' event killing the
          // process when the binary does not exist.
        });
      });
    },
  };
}
