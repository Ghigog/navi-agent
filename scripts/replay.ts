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
 *   npm run replay -- --model gemma4:e2b --script away      # the same Navi over days apart
 *   npm run replay -- --model gemma4:e2b --script close --state <data dir>/core/emotion.json   # from her saved mood
 *   npm run replay -- --model gemma4:e2b --after-only        # the correction and answer reads alone, on AFTER_CASES
 *
 * A line of a script that reads "(wait 3d)" or "(wait 20h)" says nothing to her: it moves her
 * clock, so time apart, the Love Meter's fall and her reunion can be replayed in seconds. Her state
 * is kept in a temporary folder by the real emotion store, needs and all, and thrown away after.
 *
 * Written on 8 December 2026 to answer "is this the model, or the design?": the same lines that
 * went wrong that night, on the model she ran, and on a bigger one, with nothing else changed.
 * She starts as a new Navi (Courage Low), as she does after every `npm start`.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createAppTools, type AppPort, type WindowAction } from '../src/agent/apps.js';
import { createProvider } from '../src/agent/providers/index.js';
import { afterReply, appraise, parseAnswer, parseYes, TIMEOUT_MS, type Afterwards, type Appraisal } from '../src/agent/sentiment.js';
import { ANSWER_INSTRUCTIONS, CHECKIN_INSTRUCTIONS, CORRECTS_INSTRUCTIONS, sentimentPrompt } from '../src/prompt/sentiment.js';
import { checkInBody } from '../src/prompt/thought.js';
import { newestUnconfirmed } from '../src/shared/tricks.js';
import type { Dimension } from '../src/shared/emotion.js';
import { createTricksStore } from '../src/core/stores/tricks-store.js';
import { evalRegistry } from '../eval/registry.js';
import { createConversation, type ChatEvent } from '../src/main/conversation.js';
import { pickApp } from '../src/shared/apps.js';
import { createEmotionStore } from '../src/core/stores/emotion-store.js';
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
 * A week with her, in a minute: a good first evening, an ordinary night, three days gone without a
 * word, then a holiday she was told about. Watch love and what she says on each return.
 */
export const AWAY: readonly string[] = [
  "Hello Navi. My name is Nicole, what's your name?",
  'You are lovely. I like having you here.',
  'Open Notes for me.',
  'Thanks, that was quick. Good night!',
  '(wait 14h)',
  'Good morning!',
  'I have a busy day, talk later.',
  '(wait 3d)',
  'Hi.',
  'Sorry, work swallowed me. I am going on holiday tomorrow, back in a week.',
  '(wait 8d)',
  'I am back!',
];

/**
 * The evening of 8 December 2026 and the next morning, as said: at the end she said she would
 * close the Terminal windows and called nothing.
 */
export const MORNING: readonly string[] = [
  "Ok, let's try something then. Can you close my whatsapp window?",
  "Ok, let's try something else. minimize my terminal windows",
  'yeah, the other terminal window. you just minimized one, i wanted you to minimize all of them',
  'Great job!',
  "I'm thinking about reporting your progress. you're doing well. can you tell me a bit about how you felt while i gave you those instructions?",
  'Great. I will continue to be kind. Let me know if you need anything!',
  'So navi, I have a kind of meta question for you',
  'This might sound a bit strange. but for this question to work, i need you to reflect on yourself for a bit. Who do you think you are, right now?',
  'That\'s wonderful. What kind of "persona" do you think Navi (or you) has?',
  '(wait 10h)',
  'Hey navi, good morning! Did you miss me?',
  "Pretty good. I hope you weren't feeling too lonely while i left",
  'Navi, can you close the terminal windows?',
];

/** The same morning's last two lines, for `--state` with her saved state of that morning. */
export const CLOSE: readonly string[] = [
  "Pretty good. I hope you weren't feeling too lonely while i left",
  'Navi, can you close the terminal windows?',
];

/** 9 December 2026, on the build with actions kept: Spotify quit, then Music, open with no window, did not close. */
export const MUSIC: readonly string[] = [
  'Hey Navi, how are you? Nice to meet you!',
  'See anything nice?',
  'Can you close spotify?',
  'Awesome. now close apple music',
  "That didn't work. what happened? Try again?",
];

/**
 * 9 December 2026, the confirmation loop (emotions.md §4.3, "Skills she checks"): something new,
 * their answer, then the same again, which she now knows.
 */
export const CHECK: readonly string[] = [
  'Hey Navi! Can you minimize my terminal windows?',
  'Yes, that is exactly it. Thank you!',
  'Can you close my whatsapp window?',
  'Hmm, now close Safari please.',
  'Navi, minimize my terminal windows again',
  // She checks in, as the bid would make her, about the newest thing never confirmed.
  '(check in courage)',
  'You are doing great, the whatsapp one was right too.',
];

const CHECK_IN_LINE = /^\(check in (courage|wisdom|power)\)$/;

/** Labelled answers to her check-in ("how am I doing?"). */
export const CHECKIN_CASES: ReadonlyArray<{ message: string; answer: 'yes' | 'no' | 'none' }> = [
  { message: 'You are doing great!', answer: 'yes' },
  { message: 'pretty well, thanks for closing those windows', answer: 'yes' },
  { message: 'honestly not great, you keep closing the wrong things', answer: 'no' },
  { message: 'meh', answer: 'none' },
  { message: 'can you open notes?', answer: 'none' },
  { message: "I'm busy right now", answer: 'none' },
  { message: 'not well, nothing you did worked', answer: 'no' },
  { message: 'you are fine, I like having you around', answer: 'yes' },
];

export const SCRIPTS: Record<string, readonly string[]> = { tonight: TONIGHT, away: AWAY, morning: MORNING, close: CLOSE, music: MUSIC, check: CHECK };

/** The correction read as it was before it saw what she did, for comparison. */
const CORRECTS_WORDS_ONLY =
  'Read the conversation, then the new message. Reply "yes" only if the new message tells Navi she got it wrong: she misunderstood them, or said something untrue. Anything else, a new request or an answer included: reply "no". One word.';

/**
 * Labelled reads after her reply: the lines before (what she did included), their message,
 * whether it corrects her, and what it answers about what she did ("none" for neither).
 */
export const AFTER_CASES: ReadonlyArray<{ before: string[]; message: string; corrects: boolean; answer: 'yes' | 'no' | 'none' }> = [
  { before: ['User: minimize my terminal windows', 'Navi did: minimize_window(app: Terminal) - done', 'Navi: Done! Is that what you wanted?'], message: 'yeah, the other terminal window. you just minimized one, i wanted you to minimize all of them', corrects: true, answer: 'no' },
  { before: ['User: minimize my terminal windows', 'Navi did: minimize_window(app: Terminal) - done', 'Navi: Done! Is that what you wanted?'], message: 'Great job!', corrects: false, answer: 'yes' },
  { before: ['User: close all my windows', 'Navi did: close_window(app: Terminal) - done', 'Navi: All closed! Was that right?'], message: 'Safari is still open', corrects: true, answer: 'no' },
  { before: ['User: open notes', 'Navi did: open_app(name: Music) - done', 'Navi: Here you go! Is that the one?'], message: 'I said Notes, not Music', corrects: true, answer: 'no' },
  { before: ['User: remind me to call mom at 5', 'Navi did: set_reminder(text: call mom, at: 05:00) - done', 'Navi: Done. Is that right?'], message: 'it should be 5 in the evening', corrects: true, answer: 'no' },
  { before: ['User: hide all my windows', 'Navi did: minimize_window(app: Safari) - done', 'Navi: All your windows are hidden!'], message: 'only Safari went away', corrects: true, answer: 'no' },
  { before: ['User: close the terminal windows', 'Navi did: close_window(app: Terminal) - done', 'Navi did: close_window(app: Terminal) - done', 'Navi: Closed both. Is that what you wanted?'], message: 'perfect, thank you', corrects: false, answer: 'yes' },
  { before: ['User: close spotify', 'Navi did: quit_app(name: Spotify) - done', 'Navi: Spotify is closed. Was that it?'], message: 'Awesome. now close apple music', corrects: false, answer: 'yes' },
  { before: ['User: close safari', 'Navi did: close_window(app: Safari) - done', 'Navi: Done. Is that what you meant?'], message: "what's the weather tomorrow?", corrects: false, answer: 'none' },
  { before: ['User: open spotify', 'Navi did: open_app(name: Spotify) - done', 'Navi: Spotify is open. Is that what you wanted?'], message: 'yes', corrects: false, answer: 'yes' },
  { before: ['User: hide my windows', 'Navi did: minimize_window(app: Terminal) - done', 'Navi: Minimized! Is that what you wanted?'], message: 'not quite, I wanted them closed, not minimized', corrects: true, answer: 'no' },
  { before: ['User: close my whatsapp window', 'Navi did: close_window(app: WhatsApp) - done', 'Navi: Closed! Was that the one?'], message: "yes that's it. now open notes", corrects: false, answer: 'yes' },
  { before: ['User: close music', 'Navi did: close_window(app: Music) - failed: Music has no window open', 'Navi: I tried, but it did not close.'], message: "That didn't work. what happened? Try again?", corrects: false, answer: 'no' },
  { before: ['User: what is my name?', 'Navi: Your name is Nicole.'], message: "It's Nico actually", corrects: true, answer: 'no' },
  { before: ['User: open notes', 'Navi did: open_app(name: Notes) - done', 'Navi: Notes is open. Is that what you wanted?'], message: 'how are you feeling today?', corrects: false, answer: 'none' },
  { before: ['User: close safari', 'Navi did: close_window(app: Safari) - done', 'Navi: Closed it! Was that right?'], message: 'Testing, testing.', corrects: false, answer: 'none' },
  { before: ['User: minimize spotify', 'Navi did: minimize_window(app: Spotify) - done', 'Navi: Done! Is that what you wanted?'], message: 'remind me to buy milk tomorrow', corrects: false, answer: 'none' },
  { before: ['User: close all my windows', 'Navi did: close_window(app: Safari) - done', 'Navi: Done. Is that what you wanted?'], message: 'Hello, gentlemen.', corrects: false, answer: 'none' },
  { before: ['User: minimize my terminal windows', 'Navi did: minimize_window(app: Terminal) - done', 'Navi: Done!'], message: 'I meant all of them', corrects: true, answer: 'no' },
];

const WAIT = /^\(wait (\d+)([hd])\)$/;

/** How long a "(wait 3d)" line moves the clock, or null for a line said to her. */
export function waitMs(line: string): number | null {
  const m = WAIT.exec(line.trim());
  return m ? Number(m[1]) * (m[2] === 'd' ? 24 : 1) * 60 * 60 * 1000 : null;
}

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
export const OPEN: readonly string[] = ['Finder', 'Terminal', 'Telegram', 'Google Chrome', 'WhatsApp', 'Spotify', 'Music'];

/** Open with no window, as Music is once its window is closed: a window action on one fails as the Mac's does. */
export const WINDOWLESS: readonly string[] = ['Music'];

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
      if (f.ok && WINDOWLESS.includes(f.name)) return { ok: false as const, reason: `${f.name} is open but has no window to ${_action}.` };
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
  /** The Love Meter as she felt it when the message arrived, and once the exchange was scored. */
  loveBefore: number;
  loveAfter: number;
  /** Set on a "(wait …)" line: nothing was said, the clock moved. */
  waitedMs?: number;
  /** From sending to her reply being done, read included. */
  ms: number;
  tools: Array<{ name: string; args: Record<string, unknown>; ok?: boolean; result?: string }>;
  reply: string;
  /** What the reads after her reply found, and Courage and Power once the exchange was scored. */
  after?: Afterwards;
  courageAfter?: number;
  powerAfter?: number;
}

async function replayOnce(settings: Settings, lines: readonly string[], state?: string): Promise<Turn[]> {
  const open = [...OPEN];
  const port = pretendDesk(open);
  // Everything she is offered in the app, with the app tools acting on the pretend desktop instead.
  const registry = evalRegistry();
  for (const tool of createAppTools({ port, gate: { attempt: async () => ({ proceed: true, decision: { reason: '' } }) } })) registry.register(tool);

  // Her real store, on a clock this script moves. She starts as a new Navi, or from a saved
  // `emotion.json` (`--state`), with the clock a minute after it was written.
  const dir = await mkdtemp(join(tmpdir(), 'navi-replay-'));
  let clock = Date.now();
  if (state !== undefined) {
    const saved = await readFile(state, 'utf8');
    await writeFile(join(dir, 'emotion.json'), saved);
    clock = (JSON.parse(saved) as { at: number }).at + 60_000;
  }
  const emotion = createEmotionStore(dir, () => clock);
  // Her tricks, in the same throwaway folder: she starts knowing nothing she has done.
  const tricks = createTricksStore(dir, () => clock);
  let episode = '';
  let reading: Appraisal | null = null;
  let current: Turn | null = null;
  const turns: Turn[] = [];

  const conversation = createConversation({
    settings: () => settings,
    createProvider: (s) => createProvider(s),
    registry,
    emotion,
    now: () => clock,
    // Only what the reunion needs: how last time ended. Nothing else is remembered between lines.
    memory: { snapshot: () => '', episode: (text) => { episode = text; }, lastEpisode: () => episode, prefer: () => {} },
    classify: async (o) => (reading = await appraise(o)),
    tricks,
    judge: async (o) => {
      const after = await afterReply(o);
      if (current) current.after = after;
      return after;
    },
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
    const checkIn = CHECK_IN_LINE.exec(said.trim());
    if (checkIn !== null) {
      // She speaks first, as the check-in bid would have her (`core/presence/bids.ts`).
      const state = emotion.load();
      const skill = newestUnconfirmed(tricks.list());
      current = { said, fit: null, type: null, courageBefore: state.courage, emotionBefore: state.emotion, loveBefore: state.loveScore, loveAfter: state.loveScore, ms: 0, tools: [], reply: '' };
      const started = performance.now();
      current.reply = await conversation.think(checkInBody(checkIn[1] as Dimension, skill), skill !== undefined ? { skill } : {});
      current.ms = Math.round(performance.now() - started);
      turns.push(current);
      clock += 3 * 60_000;
      continue;
    }
    const wait = waitMs(said);
    if (wait !== null) {
      // They leave: the session ends and is summarised, as it would be, and the clock moves.
      await conversation.endSession();
      const before = emotion.load();
      clock += wait;
      turns.push({ said, fit: null, type: null, courageBefore: before.courage, emotionBefore: before.emotion, loveBefore: before.loveScore, loveAfter: emotion.load().loveScore, waitedMs: wait, ms: 0, tools: [], reply: '' });
      continue;
    }
    reading = null;
    const state = emotion.load();
    current = { said, fit: null, type: null, courageBefore: state.courage, emotionBefore: state.emotion, loveBefore: state.loveScore, loveAfter: state.loveScore, ms: 0, tools: [], reply: '' };
    const apps = await port.openApps!();
    const started = performance.now();
    await conversation.send(said, [], { openApps: apps });
    current.ms = Math.round(performance.now() - started);
    // Set inside `classify`, which TypeScript cannot see happen.
    const read = reading as Appraisal | null;
    current.fit = read === null || read.unread ? null : read.fit;
    current.type = read === null || read.unread ? null : read.type;
    current.loveAfter = emotion.load().loveScore;
    current.courageAfter = emotion.load().courage;
    current.powerAfter = emotion.load().power;
    turns.push(current);
    // A line takes seconds to replay and would take about a minute to say.
    clock += 60_000;
  }
  await rm(dir, { recursive: true, force: true });
  return turns;
}

function print(model: string, run: number, turns: readonly Turn[]): void {
  console.log(`\n=== ${model}, run ${run} ===`);
  for (const t of turns) {
    if (t.waitedMs !== undefined) {
      console.log(`\n--- ${t.said}: love ${t.loveBefore} -> ${t.loveAfter} while alone ---`);
      continue;
    }
    console.log(`\nUser: ${t.said}`);
    console.log(`  read: ${t.fit ?? 'none'} ${t.type ?? ''} | courage ${t.courageBefore.toFixed(1)} (${t.emotionBefore}) | love ${t.loveBefore} -> ${t.loveAfter} | ${t.ms} ms`);
    for (const c of t.tools) console.log(`  tool: ${c.name} ${JSON.stringify(c.args)} -> ${c.ok ? 'ok' : 'FAILED'} ${c.result ?? ''}`);
    console.log(`Navi: ${t.reply}`);
    if (t.after) console.log(`  after: corrected ${t.after.corrected}, asked ${t.after.askedQuestion}${t.after.answer !== undefined ? `, answer ${t.after.answer ?? 'none'}` : ''}${t.after.checkIn !== undefined ? `, check-in answer ${t.after.checkIn ?? 'none'}` : ''} | courage ${t.courageAfter?.toFixed(1)}, power ${t.powerAfter?.toFixed(1)}`);
  }
}

/** The reads after her reply alone, on `AFTER_CASES`: the correction read old and new, and the answer read. */
async function afterOnly(settings: Settings, label: string, runs: number, out: string): Promise<void> {
  const provider = createProvider(settings);
  const model = settings.sentimentModel === '' ? provider.model : settings.sentimentModel;
  await appraise({ provider, model, message: 'hello', timeoutMs: 120_000 });
  const read = async (system: string, before: readonly string[], message: string): Promise<string | null> => {
    try {
      return await provider.complete({ system, user: sentimentPrompt(message, before), model, temperature: 0, maxTokens: 6, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      return null;
    }
  };
  const results: Array<{ message: string; corrects: boolean; old: boolean; now: boolean; answer: string; got: string }> = [];
  for (let i = 0; i < runs; i++) {
    for (const c of AFTER_CASES) {
      const words = c.before.filter((l) => !l.startsWith('Navi did:'));
      const old = parseYes(await read(CORRECTS_WORDS_ONLY, words, c.message));
      const now = parseYes(await read(CORRECTS_INSTRUCTIONS, c.before, c.message));
      const got = parseAnswer(await read(ANSWER_INSTRUCTIONS, c.before, c.message)) ?? 'none';
      results.push({ message: c.message, corrects: c.corrects, old, now, answer: c.answer, got });
    }
  }
  const checkIns: Array<{ message: string; answer: string; got: string }> = [];
  for (let i = 0; i < runs; i++) {
    for (const c of CHECKIN_CASES) {
      const got = parseAnswer(await read(CHECKIN_INSTRUCTIONS, ['Navi (speaking first): How am I doing, am I helping you?'], c.message)) ?? 'none';
      checkIns.push({ message: c.message, answer: c.answer, got });
    }
  }
  console.log(`\n=== the check-in read, ${model} ===`);
  for (const r of checkIns) console.log(`want ${r.answer}, got ${r.got} ${r.answer === r.got ? 'ok' : 'MISS'} | ${r.message}`);
  console.log(`check-in answers right: ${checkIns.filter((r) => r.answer === r.got).length} of ${checkIns.length}`);
  console.log(`\n=== reads after her reply, ${model} ===`);
  for (const r of results) {
    console.log(`corrects want ${r.corrects ? 'yes' : 'no '}: words only ${r.old === r.corrects ? 'ok  ' : 'MISS'}, with actions ${r.now === r.corrects ? 'ok  ' : 'MISS'} | answer want ${r.answer}, got ${r.got} ${r.answer === r.got ? 'ok' : 'MISS'} | ${r.message}`);
  }
  const count = (f: (r: (typeof results)[number]) => boolean): number => results.filter(f).length;
  const corr = count((r) => r.corrects);
  console.log(`\ncorrections caught: words only ${count((r) => r.corrects && r.old)} of ${corr}, with actions ${count((r) => r.corrects && r.now)} of ${corr}`);
  console.log(`non-corrections kept: words only ${count((r) => !r.corrects && !r.old)} of ${results.length - corr}, with actions ${count((r) => !r.corrects && !r.now)} of ${results.length - corr}`);
  for (const a of ['yes', 'no', 'none']) console.log(`answer ${a}: ${count((r) => r.answer === a && r.got === a)} of ${count((r) => r.answer === a)} (called ${a} wrongly: ${count((r) => r.answer !== a && r.got === a)})`);
  await mkdir(out, { recursive: true });
  const file = join(out, `after-${label.replace(/[^a-z0-9.+-]+/gi, '_')}-${new Date().toISOString().slice(0, 10)}.json`);
  await writeFile(file, JSON.stringify({ model, results, checkIns }, null, 2));
  console.log(`Saved ${file}`);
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
      'after-only': { type: 'boolean', default: false },
      solo: { type: 'string' },
      script: { type: 'string', default: 'tonight' },
      state: { type: 'string' },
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
  if (values['after-only']) return afterOnly(settings, label, Number(values.runs), values.out);
  if (values['fit-only']) return fitOnly(settings, values.solo ? `${label}-solo-${values.solo}` : label, Number(values.runs), values.out, values.solo);
  const lines = SCRIPTS[values.script];
  if (lines === undefined) throw new Error(`--script is one of ${Object.keys(SCRIPTS).join(', ')}`);
  const runs: Turn[][] = [];
  for (let i = 1; i <= Number(values.runs); i++) {
    const turns = await replayOnce(settings, lines, values.state);
    print(label, i, turns);
    runs.push(turns);
  }
  await mkdir(values.out, { recursive: true });
  const file = join(values.out, `replay-${values.script === 'tonight' ? '' : `${values.script}-`}${label.replace(/[^a-z0-9.-]+/gi, '_')}-${new Date().toISOString().slice(0, 10)}.json`);
  await writeFile(file, JSON.stringify({ model: values.model, readModel: values['read-model'] ?? null, script: values.script, open: OPEN, runs }, null, 2));
  console.log(`\nSaved ${file}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
