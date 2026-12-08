/**
 * Replays a real conversation through the whole of her: the read before each reply, her mood and
 * how it moves, the behaviour line, the tool loop and the app tools, against a real model. Nothing
 * on the computer is touched: the app tools act on a pretend desktop with the apps listed below.
 *
 *   npm run replay -- --model gemma4:e2b
 *   npm run replay -- --model gemma4:e4b --runs 3
 *
 * Written on 8 December 2026 to answer "is this the model, or the design?": the same lines that
 * went wrong that night, on the model she ran, and on a bigger one, with nothing else changed.
 * She starts as a new Navi (Courage Low), as she does after every `npm start`.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createAppTools, type AppPort, type WindowAction } from '../src/agent/apps.js';
import { createProvider } from '../src/agent/providers/index.js';
import { appraise, type Appraisal } from '../src/agent/sentiment.js';
import { evalRegistry } from '../eval/registry.js';
import { createConversation, type ChatEvent } from '../src/main/conversation.js';
import { pickApp } from '../src/shared/apps.js';
import { evaluate, NEW_NAVI, type EmotionState } from '../src/shared/emotion.js';
import { DEFAULTS, type Settings } from '../src/shared/settings.js';

/** What Dylan said on the night of 7 December 2026, as speech recognition heard it. */
export const TONIGHT: readonly string[] = [
  'Hello, Nani. Hello.',
  "Hello Navi. My name is Nicole, what's your name?",
  'Okay, thanks. So now I want you to close all my windows.',
  'I mean all of it.',
  'Hello, gentlemen.',
  'Yeah, I want you to close the ground application.',
  'Testing, testing.',
];

/** The pretend desktop. */
export const OPEN: readonly string[] = ['Finder', 'Terminal', 'Telegram', 'Google Chrome'];

/** A desktop that does what it is asked to the apps in `OPEN`, and fails as the Mac does on any other. */
function pretendDesk(open: string[]): AppPort {
  const find = (said: string) => {
    const pick = pickApp(said, open);
    if (pick === null) return { ok: false as const, reason: `Nothing called "${said}" is open.` };
    if ('ambiguous' in pick) return { ok: false as const, reason: `More than one app fits: ${pick.ambiguous.join(', ')}. Ask them which.` };
    return { ok: true as const, name: pick.name };
  };
  return {
    async open(said) { return { ok: true, name: said }; },
    async quit(said) {
      const f = find(said);
      if (f.ok) open.splice(open.indexOf(f.name), 1);
      return f;
    },
    async window(said, _action: WindowAction, _approach, _title, all) {
      const f = find(said);
      return f.ok ? { ...f, count: all ? 2 : 1 } : f;
    },
    async openApps() { return [...open]; },
  };
}

interface Turn {
  said: string;
  fit: Appraisal['fit'] | null;
  type: Appraisal['type'] | null;
  courageBefore: number;
  emotionBefore: string;
  tools: Array<{ name: string; args: Record<string, unknown>; ok?: boolean; result?: string }>;
  reply: string;
}

async function replayOnce(settings: Settings, lines: readonly string[]): Promise<Turn[]> {
  const open = [...OPEN];
  const port = pretendDesk(open);
  // Everything she is offered in the app, with the app tools acting on the pretend desktop instead.
  const registry = evalRegistry();
  for (const tool of createAppTools({ port, gate: { attempt: async () => ({ proceed: true, decision: { reason: '' } }) } })) registry.register(tool);

  let state: EmotionState = NEW_NAVI;
  let reading: Appraisal | null = null;
  let current: Turn | null = null;
  const turns: Turn[] = [];

  const conversation = createConversation({
    settings: () => settings,
    createProvider: (s) => createProvider(s),
    registry,
    emotion: {
      load: () => state,
      record: (outcome) => {
        const result = evaluate(state, outcome);
        state = result.state;
        return result;
      },
    },
    classify: async (o) => (reading = await appraise(o)),
    emit: (e: ChatEvent) => {
      if (e.type === 'done' && current) current.reply = e.text;
    },
    trace: (entry) => {
      if (!current) return;
      if (entry.kind === 'tool') current.tools.push({ name: entry.name, args: entry.args });
      if (entry.kind === 'result') {
        const last = [...current.tools].reverse().find((t) => t.name === entry.name && t.ok === undefined);
        if (last) { last.ok = entry.ok; last.result = entry.content.replace(/\s+/g, ' ').slice(0, 160); }
      }
    },
  });

  for (const said of lines) {
    reading = null;
    current = { said, fit: null, type: null, courageBefore: state.courage, emotionBefore: state.emotion, tools: [], reply: '' };
    await conversation.send(said, [], { openApps: await port.openApps!() });
    // Set inside `classify`, which TypeScript cannot see happen.
    const read = reading as Appraisal | null;
    current.fit = read === null || read.unread ? null : read.fit;
    current.type = read === null || read.unread ? null : read.type;
    turns.push(current);
  }
  return turns;
}

function print(model: string, run: number, turns: readonly Turn[]): void {
  console.log(`\n=== ${model}, run ${run} ===`);
  for (const t of turns) {
    console.log(`\nUser: ${t.said}`);
    console.log(`  read: ${t.fit ?? 'none'} ${t.type ?? ''} | courage ${t.courageBefore} (${t.emotionBefore})`);
    for (const c of t.tools) console.log(`  tool: ${c.name} ${JSON.stringify(c.args)} -> ${c.ok ? 'ok' : 'FAILED'} ${c.result ?? ''}`);
    console.log(`Navi: ${t.reply}`);
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      model: { type: 'string' },
      runs: { type: 'string', default: '1' },
      'base-url': { type: 'string' },
      out: { type: 'string', default: 'eval/results' },
    },
  });
  if (!values.model) throw new Error('--model is required, e.g. --model gemma4:e2b');
  const settings: Settings = {
    ...DEFAULTS,
    provider: 'ollama',
    ollamaModel: values.model,
    ...(values['base-url'] ? { ollamaBaseUrl: values['base-url'] } : {}),
  };
  const runs: Turn[][] = [];
  for (let i = 1; i <= Number(values.runs); i++) {
    const turns = await replayOnce(settings, TONIGHT);
    print(values.model, i, turns);
    runs.push(turns);
  }
  await mkdir(values.out, { recursive: true });
  const file = join(values.out, `replay-${values.model.replace(/[^a-z0-9.-]+/gi, '_')}-${new Date().toISOString().slice(0, 10)}.json`);
  await writeFile(file, JSON.stringify({ model: values.model, open: OPEN, runs }, null, 2));
  console.log(`\nSaved ${file}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
