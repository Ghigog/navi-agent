import { MAC_TOOLS } from '../src/agent/mac-tools.js';
import { HANDS_TOOL } from '../src/agent/claude-hands.js';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evalRegistry } from '../eval/registry.js';
import { CATEGORIES, casesFile, conversationFile } from '../eval/schema.js';
import { MODEL_TOOLS, route } from '../src/agent/merged-tools.js';
import { APP_TOOLS, LIST_OPEN_APPS } from '../src/agent/apps.js';
import { FILE_TOOLS } from '../src/agent/files.js';
import { WEB_TOOLS } from '../src/agent/web.js';
import { GOAL_TOOLS, START_GOAL, STEP_TOOLS } from '../src/agent/goal-tools.js';
import { caseGoals } from '../eval/registry.js';
import { goalLine } from '../src/shared/goals.js';
import { scoreCase, VOICE, type ArgMatchers, type ParameterSchema } from '../src/shared/eval-score.js';

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../eval/${name}`, import.meta.url), 'utf8'));

const file = casesFile.parse(read('cases.json'));
// With the Mac's apps connected: every tool a case can be offered.
// Her tools as on main, and ask_claude as offered with Claude as her hands.
const schemas = new Map([
  ...evalRegistry(undefined, {}, false, async () => ({ content: 'Done.' })).schemas(),
  ...evalRegistry(undefined, {}, true).schemas(),
].map((s) => [s.name, s.parameters as ParameterSchema]));

function has(parameters: ParameterSchema, path: string): boolean {
  let at: ParameterSchema | undefined = parameters;
  for (const key of path.split('.')) at = at?.properties?.[key];
  return at !== undefined;
}

describe('eval/cases.json', () => {
  it('has about forty cases, covering every category', () => {
    expect(file.cases.length).toBeGreaterThanOrEqual(35);
    expect(new Set(file.cases.map((c) => c.category))).toEqual(new Set(CATEGORIES));
    expect(file.cases.some((c) => c.id.startsWith('remind-') && JSON.stringify(c.expect).includes('"every"'))).toBe(true);
  });

  it('tags the greeting, feeling and insult cases, and no others, for voice', () => {
    for (const c of file.cases) {
      expect(c.tags?.includes(VOICE) === true, c.id).toBe(['greeting', 'feeling', 'insult'].includes(c.category));
    }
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

  it('gives each name in the table its own call, which core can route', () => {
    for (const [key, alias] of Object.entries(file.tools)) {
      // The arguments the table says tell this name apart, as a model would send them.
      // An argument the table says is absent is left out, as a model would leave it.
      const args = Object.fromEntries(Object.entries(alias.args ?? {}).flatMap(([k, m]) =>
        'absent' in m ? [] : [[k, 'equals' in m ? m.equals : 'oneOf' in m ? m.oneOf[0] : 'list']]));
      // The goal, app, file and web tools route to no old tool (NAV-166); the rest must route.
      if (![...GOAL_TOOLS, ...APP_TOOLS, LIST_OPEN_APPS, ...FILE_TOOLS, ...WEB_TOOLS, ...MAC_TOOLS, HANDS_TOOL].includes(alias.name)) expect(route(alias.name, args), key).not.toHaveProperty('error');
      const satisfied = Object.keys(file.tools).filter((other) => scoreCase(
        { expect: { tool: other } },
        { calls: [{ name: alias.name, args: JSON.stringify(args) }], reply: '', texts: [] },
        [{ name: alias.name, parameters: { type: 'object' } }],
        file.tools,
      ).pass);
      expect(satisfied, key).toEqual([key]);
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
      tools: { note_save: { name: 'notes', args: { action: { equals: 'save' } } } },
      moodWords: ['calm', 'warm', 'clear'],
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
    expect(casesFile.safeParse({ ...one({}), moodWords: ['calm'] }).success).toBe(false);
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
  it('offers the model what core offers it: the ten merged tools, then start_goal, then the app, file and web tools', () => {
    expect(evalRegistry().schemas().map((s) => s.name)).toEqual([...MODEL_TOOLS, START_GOAL, ...APP_TOOLS, LIST_OPEN_APPS, ...FILE_TOOLS, ...WEB_TOOLS]);
  });

  it('offers the step tools for a case with a goal in hand, and renders it as one line', () => {
    for (const c of file.cases.filter((x) => x.goal !== undefined)) {
      const goals = caseGoals(c.goal!);
      expect(evalRegistry(goals).schemas().map((s) => s.name), c.id).toEqual([...MODEL_TOOLS, START_GOAL, ...STEP_TOOLS, ...APP_TOOLS, LIST_OPEN_APPS, ...FILE_TOOLS, ...WEB_TOOLS]);
      const line = goalLine(goals);
      expect(line, c.id).not.toContain('\n');
      expect(line, c.id).toMatch(/^Goal: /);
    }
    // The ticket's three: the email example, a second step not built, and one that needs them twice.
    expect(file.cases.filter((c) => c.category === 'goal').map((c) => c.id)).toEqual(
      ['goal-email-start', 'goal-email-deal', 'goal-not-built', 'goal-needs-you-twice'],
    );
  });

  it('answers every call the table names with a canned result and runs nothing', async () => {
    const registry = evalRegistry();
    // The smallest arguments that fit each schema: the registry checks them before a tool runs (NAV-155).
    const sample = (p: { type?: string; enum?: unknown[] }): unknown =>
      p.enum?.[0] ?? ({ number: 1, integer: 1, boolean: true, array: [], object: {} } as Record<string, unknown>)[p.type ?? ''] ?? 'x';
    const schemas = new Map(registry.schemas().map((s) => [s.name, s.parameters]));
    const calls: Array<[string, Record<string, unknown>]> = [
      ['look', { where: 'cursor' }], ['look', { where: 'screen' }], ['look', { where: 'window' }],
      ['point_to', {}], ['guide_through', {}], ['act_on_ui', {}], ['set_reminder', { text: 'x', when: 'tomorrow' }],
      ['save_note', {}], ['find_notes', {}], ['find_notes', { query: 'router' }],
      ['set_reminder', { stop: 'r1' }], ['save_memory', {}], ['save_memory', { liked: true }],
      ['save_memory', { replaces: 'f3k1' }], ['forget_memory', { id: 'f3k1' }], ['recall', { query: 'migration' }],
    ];
    for (const [name, chosen] of calls) {
      const parameters = schemas.get(name)!;
      const props = parameters.properties as Record<string, { type?: string; enum?: unknown[] }>;
      const args = { ...Object.fromEntries((parameters.required ?? []).map((k) => [k, sample(props[k] ?? {})])), ...chosen };
      const result = await registry.run(name, args);
      expect(result.isError, name).toBeUndefined();
      expect(result.content, name).toMatch(/^DONE\./);
    }
    // A reminder's id is what stopping one takes, spelled the way the merged tool reports it.
    expect((await registry.run('find_notes', {})).content).toContain('[r1]');
    // Every memory write states how full the store is (NAV-171).
    for (const [name, args] of [['save_memory', { text: 'x' }], ['save_memory', { text: 'x', liked: true }], ['forget_memory', { id: 'f3k1' }]] as const) {
      expect((await registry.run(name, args)).content, name).toMatch(/\d+% full\.$/);
    }
  });
});
