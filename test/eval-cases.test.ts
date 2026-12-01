import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evalRegistry } from '../eval/registry.js';
import { CATEGORIES, casesFile, conversationFile } from '../eval/schema.js';
import { DESKTOP_TOOLS } from '../src/core/desktop-tools.js';
import type { ArgMatchers, ParameterSchema } from '../src/shared/eval-score.js';

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../eval/${name}`, import.meta.url), 'utf8'));

const file = casesFile.parse(read('cases.json'));
const schemas = new Map(evalRegistry().schemas().map((s) => [s.name, s.parameters as ParameterSchema]));

function has(parameters: ParameterSchema, path: string): boolean {
  let at: ParameterSchema | undefined = parameters;
  for (const key of path.split('.')) at = at?.properties?.[key];
  return at !== undefined;
}

describe('eval/cases.json', () => {
  it('has about forty cases, covering every category', () => {
    expect(file.cases.length).toBeGreaterThanOrEqual(35);
    expect(new Set(file.cases.map((c) => c.category))).toEqual(new Set(CATEGORIES));
    expect(file.cases.some((c) => c.id.startsWith('remind-') && JSON.stringify(c.expect).includes('repeat.every'))).toBe(true);
  });

  it('ends every history with her turn, so the message is the next one', () => {
    for (const c of file.cases) {
      if (c.history) expect(c.history.at(-1)?.role, c.id).toBe('assistant');
    }
  });

  it('names only registered tools in its table', () => {
    for (const [key, alias] of Object.entries(file.tools)) {
      expect(schemas.has(alias.name), `${key} → ${alias.name}`).toBe(true);
    }
  });

  it('matches only arguments the tool really has', () => {
    const check = (key: string, wanted: ArgMatchers, where: string): void => {
      const alias = file.tools[key]!;
      for (const path of Object.keys(wanted)) {
        const [head, ...rest] = path.split('.');
        const actual = [alias.rename?.[head!] ?? head!, ...rest].join('.');
        expect(has(schemas.get(alias.name)!, actual), `${where}: ${alias.name} has no "${actual}"`).toBe(true);
      }
    };
    for (const [key, alias] of Object.entries(file.tools)) {
      // The table's own matchers use real argument names.
      for (const path of Object.keys(alias.args ?? {})) expect(has(schemas.get(alias.name)!, path), `${key}: ${path}`).toBe(true);
    }
    for (const c of file.cases) {
      if (typeof c.expect !== 'object' || c.expect.args === undefined) continue;
      for (const key of [c.expect.tool].flat()) check(key, c.expect.args, c.id);
    }
  });

  it('is rejected when a case is malformed', () => {
    const one = (over: object) => ({
      tools: { note_save: { name: 'save_note' } },
      cases: [{ id: 'a-b', category: 'note', message: 'x', expect: { tool: 'note_save' }, ...over }],
    });
    expect(casesFile.safeParse(one({})).success).toBe(true);
    for (const bad of [
      { expect: 'maybe' },
      { expect: { tool: 'unknown' } },
      { expect: { tool: 'note_save', args: { text: { like: 'x' } } } },
      { expect: { tool: 'note_save', args: { text: { matches: '(' } } } },
      { expect: 'no_tool', tags: ['must_call'] },
      { category: 'weather' },
      { extra: true },
    ]) {
      expect(casesFile.safeParse(one(bad)).success, JSON.stringify(bad)).toBe(false);
    }
    const twice = one({});
    twice.cases.push(twice.cases[0]!);
    expect(casesFile.safeParse(twice).success).toBe(false);
  });
});

describe('eval/conversation.json', () => {
  it('is twelve turns whose mood changes between them', () => {
    const { turns } = conversationFile.parse(read('conversation.json'));
    expect(turns).toHaveLength(12);
    for (let i = 1; i < turns.length; i++) expect(turns[i]!.mood, `turn ${i + 1}`).not.toEqual(turns[i - 1]!.mood);
  });
});

describe('the eval registry', () => {
  it('offers the note, memory and desktop tools with their real schemas', () => {
    const names = evalRegistry().schemas().map((s) => s.name);
    expect(names.slice(-DESKTOP_TOOLS.length)).toEqual(DESKTOP_TOOLS.map((t) => t.schema.name));
    expect(names).toEqual(expect.arrayContaining(['save_note', 'set_reminder', 'list_notes', 'remember', 'note_preference']));
    for (const { schema } of DESKTOP_TOOLS) {
      expect(evalRegistry().schemas()).toContainEqual(schema);
    }
  });

  it('answers every tool with a canned result and runs nothing', async () => {
    const registry = evalRegistry();
    // The smallest arguments that fit each schema: the registry checks them before a tool runs.
    const sample = (p: { type?: string; enum?: unknown[] }): unknown =>
      p.enum?.[0] ?? ({ number: 1, integer: 1, boolean: true, array: [], object: {} } as Record<string, unknown>)[p.type ?? ''] ?? 'x';
    for (const { name, parameters } of registry.schemas()) {
      const props = parameters.properties as Record<string, { type?: string; enum?: unknown[] }>;
      const args = Object.fromEntries((parameters.required ?? []).map((k) => [k, sample(props[k] ?? {})]));
      const result = await registry.run(name, args);
      expect(result.isError, name).toBeUndefined();
      expect(result.content, name).toMatch(/^DONE\./);
    }
  });
});
