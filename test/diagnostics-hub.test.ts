import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Diagnostic } from '../src/core/stores/diagnostics-store.js';
import { createDiagnosticsHub, DIAGNOSTIC_MAX_AGE } from '../src/main/diagnostics.js';
import { DEFAULTS } from '../src/shared/settings.js';

const T = 1_800_000_000_000;
const entry = (at: number, kind: Diagnostic['kind'] = 'model_missing'): Diagnostic => ({ at, kind, detail: 'd', cause: 'c', fix: 'f' });

/** A directory that does not exist yet, as on a machine where this app has recorded nothing itself. */
function hub(theirs: Diagnostic[], clock = { t: T }) {
  const dir = join(mkdtempSync(join(tmpdir(), 'navi-diag-')), 'diagnostics');
  const make = () => createDiagnosticsHub({ dir, settings: () => DEFAULTS, fromCore: async () => theirs, now: () => clock.t });
  return { hub: make(), again: make, clock };
}

describe('clearing diagnostics', () => {
  it('Clear all empties the list even when every entry came from core, and it stays empty', async () => {
    const h = hub([entry(T - 2000), entry(T - 1000)]);
    expect(await h.hub.list()).toHaveLength(2);
    h.hub.clear();
    expect(await h.hub.list()).toEqual([]);
    expect(await h.again().list()).toEqual([]);
    expect(await h.hub.hasUnseen()).toBe(false);
  });

  it('clearing one card hides only that one', async () => {
    const h = hub([entry(T - 3000), entry(T - 2000, 'model_unreachable'), entry(T - 1000)]);
    h.hub.clear({ at: T - 2000, kind: 'model_unreachable' });
    expect((await h.hub.list()).map((d) => d.at)).toEqual([T - 1000, T - 3000]);
    h.hub.clear({ at: T - 1000, kind: 'model_missing' });
    expect((await h.again().list()).map((d) => d.at)).toEqual([T - 3000]);
  });

  it('the same failure happening again is a new card', async () => {
    const theirs = [entry(T - 1000)];
    const h = hub(theirs);
    h.hub.clear({ at: T - 1000, kind: 'model_missing' });
    theirs.push(entry(T - 500));
    expect((await h.hub.list()).map((d) => d.at)).toEqual([T - 500]);
  });

  it('does not remember cleared cards past the day they would have been shown', async () => {
    const h = hub([entry(T - 1000)]);
    h.hub.clear({ at: T - 1000, kind: 'model_missing' });
    h.clock.t = T + DIAGNOSTIC_MAX_AGE + 1;
    h.hub.clear({ at: h.clock.t - 5, kind: 'unknown' });
    h.clock.t = T;
    expect((await h.hub.list()).map((d) => d.at)).toEqual([T - 1000]);
  });
});
