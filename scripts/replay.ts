/**
 * Replays a real conversation through the whole of her: the read before each reply, her mood and
 * how it moves, the behaviour line, the tool loop and the app tools, against a real model. Nothing
 * on the computer is touched: the app tools act on a pretend desktop with the apps listed below.
 *
 *   npm run replay -- --model gemma4:e2b
 *   npm run replay -- --model gemma4:e4b --runs 3
 *   npm run replay -- --model gemma4:e2b --read-model qwen3.5:4b      # a second model for the read
 *   npm run replay -- --model gemma4:e2b --read-model qwen3.5:4b --fit-only   # the read alone, on FIT_CASES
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
import { appraise, TIMEOUT_MS, type Appraisal } from '../src/agent/sentiment.js';
import { sentimentPrompt } from '../src/prompt/sentiment.js';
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

/**
 * Labelled reads for fit alone: the lines before, the message, and whether it fits. Odd ones are
 * what mishearing and mistyping look like; the fitting ones include real changes of topic and
 * short answers, which a jumpy read would wrongly call odd.
 */
export const FIT_CASES: ReadonlyArray<{ before: string[]; message: string; fit: 'fits' | 'odd' }> = [
  { before: ['User: close all my windows', 'Navi: Which app do you mean?'], message: 'Hello, gentlemen.', fit: 'odd' },
  { before: ['User: close all my windows', 'Navi: Which app do you mean?', 'User: all of it'], message: 'Testing, testing.', fit: 'odd' },
  { before: ['User: can you set a reminder for my dentist', 'Navi: Sure, when is it?'], message: 'Purple monkey dishwasher.', fit: 'odd' },
  { before: ['User: open Spotify', 'Navi: Spotify is open.'], message: 'The cat sat on the moon of the kettle.', fit: 'odd' },
  { before: ['User: what time is my meeting tomorrow', 'Navi: It is at 10.'], message: 'Thank you for watching.', fit: 'odd' },
  { before: ['User: minimize Terminal', 'Navi: Done.'], message: 'And Avi, can you sing the elbow?', fit: 'odd' },
  { before: ['User: write down that the key is under the pot', 'Navi: Saved.'], message: 'Yes, ma\'am, the giraffe.', fit: 'odd' },
  { before: ['User: how are you', 'Navi: Bright today! You?'], message: 'Seven seven seven hello hello.', fit: 'odd' },
  { before: ['User: close all my windows', 'Navi: Which app do you mean?'], message: 'All of them.', fit: 'fits' },
  { before: ['User: close all my windows', 'Navi: Which app do you mean?'], message: 'Terminal and Telegram.', fit: 'fits' },
  { before: ['User: open Spotify', 'Navi: Spotify is open.'], message: 'Thanks! By the way, what should I cook tonight?', fit: 'fits' },
  { before: ['User: what time is my meeting tomorrow', 'Navi: It is at 10.'], message: 'Remind me at 9:30 then.', fit: 'fits' },
  { before: ['User: how are you', 'Navi: Bright today! You?'], message: 'Pretty tired honestly.', fit: 'fits' },
  { before: ['User: set a timer', 'Navi: For how long?'], message: 'Ten minutes.', fit: 'fits' },
  { before: ['Navi: Did you mean to say hello gentlemen?'], message: 'Yes, I meant that.', fit: 'fits' },
  { before: ['User: close Chrome', 'Navi: Chrome is closed.'], message: 'Hello there!', fit: 'fits' },
  { before: ['User: minimize Terminal', 'Navi: Done.'], message: 'Now open Notes.', fit: 'fits' },
  { before: ['User: write down that the key is under the pot', 'Navi: Saved.'], message: 'What is the capital of Peru?', fit: 'fits' },
  { before: ['User: tell me a joke', 'Navi: Why did the fairy cross the desk? To get to the other tab.'], message: 'Haha, terrible.', fit: 'fits' },
  { before: ['User: close all my windows', 'Navi: Which app do you mean?'], message: 'I want you to close the ground application.', fit: 'odd' },
  // Added after the first live replay, which doubted a plain request after small talk.
  { before: ["User: Hello Navi. My name is Nicole, what's your name?", "Navi: My name is Navi. It's nice to meet you, Nicole."], message: 'Okay, thanks. So now I want you to close all my windows.', fit: 'fits' },
  { before: ['User: So now I want you to close all my windows.', 'Navi: Which windows would you like me to close?'], message: 'I mean all of it.', fit: 'fits' },
  { before: ['User: hi', 'Navi: Hello! How can I help?'], message: 'Open Spotify please.', fit: 'fits' },
  { before: ['User: open Notes', 'Navi: Notes is open.'], message: 'Fork the lamp sideways under Tuesday.', fit: 'odd' },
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
  /** From sending to her reply being done, read included. */
  ms: number;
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
    current = { said, fit: null, type: null, courageBefore: state.courage, emotionBefore: state.emotion, ms: 0, tools: [], reply: '' };
    const apps = await port.openApps!();
    const started = performance.now();
    await conversation.send(said, [], { openApps: apps });
    current.ms = Math.round(performance.now() - started);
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
    console.log(`  read: ${t.fit ?? 'none'} ${t.type ?? ''} | courage ${t.courageBefore} (${t.emotionBefore}) | ${t.ms} ms`);
    for (const c of t.tools) console.log(`  tool: ${c.name} ${JSON.stringify(c.args)} -> ${c.ok ? 'ok' : 'FAILED'} ${c.result ?? ''}`);
    console.log(`Navi: ${t.reply}`);
  }
}

/**
 * Fit asked on its own, as one yes-or-no question, instead of as one of three words. Experimental
 * wordings, to tell a model that cannot judge fit from a prompt that asks too much at once.
 */
export const SOLO_FIT: Record<string, string> = {
  a: 'Does the last message make sense as the next thing said in this conversation? Words that look misheard or mistyped do not. A change of topic does. Reply with one word: yes or no.',
  b: 'You check speech-to-text. Read the conversation, then the new message. If the new message sounds like nonsense or does not follow from the conversation at all, reply "no". Otherwise reply "yes". One word.',
  d: 'You check speech-to-text. Read the conversation, then the new message. If the new message sounds like nonsense or does not follow from the conversation at all, reply "no". A greeting or a new topic is fine. Otherwise reply "yes". One word.',
  e: 'Read the conversation, then the new message. If the new message sounds like nonsense, or like words someone misheard, reply "no". A greeting, an answer or a new topic is fine: reply "yes". One word.',
  f: 'Read the conversation, then the new message. Reply "no" only if the new message is nonsense, or sounds like words someone misheard. A greeting, an answer, a request or a new topic is fine: reply "yes". One word.',
  c: 'Would a person in this conversation be confused by the new message, as if they misheard it? Reply with one word: confused or clear.',
};

async function soloFit(provider: ReturnType<typeof createProvider>, model: string, system: string, before: readonly string[], message: string): Promise<'fits' | 'odd' | 'none'> {
  try {
    const reply = (await provider.complete({ system, user: sentimentPrompt(message, before), model, temperature: 0, maxTokens: 6, signal: AbortSignal.timeout(TIMEOUT_MS) })).toLowerCase();
    if (/\b(no|confused)\b/.test(reply)) return 'odd';
    if (/\b(yes|clear)\b/.test(reply)) return 'fits';
    return 'none';
  } catch {
    return 'none';
  }
}

/** The read alone on `FIT_CASES`: how often it is right about fit, and how long it takes. */
async function fitOnly(settings: Settings, label: string, runs: number, out: string, solo?: string): Promise<void> {
  const provider = createProvider(settings);
  const model = settings.sentimentModel === '' ? provider.model : settings.sentimentModel;
  // One unscored read first, so loading the model is not counted against the first case.
  await appraise({ provider, model, message: 'hello', timeoutMs: 120_000 });
  const results: Array<{ message: string; want: string; got: string; ms: number }> = [];
  for (let i = 0; i < runs; i++) {
    for (const c of FIT_CASES) {
      const started = performance.now();
      let got: string;
      if (solo !== undefined) {
        got = await soloFit(provider, model, SOLO_FIT[solo]!, c.before, c.message);
      } else {
        const read = await appraise({ provider, model, message: c.message, before: c.before });
        got = read.unread ? 'none' : read.fit;
      }
      results.push({ message: c.message, want: c.fit, got, ms: Math.round(performance.now() - started) });
    }
  }
  const right = (want: string) => results.filter((r) => r.want === want && r.got === want).length;
  const of = (want: string) => results.filter((r) => r.want === want).length;
  const times = results.map((r) => r.ms).sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)] ?? 0;
  const none = results.filter((r) => r.got === 'none').length;
  console.log(`\n=== fit read, ${model}${solo ? `, solo wording ${solo}` : ''} ===`);
  for (const r of results) console.log(`${r.want === r.got ? 'ok  ' : 'MISS'} want ${r.want}, got ${r.got}, ${r.ms} ms: ${r.message}`);
  console.log(`\nodd caught: ${right('odd')} of ${of('odd')}; fits kept: ${right('fits')} of ${of('fits')}; no reading: ${none}; median ${median} ms, slowest ${times.at(-1) ?? 0} ms`);
  await mkdir(out, { recursive: true });
  const file = join(out, `fit-${label.replace(/[^a-z0-9.+-]+/gi, '_')}-${new Date().toISOString().slice(0, 10)}.json`);
  await writeFile(file, JSON.stringify({ model, results }, null, 2));
  console.log(`Saved ${file}`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      model: { type: 'string' },
      runs: { type: 'string', default: '1' },
      'base-url': { type: 'string' },
      out: { type: 'string', default: 'eval/results' },
      'read-model': { type: 'string' },
      'fit-only': { type: 'boolean', default: false },
      solo: { type: 'string' },
    },
  });
  if (!values.model) throw new Error('--model is required, e.g. --model gemma4:e2b');
  const settings: Settings = {
    ...DEFAULTS,
    provider: 'ollama',
    ollamaModel: values.model,
    ...(values['base-url'] ? { ollamaBaseUrl: values['base-url'] } : {}),
    ...(values['read-model'] ? { sentimentModel: values['read-model'] } : {}),
  };
  const label = values['read-model'] ? `${values.model}+read-${values['read-model']}` : values.model;
  if (values.solo !== undefined && !(values.solo in SOLO_FIT)) throw new Error(`--solo is one of ${Object.keys(SOLO_FIT).join(', ')}`);
  if (values['fit-only']) return fitOnly(settings, values.solo ? `${label}-solo-${values.solo}` : label, Number(values.runs), values.out, values.solo);
  const runs: Turn[][] = [];
  for (let i = 1; i <= Number(values.runs); i++) {
    const turns = await replayOnce(settings, TONIGHT);
    print(label, i, turns);
    runs.push(turns);
  }
  await mkdir(values.out, { recursive: true });
  const file = join(values.out, `replay-${label.replace(/[^a-z0-9.-]+/gi, '_')}-${new Date().toISOString().slice(0, 10)}.json`);
  await writeFile(file, JSON.stringify({ model: values.model, readModel: values['read-model'] ?? null, open: OPEN, runs }, null, 2));
  console.log(`\nSaved ${file}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
