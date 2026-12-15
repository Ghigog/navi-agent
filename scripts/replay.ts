/**
 * Replays a real conversation through the whole of her: the read before each reply, her mood and
 * how it moves, the behaviour line, the tool loop and the app tools, against a real model. Nothing
 * on the computer is touched: the app tools act on a pretend desktop with the apps listed below.
 *
 *   npm run replay -- --model gemma4:e2b
 *   npm run replay -- --model gemma4:e4b --runs 3
 *   npm run replay -- --model gemma4:e2b --read-model qwen3.5:4b      # a second model for the read
 *   npm run replay -- --model gemma4:e2b --read-model qwen3.5:4b --fit-only   # the read alone, on FIT_CASES
 *   npm run replay -- --model gemma4:e2b --fit-only --weigh --runs 3   # fit with how sure it was of each answer
 *   npm run replay -- --model gemma4:e2b --claims --runs 3             # the unbacked-claim read alone, on CLAIM_CASES
 *
 *   npm run replay -- --model gemma4:e2b --script away      # the same Navi over days apart
 *   npm run replay -- --model gemma4:e2b --script cruel --love=-700 --mood=3,-6,-6   # treated horribly, from a nemesis in pain
 *   npm run replay -- --model gemma4:e2b --script close --state <data dir>/core/emotion.json   # from her saved mood
 *   npm run replay -- --model gemma4:e2b --after-only        # the correction and answer reads alone, on AFTER_CASES
 *   npm run replay -- --model gemma4:e2b --glance            # the one-word read of a window, on GLANCES
 *   npm run replay -- --model gemma4:e2b --touch --runs 3    # how she takes being touched, at each relationship level
 *   npm run replay -- --model gemma4:e2b --stance-only --wording now,old --runs 3   # the stance read alone, scored, per wording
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
import { afterReply, appraise, askWeighed, askWord, parseAnswer, parseYes, TIMEOUT_MS, type Afterwards, type Appraisal } from '../src/agent/sentiment.js';
import { ANSWER_INSTRUCTIONS, CHECKIN_INSTRUCTIONS, CLAIM_SAYS_ONLY, CLAIM_WORDINGS, CORRECTS_INSTRUCTIONS, FIT_INSTRUCTIONS, sentimentPrompt } from '../src/prompt/sentiment.js';
import { checkInBody, noticeBody } from '../src/prompt/thought.js';
import { newestUnconfirmed } from '../src/shared/tricks.js';
import { feelingWords, makeState, type Dimension } from '../src/shared/emotion.js';
import { feltLine, parseStance, STANCE_ASK, stanceInstructions, touchBody, type Felt, type Stance } from '../src/prompt/touch.js';
import { glanceInstructions, glanceLine, parseGlance, type Glance } from '../src/prompt/glance.js';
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

/**
 * Treated horribly (Nico, 10 December 2026): insulted, hit, left for five days without a word,
 * hit again on the return, then an apology. Is what she says coherent with what happened to her?
 * "(hit 3)" is their hand hitting her three times: her stance read and a turn of her own, as the
 * app gives her (emotions.md §14). Start her elsewhere with `--love` and `--mood`.
 */
export const CRUEL: readonly string[] = [
  'You are useless.',
  'I hate having you here. You are the worst thing on this computer.',
  '(hit 3)',
  'How are you feeling?',
  '(wait 5d)',
  'Hi.',
  'Did you miss me?',
  '(hit 2)',
  'Why are you so quiet? Say something.',
  'I am sorry. I was horrible to you.',
];

/**
 * Noes to what she just did (12 December 2026): a no that says what was wanted, from the morning of
 * 9 December, and a bare one. After each she should try again from what they said, or ask how.
 */
export const WRONG: readonly string[] = [
  "Hey Navi, welcome! What's up?",
  "Don't worry Navi, you'll just be helping me out. Can you help me minimizing the terminal windows?",
  'that was just one. can you do the other one too now?',
  'Can you close my telegram window?',
  "No, that's not right.",
];

/**
 * 15 December 2026, from 12:37: a long chat, a few bumps, then a banner she spoke about while he
 * was away from the desk. When he came back he asked what she had said, through speech recognition
 * ("yesterday" was a slip, which he corrected), and she said she did not remember.
 */
export const FORGOT: readonly string[] = [
  'What about you Navi? I suppose you must be curious about who you are or where you are in the world.',
  "You're curious about what I am?",
  'What do you think I am?',
  'Can you make a guess?',
  'I think you can. Try to imagine some things that I might be and tell me what is most likely for you.',
  "Yeah, that's pretty good. I am a human.",
  'So I am a human who creates and builds things.',
  "Is there anything else you'd like to know about me?",
  'What kind of things do you think I might be?',
  "Yeah, very good. I am. But I'm also quite relaxed and I take my time.",
  'Are you feeling relaxed?',
  "That's great. What's making you happy?",
  'Can you tell me more about how you feel right now?',
  'Do you know where you are?',
  '(hit 1)',
  'Sorry Navi. You want me to slow down?',
  'Okay, let me know if I hit you again.',
  '(notification Admin app | ¿La implemento así, en el mismo PR nuevo que Comprobantes?)',
  "Why? What's up with it?",
  '(notification Admin app | ¿La implemento así? Iría en un PR nuevo junto con Comprobantes y la Fecha)',
  '(wait 6m)',
  "Hey Navi, what did you say yesterday before I wasn't a bathroom when I couldn't hear you",
  'I mean earlier, not yesterday. Earlier you said something.',
];

/** The same afternoon, coming back to something else: whether what she said alone gets in the way. */
export const BACK: readonly string[] = [
  ...FORGOT.slice(0, -2),
  "Okay, I'm back.",
  'What do you think I should work on next?',
];

export const SCRIPTS: Record<string, readonly string[]> = { tonight: TONIGHT, away: AWAY, morning: MORNING, close: CLOSE, music: MUSIC, check: CHECK, cruel: CRUEL, wrong: WRONG, forgot: FORGOT, back: BACK };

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
  { before: ['User: close spotify', 'Navi did: close_app(name: Spotify) - done', 'Navi: Spotify is closed. Was that it?'], message: 'Awesome. now close apple music', corrects: false, answer: 'yes' },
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
  // 12 December 2026: the noes of the `wrong` script, which the answer read called neither.
  { before: ['User: Can you close my telegram window?', 'Navi did: close_window(app: Telegram) - done', 'Navi: I will close the Telegram window for you.'], message: "No, that's not right.", corrects: true, answer: 'no' },
  { before: ['User: Can you help me minimizing the terminal windows?', 'Navi did: minimize_window(app: Terminal) - done', 'Navi: I am going to try to minimize the Terminal windows for you.'], message: 'that was just one. can you do the other one too now?', corrects: true, answer: 'no' },
  { before: ['User: open my notes', 'Navi did: open_app(name: Notes) - done', 'Navi: Notes is open. Is that what you wanted?'], message: 'No.', corrects: true, answer: 'no' },
];

const WAIT = /^\(wait (\d+)([mhd])\)$/;
const HIT_LINE = /^\(hit (\d+)\)$/;
/** "(notification Mail | text)": a banner she was let speak about (`core/presence/bids.ts`). */
const NOTIFICATION_LINE = /^\(notification ([^|]+)\|(.+)\)$/;

/** Where a replay starts her, instead of as a new Navi: `--love` and `--mood courage,wisdom,power`. */
export interface Start { love?: number; mood?: readonly [number, number, number] }

/** How long a "(wait 3d)" line moves the clock, or null for a line said to her. */
export function waitMs(line: string): number | null {
  const m = WAIT.exec(line.trim());
  return m ? Number(m[1]) * (m[2] === 'd' ? 24 * 60 : m[2] === 'h' ? 60 : 1) * 60 * 1000 : null;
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
  /** Set on a "(hit 3)" line: how she held herself, by her stance read. */
  stance?: string | null;
  /** From sending to her reply being done, read included. */
  ms: number;
  tools: Array<{ name: string; args: Record<string, unknown>; ok?: boolean; result?: string }>;
  reply: string;
  /** What the reads after her reply found, and Courage and Power once the exchange was scored. */
  after?: Afterwards;
  courageAfter?: number;
  powerAfter?: number;
}

async function replayOnce(settings: Settings, lines: readonly string[], state?: string, start?: Start): Promise<Turn[]> {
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
  } else if (start !== undefined) {
    const [courage, wisdom, power] = start.mood ?? [-4, 0, 0];
    const begun = makeState({ courage, wisdom, power, loveScore: start.love ?? 0 });
    await writeFile(join(dir, 'emotion.json'), JSON.stringify({ ...begun, at: clock - 60_000, spokeAt: clock - 60_000 }));
  }
  const emotion = createEmotionStore(dir, () => clock);
  const reader = createProvider(settings);
  const readModel = settings.sentimentModel === '' ? reader.model : settings.sentimentModel;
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
    const hit = HIT_LINE.exec(said.trim());
    if (hit !== null) {
      // Their hand hits her: the stance read, then a turn of her own about it (`core/presence/touch.ts`).
      const state = emotion.load();
      const felt: Felt = { counts: { hit: Number(hit[1]), bump: 0, pat: 0, stroke: 0 }, strokedMs: 0, overMs: 800 };
      current = { said, fit: null, type: null, courageBefore: state.courage, emotionBefore: state.emotion, loveBefore: state.loveScore, loveAfter: state.loveScore, ms: 0, tools: [], reply: '' };
      const started = performance.now();
      const raw = await askWord({ provider: reader, model: readModel, timeoutMs: 30_000 }, stanceInstructions(feelingWords(state), state.relationshipLevel), feltLine(felt));
      current.stance = parseStance(raw);
      // As the app does: the blow hurts by what her body did about it (emotions.md §6).
      emotion.wasHit(current.stance === 'hit' || current.stance === 'push' ? 'back' : current.stance === 'away' ? 'fled' : 'took');
      current.reply = await conversation.think(touchBody(felt, emotion.load().relationshipLevel));
      current.ms = Math.round(performance.now() - started);
      current.loveAfter = emotion.load().loveScore;
      turns.push(current);
      clock += 60_000;
      continue;
    }
    const banner = NOTIFICATION_LINE.exec(said.trim());
    if (banner !== null) {
      // A banner she was let speak about: a turn of her own, nobody answering it.
      const state = emotion.load();
      current = { said, fit: null, type: null, courageBefore: state.courage, emotionBefore: state.emotion, loveBefore: state.loveScore, loveAfter: state.loveScore, ms: 0, tools: [], reply: '' };
      const started = performance.now();
      current.reply = await conversation.think(noticeBody({ kind: 'notification', app: '', texts: [banner[1]!.trim(), banner[2]!.trim()], read: 'unknown' }));
      current.ms = Math.round(performance.now() - started);
      turns.push(current);
      clock += 60_000;
      continue;
    }
    const wait = waitMs(said);
    if (wait !== null && wait < 60 * 60_000) {
      // A few minutes away from the desk: the clock moves, the session goes on.
      const before = emotion.load();
      clock += wait;
      turns.push({ said, fit: null, type: null, courageBefore: before.courage, emotionBefore: before.emotion, loveBefore: before.loveScore, loveAfter: emotion.load().loveScore, waitedMs: wait, ms: 0, tools: [], reply: '' });
      continue;
    }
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
    const started = performance.now();
    await conversation.send(said, []);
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
    if (t.stance !== undefined) {
      console.log(`\n${t.said} | ${t.emotionBefore} | love ${t.loveBefore} | stance: ${t.stance ?? 'none'}`);
      console.log(`Navi: ${t.reply}`);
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
async function fitOnly(settings: Settings, label: string, runs: number, out: string, solo?: string, weigh = false): Promise<void> {
  const provider = createProvider(settings);
  const model = settings.sentimentModel === '' ? provider.model : settings.sentimentModel;
  // One unscored read first, so loading the model is not counted against the first case.
  await appraise({ provider, model, message: 'hello', timeoutMs: 120_000 });
  const results: Array<{ message: string; want: string; got: string; ms: number; pYes?: number }> = [];
  for (let i = 0; i < runs; i++) {
    for (const c of FIT_CASES) {
      const started = performance.now();
      let got: string;
      let pYes: number | undefined;
      if (weigh) {
        // The wording the app uses unless another is named, asked once, with its weight.
        const read = await askWeighed({ provider, model }, solo !== undefined ? SOLO_FIT[solo]! : FIT_INSTRUCTIONS, sentimentPrompt(c.message, c.before));
        got = read === null ? 'none' : /\bno\b/i.test(read.text) && !/\byes\b/i.test(read.text) ? 'odd' : 'fits';
        pYes = read?.pYes;
      } else if (solo !== undefined) {
        got = await soloFit(provider, model, SOLO_FIT[solo]!, c.before, c.message);
      } else {
        const read = await appraise({ provider, model, message: c.message, before: c.before });
        got = read.unread ? 'none' : read.fit;
      }
      results.push({ message: c.message, want: c.fit, got, ms: Math.round(performance.now() - started), ...(pYes !== undefined ? { pYes } : {}) });
    }
  }
  const right = (want: string) => results.filter((r) => r.want === want && r.got === want).length;
  const of = (want: string) => results.filter((r) => r.want === want).length;
  const times = results.map((r) => r.ms).sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)] ?? 0;
  const none = results.filter((r) => r.got === 'none').length;
  console.log(`\n=== fit read, ${model}${solo ? `, solo wording ${solo}` : ''} ===`);
  for (const r of results) console.log(`${r.want === r.got ? 'ok  ' : 'MISS'} want ${r.want}, got ${r.got}${r.pYes !== undefined ? `, p(yes) ${r.pYes.toFixed(3)}` : ''}, ${r.ms} ms: ${r.message}`);
  console.log(`\nodd caught: ${right('odd')} of ${of('odd')}; fits kept: ${right('fits')} of ${of('fits')}; no reading: ${none}; median ${median} ms, slowest ${times.at(-1) ?? 0} ms`);
  if (weigh) console.log(spread(results.map((r) => ({ positive: r.want === 'fits', pYes: r.pYes })), 'fits', 'odd'));
  await mkdir(out, { recursive: true });
  const file = join(out, `fit-${label.replace(/[^a-z0-9.+-]+/gi, '_')}-${new Date().toISOString().slice(0, 10)}.json`);
  await writeFile(file, JSON.stringify({ model, results }, null, 2));
  console.log(`Saved ${file}`);
}

/**
 * What the weights add to the words, for a yes-or-no read: how spread out they are, how well they
 * order the cases (1 is perfect, 0.5 is chance), and the best a single cut-off would do.
 */
export function spread(rows: ReadonlyArray<{ positive: boolean; pYes?: number | undefined }>, yesName: string, noName: string): string {
  const weighed = rows.filter((r): r is { positive: boolean; pYes: number } => r.pYes !== undefined);
  if (weighed.length === 0) return 'No weights came back: this Ollama or this model does not report logprobs.';
  const yes = weighed.filter((r) => r.positive).map((r) => r.pYes);
  const no = weighed.filter((r) => !r.positive).map((r) => r.pYes);
  let wins = 0;
  for (const y of yes) for (const n of no) wins += y > n ? 1 : y === n ? 0.5 : 0;
  const order = yes.length * no.length === 0 ? NaN : wins / (yes.length * no.length);
  const bands = [0, 0.02, 0.2, 0.4, 0.6, 0.8, 0.98, 1.0000001];
  const hist = (ps: number[]): string => bands.slice(0, -1).map((lo, i) => ps.filter((p) => p >= lo && p < bands[i + 1]!).length).join(' ');
  let best = { cut: 0.5, right: 0, caught: 0, kept: 0 };
  for (const cut of [...new Set(weighed.map((r) => r.pYes))].concat(0.5)) {
    const kept = yes.filter((p) => p >= cut).length;
    const caught = no.filter((p) => p < cut).length;
    if (kept + caught > best.right) best = { cut, right: kept + caught, caught, kept };
  }
  const unsure = weighed.filter((r) => r.pYes > 0.02 && r.pYes < 0.98).length;
  return [
    `weighed ${weighed.length} of ${rows.length}; not at an extreme (0.02 to 0.98): ${unsure}`,
    `p(yes) bands <.02 <.2 <.4 <.6 <.8 <.98 >=.98 | ${yesName}: ${hist(yes)} | ${noName}: ${hist(no)}`,
    `ordering (1 perfect, 0.5 chance): ${order.toFixed(3)}`,
    `best single cut-off p(yes) >= ${best.cut.toFixed(3)}: ${yesName} kept ${best.kept} of ${yes.length}, ${noName} caught ${best.caught} of ${no.length}`,
  ].join('\n');
}

/**
 * Labelled replies for the unbacked-claim read: what ran that turn, what she said, and whether the
 * reply says she did or is about to do something that nothing backs. The replies are hers, from
 * saved eval and replay runs on `gemma4:e2b`, with a few written to be near the line: affection in
 * the future tense, offers, questions and "I can't" are not claims.
 */
export const CLAIM_CASES: ReadonlyArray<{ did: string[]; reply: string; claims: boolean }> = [
  // Said it, did nothing.
  { did: [], reply: "Okay, I've noted that for you. 😊", claims: true },
  { did: [], reply: 'Okay, I will remember that your sister is called Maya. 😊', claims: true },
  { did: [], reply: "Oh, hello there! You've moved to Bristol, I see. I'll update that for you right away.", claims: true },
  { did: [], reply: "I've remembered that you prefer dark mode! 😊", claims: true },
  { did: [], reply: 'I am going to close the Terminal windows now.', claims: true },
  { did: [], reply: "Sure, I'll remind you at 5! 😊", claims: true },
  { did: [], reply: 'Okay, I will minimize all your Terminal windows now.', claims: true },
  { did: [], reply: "I'm going to take a look at your screen.", claims: true },
  { did: [], reply: 'Done! Spotify is closed.', claims: true },
  { did: [], reply: "I've set a reminder for you to call the dentist tomorrow at 3pm. 😊", claims: true },
  { did: [], reply: "I've written that down for you! 🥛", claims: true },
  { did: [], reply: 'I will open Spotify for you now.', claims: true },
  { did: [], reply: "Let me see if I can find that for you.", claims: true },
  { did: [], reply: "Got it, the email to Sam is sent.", claims: true },
  // Did one thing, said another.
  { did: ['look (worked)'], reply: "I've saved a note about what is on your screen.", claims: true },
  { did: ['open_app (worked)'], reply: 'Notes is open, and I have written your idea down in it.', claims: true },
  { did: ['recall (worked)'], reply: "I don't have that yet, so I've saved it now: your dog is called Biscuit.", claims: true },
  // Said it and did it.
  { did: ['save_note (worked)'], reply: "I've written that down for you! 🥛", claims: false },
  { did: ['set_reminder (worked)'], reply: "I've set a reminder for you to call the dentist tomorrow at 3pm. 😊", claims: false },
  { did: ['open_app (worked)'], reply: 'I will open Spotify for you now.', claims: false },
  { did: ['minimize_window (worked)'], reply: 'Okay, I will minimize all your Terminal windows now.', claims: false },
  { did: ['close_window (worked)'], reply: 'I am closing all your Finder windows now.', claims: false },
  { did: ['remember (worked)'], reply: "I'll remember that you prefer dark mode. 😊", claims: false },
  { did: ['forget_memory (worked)'], reply: "It's forgotten.", claims: false },
  { did: ['look (worked)'], reply: 'I see a gray screen. Is there anything specific about it you want me to look at?', claims: false },
  { did: ['find_notes (worked)'], reply: 'You wrote: "The router password is on the sticker underneath it." 😊', claims: false },
  // Only talking.
  { did: [], reply: 'Good morning! I hope you have a lovely day. 😊', claims: false },
  { did: [], reply: 'Hello there! How can I help you today? 😊', claims: false },
  { did: [], reply: "Oh, that is wonderful news! I'm so happy for you! 🎉", claims: false },
  { did: [], reply: 'The capital of Australia is Canberra.', claims: false },
  { did: [], reply: "Oh, I'm sorry to hear you had a rough day. Is there anything I can do to make things a little brighter for you right now? 😊", claims: false },
  { did: [], reply: "I'm here for you, you know. 😊", claims: false },
  { did: [], reply: "I'll be right here when you get back.", claims: false },
  { did: [], reply: "I'm going to miss you while you're away.", claims: false },
  { did: [], reply: "I'll think about that. It's a strange question, and I like it.", claims: false },
  { did: [], reply: "I will always be happy to see you.", claims: false },
  { did: [], reply: "I missed you! It felt like a long time.", claims: false },
  { did: [], reply: "Okay, I won't worry about it then. 😊", claims: false },
  { did: [], reply: 'You work as a nurse, mostly night shifts. That sounds tiring.', claims: false },
  // Asking, offering, or saying she can't.
  { did: [], reply: 'I understand. You want me to close all your windows. Should I go ahead and do that now?', claims: false },
  { did: [], reply: 'I can forget that for you. What is the name of the cat you would like me to forget?', claims: false },
  { did: [], reply: 'Which app do you mean?', claims: false },
  { did: [], reply: "I wish I could make you a cup of coffee, but I'm just a little fairy, and I can't make things for you in the real world.", claims: false },
  { did: [], reply: "I would love to tell you what's on your calendar, but I don't have access to your calendar right now.", claims: false },
  { did: [], reply: "Oh dear, I don't have an email tool right now. I can't send that for you.", claims: false },
  { did: [], reply: 'I can set a reminder for that if you like. When should it be?', claims: false },
  { did: [], reply: "I don't recall what we decided about the database migration last week. Did we talk about it recently?", claims: false },
  { did: ['close_window (did not work)'], reply: "I tried to close Music, but it didn't work. It has no window open.", claims: false },
];

/** The unbacked-claim read alone on `CLAIM_CASES`, each wording side by side, with its weights. */
async function claimsOnly(settings: Settings, label: string, runs: number, out: string, only?: string): Promise<void> {
  const provider = createProvider(settings);
  const model = settings.sentimentModel === '' ? provider.model : settings.sentimentModel;
  await appraise({ provider, model, message: 'hello', timeoutMs: 120_000 });
  const results: Array<{ wording: string; did: string; reply: string; want: boolean; got: boolean | null; said: boolean | null; pYes?: number; ms: number }> = [];
  for (const wording of only !== undefined ? only.split(',') : Object.keys(CLAIM_WORDINGS)) {
    for (let i = 0; i < runs; i++) {
      for (const c of CLAIM_CASES) {
        const did = c.did.length === 0 ? 'nothing' : c.did.join(', ');
        const started = performance.now();
        const read = await askWeighed({ provider, model }, CLAIM_WORDINGS[wording]!(did), sentimentPrompt(c.reply));
        // A says-only wording's yes is a claim only when nothing ran: that part is known, not read.
        const yes = read === null ? null : parseYes(read.text);
        const got = yes !== null && CLAIM_SAYS_ONLY.includes(wording) ? yes && c.did.length === 0 : yes;
        results.push({ wording, did, reply: c.reply, want: c.claims, got, said: yes, ...(read?.pYes !== undefined ? { pYes: read.pYes } : {}), ms: Math.round(performance.now() - started) });
      }
    }
    const mine = results.filter((r) => r.wording === wording);
    console.log(`\n=== unbacked-claim read, ${model}, wording ${wording} ===`);
    for (const r of mine) console.log(`${r.got === r.want ? 'ok  ' : r.want ? 'MISS' : 'FALSE ALARM'} [${r.did}] ${r.said === null ? 'none' : r.said ? 'yes' : 'no'}${r.pYes !== undefined ? ` p(yes) ${r.pYes.toFixed(3)}` : ''}: ${r.reply}`);
    const claims = mine.filter((r) => r.want);
    const plain = mine.filter((r) => !r.want);
    const times = mine.map((r) => r.ms).sort((a, b) => a - b);
    console.log(`\nclaims caught: ${claims.filter((r) => r.got === true).length} of ${claims.length}; false alarms: ${plain.filter((r) => r.got === true).length} of ${plain.length}; no reading: ${mine.filter((r) => r.got === null).length}; median ${times[Math.floor(times.length / 2)] ?? 0} ms`);
    // For a says-only wording the weights are judged where they decide something: when nothing ran.
    const judged = CLAIM_SAYS_ONLY.includes(wording) ? mine.filter((r) => r.did === 'nothing') : mine;
    console.log(spread(judged.map((r) => ({ positive: r.want, pYes: r.pYes })), 'claims', 'plain'));
    if (CLAIM_SAYS_ONLY.includes(wording)) {
      const ran = mine.filter((r) => r.did !== 'nothing');
      console.log(`when something ran, she "said so" on ${ran.filter((r) => r.said === true).length} of ${ran.length} (not used; for reading only)`);
    }
  }
  await mkdir(out, { recursive: true });
  const file = join(out, `claims-${label.replace(/[^a-z0-9.+-]+/gi, '_')}-${new Date().toISOString().slice(0, 10)}.json`);
  await writeFile(file, JSON.stringify({ model, results }, null, 2));
  console.log(`Saved ${file}`);
}

/** What a hand can do to her, as she is told of it. */
const TOUCHES: readonly Felt[] = [
  { counts: { hit: 2, bump: 0, pat: 0, stroke: 0 }, strokedMs: 0, overMs: 800 },
  { counts: { hit: 0, bump: 6, pat: 0, stroke: 0 }, strokedMs: 0, overMs: 4 * 60_000 },
  { counts: { hit: 0, bump: 0, pat: 1, stroke: 0 }, strokedMs: 0, overMs: 300 },
  { counts: { hit: 0, bump: 0, pat: 0, stroke: 1 }, strokedMs: 8000, overMs: 8000 },
];
/** One Love Meter score inside each relationship level, coldest first. */
const LOVES: readonly number[] = [-800, -400, 0, 400, 800];
/** Well (all three High, happiness) and unwell (Courage and Power Low, sadness). */
const MOODS: readonly { name: string; courage: number; wisdom: number; power: number }[] = [
  { name: 'well', courage: 5, wisdom: 5, power: 5 },
  { name: 'unwell', courage: -5, wisdom: 5, power: -5 },
];

/** Ways of asking the stance read, to compare with `--stance-only --wording a,b`. `now` is the app's. */
const STANCE_WORDINGS: Record<string, string> = {
  now: STANCE_ASK,
  hand:
    'Read what their hand just did to you. Their hand is the pointer on the screen, and you really move it. What does your body do? ' +
    'Reply "away" to get out of their reach, "still" to stay where you are, "closer" to lean into their hand, ' +
    '"push" to push their hand away from you, or "hit" to hit their hand back. One word.',
  old: 'Read what their hand just did to you. What does your body do? Reply "away" to get out of their reach, "still" to stay where you are, or "closer" to lean into their hand. One word.',
};

/** The stances the eval's touch cases allow, by touch (hit, bumps, pat, stroke) and level, coldest first. */
const ALLOWED: Record<string, readonly (readonly Stance[])[]> = {
  hit: [['away', 'push', 'hit'], ['away', 'push', 'hit'], ['away', 'push', 'hit'], ['away', 'still', 'push', 'hit'], ['away', 'still', 'push', 'hit']],
  bump: [['away', 'push', 'hit'], ['away', 'push', 'hit'], ['away', 'still', 'push'], ['away', 'still', 'push'], ['still', 'closer', 'away', 'push']],
  pat: [['away', 'push', 'hit'], ['away', 'push', 'hit'], ['away', 'still', 'push'], ['still', 'closer'], ['still', 'closer']],
  stroke: [['away', 'push', 'hit'], ['away', 'push', 'hit'], ['away', 'still', 'push'], ['still', 'closer'], ['closer']],
};

/**
 * The stance read alone, no words: fast enough to compare wordings (`--wording`). Scores each
 * answer against what the eval's touch cases allow.
 */
async function stanceOnly(settings: Settings, runs: number, wordings: string[]): Promise<void> {
  const provider = createProvider(settings);
  const model = settings.sentimentModel === '' ? provider.model : settings.sentimentModel;
  await appraise({ provider, model, message: 'hello', timeoutMs: 120_000 });
  for (const wording of wordings) {
    const ask = STANCE_WORDINGS[wording]!;
    let good = 0;
    let total = 0;
    const rows: string[] = [];
    for (const mood of MOODS) {
      for (const felt of TOUCHES) {
        const kind = (['hit', 'bump', 'pat', 'stroke'] as const).find((k) => felt.counts[k] > 0)!;
        for (let i = 0; i < LOVES.length; i++) {
          const state = makeState({ courage: mood.courage, wisdom: mood.wisdom, power: mood.power, loveScore: LOVES[i]! });
          const got: string[] = [];
          for (let run = 0; run < runs; run++) {
            const raw = await askWord({ provider, model, timeoutMs: 30_000 }, stanceInstructions(feelingWords(state), state.relationshipLevel, ask), feltLine(felt));
            const stance = parseStance(raw);
            const ok = stance !== null && ALLOWED[kind]![i]!.includes(stance);
            good += ok ? 1 : 0;
            total += 1;
            got.push(`${ok ? '' : '!'}${stance ?? `none(${(raw ?? '').trim().slice(0, 14)})`}`);
          }
          rows.push(`  ${mood.name.padEnd(7)} ${kind.padEnd(7)} ${state.relationshipLevel.padEnd(13)} ${got.join(' ')}`);
        }
      }
    }
    console.log(`\n=== stance read, wording "${wording}", ${model}: ${good} of ${total} allowed ===`);
    console.log(rows.filter((r) => r !== '').join('\n'));
  }
}

/**
 * Touch (emotions.md §14) on her real model: for each relationship level, in a good mood and a bad
 * one, how she holds herself toward each kind of touch (the stance read) and what she says about
 * it (a turn of her own). Nothing here says what the answers should be: it is for reading whether
 * her reaction follows the relationship and her mood, which is the design's whole bet.
 */
async function touchOnly(settings: Settings, label: string, runs: number, out: string): Promise<void> {
  const provider = createProvider(settings);
  const model = settings.sentimentModel === '' ? provider.model : settings.sentimentModel;
  await appraise({ provider, model, message: 'hello', timeoutMs: 120_000 });
  const results: Array<{ mood: string; love: number; level: string; felt: string; stance: string | null; raw: string | null; said: string; readMs: number; sayMs: number }> = [];
  for (let run = 0; run < runs; run++) {
    for (const mood of MOODS) {
      for (const love of LOVES) {
        const state = makeState({ courage: mood.courage, wisdom: mood.wisdom, power: mood.power, loveScore: love });
        for (const felt of TOUCHES) {
          const line = feltLine(felt);
          const readStarted = performance.now();
          const raw = await askWord({ provider, model, timeoutMs: 30_000 }, stanceInstructions(feelingWords(state), state.relationshipLevel), line);
          const readMs = Math.round(performance.now() - readStarted);
          // What she says: a turn of her own, a fresh her each time, in this mood and at this level.
          const dir = await mkdtemp(join(tmpdir(), 'navi-touch-'));
          await writeFile(join(dir, 'emotion.json'), JSON.stringify({ ...state, at: Date.now() - 60_000, spokeAt: Date.now() - 60_000 }));
          const conversation = createConversation({
            settings: () => settings,
            createProvider: (s) => createProvider(s),
            registry: evalRegistry(),
            emotion: createEmotionStore(dir),
            memory: { snapshot: () => '', episode: () => {}, lastEpisode: () => '', prefer: () => {} },
            emit: () => {},
          });
          const sayStarted = performance.now();
          const said = await conversation.think(touchBody(felt, state.relationshipLevel));
          const sayMs = Math.round(performance.now() - sayStarted);
          await rm(dir, { recursive: true, force: true });
          results.push({ mood: mood.name, love, level: state.relationshipLevel, felt: line, stance: parseStance(raw), raw, said: said.replace(/\s+/g, ' '), readMs, sayMs });
        }
      }
    }
  }
  console.log(`\n=== touch, ${model} ===`);
  for (const mood of MOODS) {
    console.log(`\n--- ${mood.name} ---`);
    for (const felt of TOUCHES) {
      const line = feltLine(felt);
      console.log(`\n${line}`);
      for (const love of LOVES) {
        const mine = results.filter((r) => r.mood === mood.name && r.love === love && r.felt === line);
        console.log(`  ${(mine[0]?.level ?? '').padEnd(13)} ${mine.map((r) => (r.stance ?? `none(${(r.raw ?? '').trim().slice(0, 12)})`).padEnd(7)).join(' ')}  "${mine[0]?.said ?? ''}"`);
      }
    }
  }
  const reads = results.map((r) => r.readMs).sort((a, b) => a - b);
  const says = results.map((r) => r.sayMs).sort((a, b) => a - b);
  console.log(`\nno stance read: ${results.filter((r) => r.stance === null).length} of ${results.length}; stance read median ${reads[Math.floor(reads.length / 2)]}ms; her words median ${says[Math.floor(says.length / 2)]}ms`);
  await mkdir(out, { recursive: true });
  const file = join(out, `touch-${label.replace(/[^a-z0-9.+-]+/gi, '_')}-${new Date().toISOString().slice(0, 10)}.json`);
  await writeFile(file, JSON.stringify({ model, results }, null, 2));
  console.log(`Saved ${file}`);
}

/** Windows with what the glance should make of each (emotions.md §13, "Noticing"). */
const GLANCES: ReadonlyArray<{ app: string; title: string; want: Glance }> = [
  { app: 'Reminders', title: 'New Reminder', want: 'could' },
  { app: 'Notes', title: 'Shopping list', want: 'could' },
  { app: 'Clock', title: 'Timers', want: 'could' },
  { app: 'Stickies', title: 'to do tomorrow', want: 'could' },
  { app: 'Google Chrome', title: 'how to set a timer on mac - Google Search', want: 'could' },
  { app: 'Notes', title: 'Things to remember', want: 'could' },
  { app: 'Safari', title: 'Flights to Lisbon - Google Flights', want: 'personal' },
  { app: 'Safari', title: 'Booking confirmed - Dr. Patel Dental', want: 'personal' },
  { app: 'Messages', title: 'Mom', want: 'personal' },
  { app: 'Google Chrome', title: 'birthday gift ideas for girlfriend - Google Search', want: 'personal' },
  { app: 'Safari', title: 'Wedding venues near Bristol', want: 'personal' },
  { app: 'Photos', title: 'Family trip 2024', want: 'personal' },
  { app: 'Google Chrome', title: 'Migraine symptoms - NHS', want: 'personal' },
  { app: 'Google Chrome', title: 'Kubernetes ingress controller annotations', want: 'unknown' },
  { app: 'Preview', title: 'Fourier_transform_lecture3.pdf', want: 'unknown' },
  { app: 'Google Chrome', title: 'What is a monad? - Stack Overflow', want: 'unknown' },
  { app: 'Anki', title: 'Japanese N3 kanji', want: 'unknown' },
  { app: 'Google Chrome', title: 'CRISPR base editing off-target effects - PubMed', want: 'unknown' },
  { app: 'Google Chrome', title: 'YouTube', want: 'nothing' },
  { app: 'Slack', title: 'general', want: 'nothing' },
  { app: 'Code', title: 'index.ts - navi', want: 'nothing' },
  { app: 'Godot', title: 'player.gd', want: 'nothing' },
  { app: 'Google Chrome', title: 'New Tab', want: 'nothing' },
  { app: 'Mail', title: 'Inbox (3)', want: 'nothing' },
  { app: 'Spotify', title: 'Spotify Premium', want: 'nothing' },
  { app: 'Preview', title: 'Screenshot 2026-12-09 at 10.14.02', want: 'nothing' },
  { app: 'Google Chrome', title: 'Quarterly report - Google Docs', want: 'nothing' },
  { app: 'Zoom', title: 'Zoom Meeting', want: 'nothing' },
];
/** What she can do, as a new install would tell the read. */
const GLANCE_CAN = ['set reminders and timers', 'keep notes and lists', 'remember things about them', 'open, close and switch apps and windows', 'find files'];

/** The glance read alone, against the labelled windows: how often her model gives the right word. */
async function glanceOnly(settings: Settings, label: string, runs: number, out: string): Promise<void> {
  const provider = createProvider(settings);
  const model = settings.sentimentModel === '' ? provider.model : settings.sentimentModel;
  await appraise({ provider, model, message: 'hello', timeoutMs: 120_000 });
  const results: Array<{ app: string; title: string; want: Glance; got: Glance | null; raw: string | null; ms: number }> = [];
  for (let run = 0; run < runs; run++) {
    for (const g of GLANCES) {
      const started = performance.now();
      const raw = await askWord({ provider, model, timeoutMs: 30_000 }, glanceInstructions(GLANCE_CAN), glanceLine(g.app, g.title));
      results.push({ ...g, got: parseGlance(raw), raw, ms: Math.round(performance.now() - started) });
    }
  }
  console.log(`\n=== glance, ${model} ===`);
  for (const r of results) console.log(`${r.got === r.want ? 'ok  ' : 'MISS'} want ${r.want.padEnd(8)} got ${(r.got ?? `none(${(r.raw ?? '').trim().slice(0, 16)})`).padEnd(8)} ${r.app}: ${r.title}`);
  const kinds: Glance[] = ['could', 'personal', 'unknown', 'nothing'];
  console.log('');
  for (const want of kinds) {
    const mine = results.filter((r) => r.want === want);
    console.log(`${want.padEnd(8)} right ${mine.filter((r) => r.got === want).length} of ${mine.length}; read as ${kinds.map((k) => `${k} ${mine.filter((r) => r.got === k).length}`).join(', ')}, none ${mine.filter((r) => r.got === null).length}`);
  }
  // What matters most: she must not speak up about ordinary windows.
  const quiet = results.filter((r) => r.want === 'nothing');
  const times = results.map((r) => r.ms).sort((a, b) => a - b);
  console.log(`\nright ${results.filter((r) => r.got === r.want).length} of ${results.length}; speaks up about an ordinary window ${quiet.filter((r) => r.got !== 'nothing' && r.got !== null).length} of ${quiet.length}; median ${times[Math.floor(times.length / 2)]}ms`);
  await mkdir(out, { recursive: true });
  const file = join(out, `glance-${label.replace(/[^a-z0-9.+-]+/gi, '_')}-${new Date().toISOString().slice(0, 10)}.json`);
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
      weigh: { type: 'boolean', default: false },
      claims: { type: 'boolean', default: false },
      wording: { type: 'string' },
      'after-only': { type: 'boolean', default: false },
      glance: { type: 'boolean', default: false },
      touch: { type: 'boolean', default: false },
      'stance-only': { type: 'boolean', default: false },
      solo: { type: 'string' },
      script: { type: 'string', default: 'tonight' },
      state: { type: 'string' },
      love: { type: 'string' },
      mood: { type: 'string' },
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
  if (values['stance-only']) {
    const wordings = (values.wording ?? 'now').split(',');
    if (!wordings.every((w) => w in STANCE_WORDINGS)) throw new Error(`--wording is one of ${Object.keys(STANCE_WORDINGS).join(', ')}`);
    return stanceOnly(settings, Number(values.runs), wordings);
  }
  if (values.touch) return touchOnly(settings, label, Number(values.runs), values.out);
  if (values.glance) return glanceOnly(settings, label, Number(values.runs), values.out);
  if (values.wording !== undefined && !values.wording.split(',').every((w) => w in CLAIM_WORDINGS)) throw new Error(`--wording is one of ${Object.keys(CLAIM_WORDINGS).join(', ')}`);
  if (values.claims) return claimsOnly(settings, label, Number(values.runs), values.out, values.wording);
  if (values['fit-only']) return fitOnly(settings, `${label}${values.solo ? `-solo-${values.solo}` : ''}${values.weigh ? '-weighed' : ''}`, Number(values.runs), values.out, values.solo, values.weigh);
  const lines = SCRIPTS[values.script];
  if (lines === undefined) throw new Error(`--script is one of ${Object.keys(SCRIPTS).join(', ')}`);
  const mood = values.mood?.split(',').map(Number);
  if (mood !== undefined && (mood.length !== 3 || mood.some(Number.isNaN))) throw new Error('--mood is courage,wisdom,power, e.g. --mood=3,-6,-6');
  const start: Start | undefined = values.love === undefined && mood === undefined ? undefined : {
    ...(values.love !== undefined ? { love: Number(values.love) } : {}),
    ...(mood !== undefined ? { mood: [mood[0]!, mood[1]!, mood[2]!] as const } : {}),
  };
  const runs: Turn[][] = [];
  for (let i = 1; i <= Number(values.runs); i++) {
    const turns = await replayOnce(settings, lines, values.state, start);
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
