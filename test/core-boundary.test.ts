/**
 * navi-core imports nothing from Electron (ADR 0002). Walks the static import graph from
 * src/core/main.ts and fails on any reachable file that imports 'electron'.
 */

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const FROM = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

function resolveLocal(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec);
  const candidates = [base.replace(/\.js$/, '.ts'), base + '.ts', resolve(base, 'index.ts')];
  return candidates.find((c) => existsSync(c)) ?? null;
}

describe('core boundary', () => {
  it('reaches no file that imports electron', () => {
    const seen = new Set<string>();
    const offenders: string[] = [];
    const walk = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, 'utf8');
      for (const m of source.matchAll(FROM)) {
        const spec = m[1] ?? m[2] ?? m[3] ?? '';
        if (spec === 'electron' || spec.startsWith('electron/')) offenders.push(file);
        else if (spec.startsWith('.')) {
          const next = resolveLocal(file, spec);
          if (next) walk(next);
        }
      }
    };
    walk(resolve('src/core/main.ts'));

    expect(seen.size).toBeGreaterThan(10);
    expect(offenders).toEqual([]);
  });
});
