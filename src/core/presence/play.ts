/**
 * Play, run against the clock ("Navi's fatigue and play", Play; the rules are `shared/play.ts`).
 *
 * Once a minute: are they away, is the Mac plugged in, is she rested, and is part of her
 * restless? Then she has a session: a few turns of her own on her ordinary prompt, holding only
 * `search_web`, `search_wikipedia` and `read_web_page`, seen by nobody. After each turn that read
 * something, one side-call asks what is worth keeping, and that goes into her memory as something
 * she read. The session ends when pages stop bringing anything new, at the thinking ceiling, when
 * she tires, when they come back, or the moment they reach for her (`Runtime.play` aborts it).
 *
 * Afterwards, only when it moved her a lot, she has something to tell them, said through a turn of
 * her own once they are back and have been quiet a little, inside the bid limits. If they
 * interrupted her, their first turn back carries one line saying what she was reading.
 *
 * Every page and search is logged (`play:` lines in navi.log), with why it failed.
 *
 * Plain Node; the clock, the stores, the turn and the side-call are injected.
 */

import type { ChatCompletionMessageParam } from '../../agent/client.js';
import type { StreamStats } from '../../agent/client.js';
import type { AgentEvents } from '../../agent/loop.js';
import { isPersonCheck, READ_WEB_PAGE, READ_WIKIPEDIA, SEARCH_WEB, SEARCH_WIKIPEDIA } from '../../agent/web.js';
import { actedIn } from '../../main/conversation.js';
import { BID_FLOOR_MS, BIDS_A_DAY, NOTICE_QUIET_MS, present, type BidRecord } from '../../shared/bids.js';
import { usageOf } from '../../shared/fatigue.js';
import { inQuietHours, quietHoursFrom } from '../../shared/interruption.js';
import {
  DULL_STEPS, FAILED_STEPS, freshShare, INTERRUPTED_FRESH_MS, MAX_STEPS, mayPlay, movesOf, readMemory, seedFor, sessionEnded, SESSION_CEILING_MS,
  describePlay, type PlayRecord, type Session,
} from '../../shared/play.js';
import type { Part } from '../../shared/restless.js';
import type { Settings } from '../../shared/settings.js';
import { interruptedLine, NOT_OPENED, playBody, playOn, shareBody, type PlayWording } from '../../prompt/play.js';
import { SILENCE } from '../../prompt/thought.js';
import { readAttention } from './bids.js';
import type { PresenceClock, Store } from './index.js';
import type { Attention } from '../../shared/bids.js';

/** How often she asks herself. */
export const PLAY_TICK_MS = 60_000;
/** After a share that came to nothing (her model busy, asleep), how long before trying again. */
export const SHARE_RETRY_MS = 10 * 60_000;
/** Turns of a session she still has in front of her: the pages before are behind her. */
export const KEEP_STEPS = 2;

/** The reading tools: all she holds while she plays. */
export const PLAY_TOOLS: readonly string[] = [SEARCH_WEB, SEARCH_WIKIPEDIA, READ_WEB_PAGE, READ_WIKIPEDIA];
const SEARCHES: ReadonlySet<string> = new Set([SEARCH_WEB, SEARCH_WIKIPEDIA]);

/**
 * How much of a tool result stays in front of her on her next turn. Conversation keeps 300
 * characters, which cut a search's results before their numbers and addresses (12 Dec 2026), so
 * the pages she had found were no longer there to open.
 */
export const PLAY_RESULT_CHARS = 1600;

/**
 * Whether the turn after a search she opened nothing from offers only reading pages. Measured
 * 12 Dec 2026 (`scripts/play-trial.ts --narrow`).
 */
export const NARROW = false;

export interface PlayTurn {
  messages: ChatCompletionMessageParam[];
  /** The situation, for the behaviour line's place in her block. */
  behaviour: string;
  signal: AbortSignal;
  events: AgentEvents;
  onStats(stats: StreamStats): void;
  /** Tools closed for the rest of the session: not offered this turn. */
  closed: readonly string[];
}

export interface PlayDeps {
  clock: PresenceClock;
  settings(): Settings;
  store: Store<PlayRecord>;
  emotion: {
    restless(): { about: Part[] };
    played(moves: { courage: number; wisdom: number; power: number }, worked: readonly string[]): unknown;
    spokeAt(): number | null;
    bids(): BidRecord;
    bidMade(): void;
  };
  /** Whether the Mac has room: rested, and on mains power (`core/fatigue.ts`). */
  room(): { rested: boolean; plugged: boolean | null };
  memory: {
    /** What she remembers about them: facts and likes, never what she read. */
    aboutThem(): string[];
    /** What she read and kept, strongest first. */
    interests(): string[];
    /** What they go by, when she knows. */
    name(): string | undefined;
    /** Keeps a read memory. 'again' when she already held it, which is a use of that memory. */
    keep(text: string): 'new' | 'again';
  };
  /** Something random to start from: a title from anywhere. Undefined when none came. */
  random?(): Promise<string | undefined>;
  /** Her model to herself (`Runtime.play`). Null when refused. */
  session<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T | null>;
  /** One turn on her ordinary prompt, with the reading tools only. Rejects when aborted. */
  turn(t: PlayTurn): Promise<{ text: string; messages: ChatCompletionMessageParam[] }>;
  /** What is worth keeping from what she read, one sentence, or null. */
  keep(read: readonly string[], thought: string, signal: AbortSignal): Promise<string | null>;
  /** A turn she starts herself (`Runtime.think`), for telling them about it. */
  think(thought: string): Promise<string>;
  dice?(): number;
  log?(line: string): void;
  /** Other wording, for measuring it (`scripts/play-trial.ts`). Absent, what she runs. */
  wording?: PlayWording;
  /** Other than `NARROW`, for measuring it. */
  narrow?: boolean;
}

export interface Play {
  /** What the desktop reports of their attention. */
  attention(report: unknown): void;
  /** Their first turn back after she was interrupted: one line, said once; '' for none. */
  interrupted(): string;
  /** Diagnostics. */
  lines(): string[];
  tick(): Promise<void>;
  start(): void;
  stop(): void;
}

/** The site a tool result came from, for the memory: "The start of X (en.wikipedia.org):". */
export function siteOf(content: string): string {
  const first = content.replace(/^(DONE|FAILED)[.:]\s*/i, '').split('\n')[0] ?? '';
  return /\(([a-z0-9-]+(?:\.[a-z0-9-]+)+)\):?\s*$/i.exec(first)?.[1]?.toLowerCase() ?? '';
}

/** The page's title from a read's first line, without its site: "The start of Starling (en.wikipedia.org):". */
export function titleOf(content: string): string {
  const first = content.replace(/^(DONE|FAILED)[.:]\s*/i, '').split('\n')[0] ?? '';
  const m = /^The start of (.+?)(?: \([a-z0-9.-]+\))?:\s*$/i.exec(first);
  return m?.[1]?.trim() ?? '';
}

/** Her words without the model's own channel markers, which gemma4 sometimes writes out ("<channel|>"). */
export const cleanThought = (text: string): string => text.replace(/<\|?[a-z_]+\|?>/gi, '').trim();

const short = (s: string, n = 100): string => s.replace(/\s+/g, ' ').trim().slice(0, n);

export function createPlay(deps: PlayDeps): Play {
  const { clock } = deps;
  const log = deps.log ?? (() => {});
  const dice = deps.dice ?? Math.random;
  let attention: Attention | null = null;
  /** When they were last seen arriving at the Mac, for waiting a moment before telling them. */
  let presentSince: number | null = null;
  let busy = false;
  let shareNotBefore = 0;
  let interval: unknown = null;
  /** The last reason she did not play, so the log says it once, not every minute. */
  let lastWhy = '';

  const isPresent = (now: number): boolean => present(attention, now);

  async function share(now: number): Promise<void> {
    const record = deps.store.load();
    const what = freshShare(record, now);
    if (what === null || now < shareNotBefore || presentSince === null || now - presentSince < NOTICE_QUIET_MS) return;
    const s = deps.settings();
    if (s.ambientPaused || inQuietHours(quietHoursFrom(s), now)) return;
    if (deps.emotion.spokeAt() === null) return;
    const bids = deps.emotion.bids();
    if (bids.today >= BIDS_A_DAY || (bids.lastAt !== null && now - bids.lastAt < BID_FLOOR_MS)) return;
    busy = true;
    let said = '';
    try {
      said = await deps.think(shareBody(what));
    } catch {
      said = '';
    } finally {
      busy = false;
    }
    if (said === '') {
      shareNotBefore = clock.now() + SHARE_RETRY_MS;
      return;
    }
    deps.emotion.bidMade();
    deps.store.save({ ...deps.store.load(), share: null });
    log(`play: told them about ${short(what.about, 60)}: ${short(said, 120)}`);
  }

  async function session(part: Part): Promise<void> {
    const random = deps.random !== undefined ? await deps.random().catch(() => undefined) : undefined;
    const seed = seedFor(part, { aboutThem: deps.memory.aboutThem(), interests: deps.memory.interests(), ...(random !== undefined ? { random } : {}) }, dice);
    if (seed === null) {
      log('play: nothing to start from');
      return;
    }
    const s: Session = { seed, tried: 0, failed: 0, empty: 0, worked: 0, kept: [] };
    const worked: string[] = [];
    const name = deps.memory.name()?.toLowerCase();
    let thinking = 0;
    let why = 'out of turns';
    let interrupted = false;
    log(`play: start (restless about ${part}, from ${seed.kind}: "${short(seed.topic, 80)}")`);

    const ran = await deps.session(async (signal) => {
      const messages: ChatCompletionMessageParam[] = [];
      /** Where each turn's messages start, so the older ones can be let go. */
      const starts: number[] = [];
      let dull = 0;
      /**
       * Sources closed for the rest of the session. DuckDuckGo's check needs a person and nobody is
       * there, so the search that asked for one is not offered again until the next session.
       */
      const closed: string[] = [];
      /** The last turn searched and opened no page. */
      let unopened = false;
      try {
        for (let step = 0; step < MAX_STEPS; step++) {
          // They may have reached for her before her model was even hers.
          signal.throwIfAborted();
          const now = clock.now();
          if (step > 0 && isPresent(now)) { why = 'they came back'; break; }
          if (step > 0 && !deps.room().rested) { why = 'tired'; break; }
          if (thinking >= SESSION_CEILING_MS) { why = 'thinking ceiling'; break; }
          // Only the last few turns stay in front of her.
          while (starts.length >= KEEP_STEPS) {
            const cut = starts[1]!;
            messages.splice(0, cut);
            starts.shift();
            for (let i = 0; i < starts.length; i++) starts[i]! -= cut;
          }
          starts.push(messages.length);
          messages.push({ role: 'user', content: deps.wording?.message ?? SILENCE });
          const read: string[] = [];
          const failedBefore = s.failed;
          let used = 0;
          let searched = false;
          let opened = false;
          // After a search she opened nothing from, that turn offers only the pages (`NARROW`).
          const offered = unopened && (deps.narrow ?? NARROW) ? [...closed, SEARCH_WEB, SEARCH_WIKIPEDIA] : [...closed];
          const result = await deps.turn({
            messages,
            behaviour: step === 0
              ? (deps.wording?.first(seed, offered) ?? playBody(seed, offered))
              : `${deps.wording?.next(offered) ?? playOn(offered)}${unopened ? ` ${NOT_OPENED}` : ''}`,
            signal,
            closed: offered,
            onStats: (stats) => { thinking += usageOf(stats).thinkingMs; },
            events: {
              onToolStart: () => { used++; },
              onToolResult: (tool, ok, content) => {
                const known = PLAY_TOOLS.includes(tool);
                const body = content.replace(/^(DONE|FAILED)[.:]\s*/i, '');
                if (!known) {
                  log(`play: ${tool} is not hers to use while playing`);
                  return;
                }
                if (SEARCHES.has(tool) && !ok && /found nothing/i.test(body)) {
                  s.empty++;
                  log(`play: ${tool} found nothing`);
                  return;
                }
                s.tried++;
                if (!ok) {
                  s.failed++;
                  log(`play: ${tool} failed: ${short(body, 160)}`);
                  if (tool === SEARCH_WEB && isPersonCheck(body) && !closed.includes(tool)) {
                    closed.push(tool);
                    log(`play: ${tool} closed for this session (DuckDuckGo's check needs a person)`);
                  }
                  return;
                }
                s.worked++;
                worked.push(tool);
                if (tool === READ_WEB_PAGE || tool === READ_WIKIPEDIA) {
                  opened = true;
                  read.push(body);
                  const title = titleOf(body);
                  if (title !== '') s.reading = title;
                  log(`play: page ${short(body.split('\n')[0] ?? '', 140)}`);
                } else {
                  // A search's lines are where to go, not what she read: what she keeps comes
                  // from pages (Nico, 12 Dec 2026), so a snippet is never taken for the page.
                  searched = true;
                  log(`play: ${tool} worked: ${short(body.split('\n')[0] ?? '', 120)}`);
                }
              },
            },
          });
          // What she did stays beside what she thought, short, as in a conversation.
          // Whole enough that a search's results, numbers and addresses, are still there to open.
          messages.push(...actedIn(result.messages.slice(messages.length), PLAY_RESULT_CHARS));
          const thought = cleanThought(result.text);
          if (thought !== '') messages.push({ role: 'assistant', content: thought });
          if (thought !== '') log(`play: she thought: ${short(thought, 160)}`);
          // A first turn with no tool is a thought, as a later quiet one is: she gets one more.
          const wasUnopened = unopened;
          unopened = searched && !opened;
          searched = false;
          opened = false;
          if (used === 0) {
            dull++;
            if (dull >= DULL_STEPS) { why = s.tried + s.empty === 0 ? 'she did not feel like it' : 'she stopped'; break; }
            continue;
          }
          if (s.failed >= FAILED_STEPS) { why = 'nothing would open'; break; }
          // Only failures this turn: nothing came to bore her, and somewhere is still left to try.
          if (read.length === 0 && s.failed > failedBefore) continue;
          // Searched and opened nothing: somewhere to go, once; twice running is dull.
          if (read.length === 0 && unopened && !wasUnopened) continue;
          const kept = read.length > 0 ? await deps.keep(read, thought, signal) : null;
          if (kept === null) {
            dull++;
          } else {
            const pageSite = [...read].reverse().map(siteOf).find((x) => x !== '') ?? '';
            const memory = readMemory(pageSite, kept);
            const how = deps.memory.keep(memory);
            log(`play: kept (${how}) ${short(memory, 160)}`);
            if (how === 'new') {
              s.kept.push(memory);
              dull = 0;
              if (name !== undefined && name.length >= 3 && new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(memory.toLowerCase())) s.maybeThem = memory;
            } else dull++;
          }
          if (dull >= DULL_STEPS) { why = 'nothing new'; break; }
        }
      } catch (err) {
        if (signal.aborted) {
          interrupted = true;
          why = 'they reached for her';
        } else {
          why = `failed: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
      return true;
    });

    if (ran === null) {
      log('play: her model was busy');
      return;
    }
    const now = clock.now();
    const moves = movesOf(s);
    deps.emotion.played(moves, worked);
    const record = sessionEnded(deps.store.load(), s, now, interrupted);
    deps.store.save(record);
    log(`play: end (${why}) tried ${s.tried}, failed ${s.failed}, empty ${s.empty}, kept ${s.kept.length}, thinking ${Math.round(thinking / 1000)} s; C ${moves.courage} W ${moves.wisdom} P ${moves.power}${record.share !== null && record.share.at === now ? '; worth telling them' : ''}${record.stopped ? '; play stopped for today' : ''}`);
  }

  async function tick(): Promise<void> {
    const now = clock.now();
    const here = isPresent(now);
    if (!here) presentSince = null;
    else if (presentSince === null) presentSince = now;
    if (busy) return;
    if (here) return share(now);
    const room = deps.room();
    const gate = mayPlay({
      now,
      present: here,
      paused: deps.settings().ambientPaused,
      plugged: room.plugged,
      rested: room.rested,
      restless: deps.emotion.restless().about,
      record: deps.store.load(),
    });
    if (!gate.ok) {
      if (gate.why !== lastWhy) log(`play: not now (${gate.why})`);
      lastWhy = gate.why;
      return;
    }
    lastWhy = '';
    busy = true;
    try {
      await session(gate.part);
    } catch (err) {
      log(`play: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      busy = false;
    }
  }

  return {
    attention(report) {
      const read = readAttention(report, clock.now());
      if (read !== null) attention = read;
    },
    interrupted() {
      const record = deps.store.load();
      const i = record.interrupted;
      if (i === null) return '';
      deps.store.save({ ...record, interrupted: null });
      return clock.now() - i.at <= INTERRUPTED_FRESH_MS ? interruptedLine(i.about) : '';
    },
    lines: () => describePlay(deps.store.load(), clock.now()),
    tick,
    start() {
      if (interval === null) interval = clock.setInterval(() => void tick(), PLAY_TICK_MS);
    },
    stop() {
      if (interval !== null) clock.clearInterval(interval);
      interval = null;
    },
  };
}
