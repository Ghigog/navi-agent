/**
 * Bounded persistent memory (NAV-93).
 *
 * `mission_statement.md` names Growth as one of Navi's three desires and tells her to ask the
 * user to help her remember. Before this she asked and then forgot.
 *
 * **This is a module about budgets, not about storage.** The daily driver is a 3B local model
 * whose effective context is small and which degrades noticeably as it fills, so "store
 * everything and inject it" would make Navi worse the longer you used her — the exact opposite
 * of the intent. Size control is a functional requirement here. Everything below exists to keep
 * injected memory inside a fixed budget however much has accumulated behind it.
 *
 * Three stores, three lifecycles, kept apart because conflating them is what makes memory blow
 * up:
 *
 *   Relationship  tiny, always injected, structured. What she has learned you like.
 *   Facts         small, always injected, consolidated when full. Durable things about you.
 *   Episodes      many, retrieved, decayed. What happened, with a date on it.
 *
 * NAV-171 freezes the first two into her prompt once a session, gives each entry a short id she
 * can replace or forget it by, and keeps each session's transcript beside the episodes, searched
 * only when she calls `recall`.
 *
 * Pure and synchronous. `main/memory-store.ts` persists it; nothing here touches a disk, which
 * is what lets a thousand episodes and a retrieval budget be tested in a millisecond.
 */

import { estimateTokens, keywords } from './text.js';

/**
 * Something durable about the user. Written when they say something that will still be true
 * next week, or when they ask her to remember it.
 */
export interface Fact {
  id: string;
  text: string;
  /** When it was written or last reinforced. Consolidation prefers to keep the fresh ones. */
  at: number;
  /** Set when consolidation promoted it out of episodes, so the viewer can say where it came from. */
  derived?: boolean;
}

/** A session, summarised, with enough on it to be found again. */
export interface Episode {
  id: string;
  text: string;
  at: number;
  /** Topic words, for retrieval. Derived on write so retrieval does no work per turn per episode. */
  tags: string[];
  /** When it was last retrieved. Never-retrieved episodes are what decay removes. */
  usedAt?: number;
  /** How often it has been retrieved. A memory that keeps coming up is worth promoting. */
  uses: number;
}

/**
 * What she has learned you like — structured fields, never prose.
 *
 * The cheapest and highest-value memory in the system: it is most of what makes her feel like
 * she knows you, and it costs almost nothing to carry. NAV-101 writes to it.
 */
export interface Relationship {
  /** Things the user has approved of. Kept short; the newest wins. */
  likes: string[];
  /** Things the user has pushed back on. */
  dislikes: string[];
  /** What they call themselves, if they have said. */
  name?: string;
}

export interface Memory {
  relationship: Relationship;
  facts: Fact[];
  episodes: Episode[];
}

export const EMPTY: Memory = { relationship: { likes: [], dislikes: [] }, facts: [], episodes: [] };

/**
 * The budgets, in estimated tokens.
 *
 * These are the numbers the whole module exists to hold. They are small because the model is
 * small: on `llama3.2:3b`, memory competing with the conversation for context is how
 * remembering makes her worse at listening.
 */
export const RELATIONSHIP_BUDGET = 100;
export const FACT_BUDGET = 500;
/** Everything injected, all three stores together. Episodes get whatever the first two leave. */
export const TOTAL_BUDGET = 900;

/** Retrieved per turn, at most. Three is enough to be useful and few enough to stay cheap. */
export const MAX_EPISODES = 3;

/** Kept in the relationship store per list. Beyond this the oldest is forgotten. */
export const MAX_PREFERENCES = 6;

/**
 * How long an episode has to go unread before decay takes it.
 *
 * A memory system that never forgets eventually drowns. Ninety days is long enough that a
 * seasonal thing — a project you pick up each quarter — survives a gap, and short enough that a
 * store still grows slower than it is pruned.
 */
export const DECAY_MS = 90 * 24 * 60 * 60 * 1000;

/** An episode retrieved this many times has earned a place in the fact sheet. */
export const PROMOTE_AFTER = 3;

/** Consolidation runs when there are more episodes than this. */
export const CONSOLIDATE_ABOVE = 200;

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** Ids are only ever compared and deleted by, never parsed. Time plus a counter is enough. */
let counter = 0;
export function newId(at = Date.now()): string {
  counter = (counter + 1) % 100000;
  return `${at.toString(36)}-${counter.toString(36)}`;
}

const normalise = (text: string): string => text.trim().replace(/\s+/g, ' ');

/**
 * Adds a fact, or reinforces one already known.
 *
 * Reinforcing rather than duplicating matters more than it looks: a user who mentions their job
 * three times should not spend three times the budget on it, and the repeat is evidence the
 * fact is a live one rather than a reason to store it again.
 */
export function remember(memory: Memory, text: string, at = Date.now()): Memory {
  const clean = normalise(text);
  if (clean === '') return memory;

  const existing = memory.facts.find((f) => f.text.toLowerCase() === clean.toLowerCase());
  if (existing) {
    return { ...memory, facts: memory.facts.map((f) => (f.id === existing.id ? { ...f, at } : f)) };
  }

  const facts = [...memory.facts, { id: newId(at), text: clean, at }];
  return consolidateFacts({ ...memory, facts });
}

export function forget(memory: Memory, id: string): Memory {
  return {
    ...memory,
    facts: memory.facts.filter((f) => f.id !== id),
    episodes: memory.episodes.filter((e) => e.id !== id),
  };
}

/** Records a session summary. Tags are derived once, here, rather than per turn at retrieval. */
export function recordEpisode(memory: Memory, text: string, at = Date.now()): Memory {
  const clean = normalise(text);
  if (clean === '') return memory;

  const episode: Episode = { id: newId(at), text: clean, at, tags: [...keywords(clean)], uses: 0 };
  return { ...memory, episodes: [...memory.episodes, episode] };
}

/**
 * Notes a preference.
 *
 * Newest-first and capped, because this store is always injected and a list that grows is a
 * budget that grows. An entry that appears in the other list moves rather than contradicting
 * itself: a user who liked something and now does not has changed their mind, not acquired two
 * opinions.
 */
export function prefer(memory: Memory, text: string, liked: boolean): Memory {
  const clean = normalise(text);
  if (clean === '') return memory;

  const drop = (list: string[]): string[] => list.filter((v) => v.toLowerCase() !== clean.toLowerCase());
  const likes = drop(memory.relationship.likes);
  const dislikes = drop(memory.relationship.dislikes);

  const target = liked ? likes : dislikes;
  target.unshift(clean);

  return {
    ...memory,
    relationship: { ...memory.relationship, likes: likes.slice(0, MAX_PREFERENCES), dislikes: dislikes.slice(0, MAX_PREFERENCES) },
  };
}

// ---------------------------------------------------------------------------
// Keeping it small
// ---------------------------------------------------------------------------

const factLine = (f: Fact): string => `- ${f.text}`;

export function factTokens(facts: readonly Fact[]): number {
  return estimateTokens(facts.map(factLine).join('\n'));
}

/**
 * Brings the fact sheet back inside its budget by dropping the oldest facts.
 *
 * The ticket asks for consolidation rather than truncation, and this is the honest version of
 * that on a local stack: merging two facts into one needs a model call, which would put a
 * network round trip inside a write. What happens instead is that the *oldest* facts go — a
 * fact reinforced by being mentioned again has its timestamp refreshed and survives — and the
 * episodes they came from remain, so a dropped fact can be recalled rather than being gone.
 *
 * It is never silent. The caller is told what was dropped so the user can be.
 */
export function consolidateFacts(memory: Memory): Memory {
  if (factTokens(memory.facts) <= FACT_BUDGET) return memory;

  // Newest first, keeping as many as fit.
  const ordered = [...memory.facts].sort((a, b) => b.at - a.at);
  const kept: Fact[] = [];
  for (const fact of ordered) {
    if (factTokens([...kept, fact]) > FACT_BUDGET) break;
    kept.push(fact);
  }
  return { ...memory, facts: kept.sort((a, b) => a.at - b.at) };
}

/**
 * Rolls episodes into facts and drops the ones nobody reads.
 *
 * This is the actual answer to unbounded growth, and it runs on a schedule rather than on every
 * write: an episode that keeps being retrieved is promoted to the fact sheet, where it costs a
 * line instead of a paragraph, and an episode nothing has looked at in `DECAY_MS` is dropped.
 * Promotion happens before decay so that a memory earning its place is not thrown away by age.
 */
export function consolidate(memory: Memory, now = Date.now()): { memory: Memory; promoted: number; dropped: number } {
  let next = memory;
  let promoted = 0;

  for (const episode of memory.episodes) {
    if (episode.uses < PROMOTE_AFTER) continue;
    next = remember(next, episode.text, episode.at);
    promoted++;
  }

  const before = next.episodes.length;
  const episodes = next.episodes.filter((e) => {
    if (e.uses >= PROMOTE_AFTER) return false; // now a fact
    const last = e.usedAt ?? e.at;
    return now - last < DECAY_MS;
  });

  return { memory: { ...next, episodes }, promoted, dropped: before - episodes.length };
}

export const needsConsolidation = (memory: Memory): boolean => memory.episodes.length > CONSOLIDATE_ABOVE;

// ---------------------------------------------------------------------------
// Retrieval
// ---------------------------------------------------------------------------

/**
 * How well an episode answers this question.
 *
 * Keyword overlap plus recency, and deliberately not embeddings. The ticket is explicit: do not
 * start with embeddings, add them only if keyword retrieval measurably fails, and measure
 * before deciding. A local embedding model is a second model on the latency path of every turn,
 * which is a large cost to pay before anyone has shown the cheap thing is not enough.
 *
 * Recency is a tiebreak rather than a term of its own weight: "what did we decide about the
 * migration" should find the migration episode from March over an unrelated one from Tuesday.
 */
export function score(episode: Pick<Episode, 'tags' | 'at'>, query: Set<string>, now: number): number {
  if (query.size === 0) return 0;

  let hits = 0;
  for (const tag of episode.tags) if (query.has(tag)) hits++;
  if (hits === 0) return 0;

  const overlap = hits / query.size;
  // Halves every 30 days. Enough to break ties, not enough to bury a direct match.
  const ageDays = Math.max(0, (now - episode.at) / (24 * 60 * 60 * 1000));
  return overlap * (1 + 0.5 * Math.pow(0.5, ageDays / 30));
}

export interface Recall {
  /** The lines to inject, in prompt order. Already inside the budget. */
  lines: string[];
  /** Ids of the episodes used, so the caller can mark them retrieved. */
  used: string[];
  tokens: number;
}

function relationshipLines(r: Relationship): string[] {
  const lines: string[] = [];
  if (r.name !== undefined && r.name.trim() !== '') lines.push(`They go by ${r.name.trim()}.`);
  if (r.likes.length > 0) lines.push(`They have liked: ${r.likes.join('; ')}.`);
  if (r.dislikes.length > 0) lines.push(`They have pushed back on: ${r.dislikes.join('; ')}.`);
  return lines;
}

/**
 * What to inject for one turn, inside `TOTAL_BUDGET`.
 *
 * The order is the priority order, and the budget is enforced from the bottom up: when it is
 * tight, the lowest-ranked episode goes first and the fact sheet never does. That rule is the
 * ticket's, and it is the right way round — an episode is a nice-to-have and the fact sheet is
 * most of what makes her seem to know you.
 */
export function recall(memory: Memory, query: string, budget = TOTAL_BUDGET, now = Date.now()): Recall {
  const lines: string[] = [];
  let tokens = 0;

  const push = (line: string): boolean => {
    const cost = estimateTokens(line);
    if (tokens + cost > budget) return false;
    lines.push(line);
    tokens += cost;
    return true;
  };

  for (const line of relationshipLines(memory.relationship)) push(line);
  for (const fact of memory.facts) push(factLine(fact));

  const terms = keywords(query);
  const ranked = memory.episodes
    .map((episode) => ({ episode, value: score(episode, terms, now) }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, MAX_EPISODES);

  const used: string[] = [];
  for (const { episode } of ranked) {
    const line = `- (${new Date(episode.at).toISOString().slice(0, 10)}) ${episode.text}`;
    if (!push(line)) break;
    used.push(episode.id);
  }

  return { lines, used, tokens };
}

/** Marks retrieved episodes, which is what decay and promotion read. */
export function markUsed(memory: Memory, ids: readonly string[], at = Date.now()): Memory {
  if (ids.length === 0) return memory;
  const set = new Set(ids);
  return {
    ...memory,
    episodes: memory.episodes.map((e) => (set.has(e.id) ? { ...e, usedAt: at, uses: e.uses + 1 } : e)),
  };
}

// ---------------------------------------------------------------------------
// Entries she curates herself (NAV-171)
// ---------------------------------------------------------------------------

/** What one line of her snapshot is: a fact, or a preference on one side or the other. */
export type EntryKind = 'fact' | 'like' | 'dislike';

export interface Entry {
  /** Short, shown beside the entry in her snapshot, and what replace and forget take. */
  id: string;
  kind: EntryKind;
  text: string;
}

/** A fact or preference longer than this is a paragraph, and the stores are budgets (NAV-93). */
export const MAX_ENTRY_CHARS = 200;

/** FNV-1a: small, stable, no dependency. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (const ch of text) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * An entry's short id: a letter for the store and three characters of its text's hash, like
 * `f3k1`. Derived rather than stored, so it needs no migration, never moves when other entries
 * come and go, and stops resolving the moment the text it named is replaced or removed.
 */
export function entryId(kind: EntryKind, text: string): string {
  const n = hash(normalise(text).toLowerCase()) % 36 ** 3;
  return `${kind === 'fact' ? 'f' : 'p'}${n.toString(36).padStart(3, '0')}`;
}

/** Every fact and preference with its id, in snapshot order: facts, then likes, then dislikes. */
export function entries(memory: Memory): Entry[] {
  const of = (kind: EntryKind) => (text: string): Entry => ({ id: entryId(kind, text), kind, text });
  return [
    ...memory.facts.map((f) => of('fact')(f.text)),
    ...memory.relationship.likes.map(of('like')),
    ...memory.relationship.dislikes.map(of('dislike')),
  ];
}

/** An id as a model may write it: in brackets, quoted, in capitals, with a colon after. */
const cleanId = (id: string): string => id.trim().replace(/^[[("'`]+|[\])"'`:.]+$/g, '').toLowerCase();

function removeEntry(memory: Memory, entry: Entry): Memory {
  const other = (t: string): boolean => t.toLowerCase() !== entry.text.toLowerCase();
  if (entry.kind === 'fact') return { ...memory, facts: memory.facts.filter((f) => other(f.text)) };
  const key = entry.kind === 'like' ? 'likes' : 'dislikes';
  return { ...memory, relationship: { ...memory.relationship, [key]: memory.relationship[key].filter(other) } };
}

/** The one entry with this id, or why there is not one. */
export function findEntry(memory: Memory, id: string): Entry | { error: string } {
  const want = cleanId(id);
  const found = entries(memory).filter((e) => e.id === want);
  if (found.length === 0) return { error: `nothing in your memory has the id "${want}"` };
  if (found.length > 1) return { error: `two memories share the id "${want}"; ask the user to remove one in Settings` };
  return found[0]!;
}

export interface MemoryWrite {
  kind: EntryKind;
  text: string;
  /** The id of the entry this one takes the place of. */
  replaces?: string;
}

export type WriteOutcome =
  | { ok: true; memory: Memory; entry: Entry; replaced?: Entry; dropped: string[] }
  | { ok: false; reason: string };

/**
 * Adds an entry, or replaces the one with `replaces` as its id: the one path for her tool and the
 * end-of-session nudge. An unknown id changes nothing. What the budgets pushed out to make room is
 * returned, so the result can say so.
 */
export function applyWrite(memory: Memory, write: MemoryWrite, at = Date.now()): WriteOutcome {
  const text = normalise(write.text);
  if (text === '') return { ok: false, reason: 'the "text" field is empty' };
  if (text.length > MAX_ENTRY_CHARS) {
    return { ok: false, reason: `that is too long to keep (${text.length} characters, limit ${MAX_ENTRY_CHARS}); write one short sentence` };
  }

  let base = memory;
  let replaced: Entry | undefined;
  if (write.replaces !== undefined) {
    const found = findEntry(memory, write.replaces);
    if ('error' in found) return { ok: false, reason: found.error };
    replaced = found;
    base = removeEntry(memory, found);
  }

  const next = write.kind === 'fact' ? remember(base, text, at) : prefer(base, text, write.kind === 'like');
  const kept = new Set(entries(next).map((e) => `${e.kind}:${e.text.toLowerCase()}`));
  // Only what the budgets pushed out: a preference that changed sides was moved, not lost.
  const dropped = entries(base)
    .filter((e) => !kept.has(`${e.kind}:${e.text.toLowerCase()}`) && e.text.toLowerCase() !== text.toLowerCase())
    .map((e) => e.text);
  const entry = entries(next).find((e) => e.kind === write.kind && e.text.toLowerCase() === text.toLowerCase())
    ?? { id: entryId(write.kind, text), kind: write.kind, text };
  return { ok: true, memory: next, entry, ...(replaced ? { replaced } : {}), dropped };
}

/** Removes exactly the entry with this id, or says why it cannot. */
export function forgetEntry(memory: Memory, id: string): { ok: true; memory: Memory; entry: Entry } | { ok: false; reason: string } {
  const found = findEntry(memory, id);
  if ('error' in found) return { ok: false, reason: found.error };
  return { ok: true, memory: removeEntry(memory, found), entry: found };
}

/** How full the store an entry of this kind lives in is, as a whole percentage. */
export function fullness(memory: Memory, kind: EntryKind): number {
  const used = kind === 'fact'
    ? factTokens(memory.facts) / FACT_BUDGET
    : memory.relationship[kind === 'like' ? 'likes' : 'dislikes'].length / MAX_PREFERENCES;
  return Math.min(100, Math.round(used * 100));
}

/**
 * The facts and preferences that go into her snapshot, inside their budgets: the relationship
 * within `RELATIONSHIP_BUDGET`, the facts within `FACT_BUDGET`, the newest kept when either is
 * over (a file from an older build can be).
 */
export function snapshotEntries(memory: Memory): { name?: string; entries: Entry[] } {
  const all = entries(memory);
  const prefs: Entry[] = [];
  let spent = 0;
  for (const e of all.filter((x) => x.kind !== 'fact')) {
    const cost = estimateTokens(e.text) + 4;
    if (spent + cost > RELATIONSHIP_BUDGET) continue;
    prefs.push(e);
    spent += cost;
  }
  const newest = [...memory.facts].sort((a, b) => b.at - a.at);
  const facts: Fact[] = [];
  for (const f of newest) {
    if (factTokens([...facts, f]) > FACT_BUDGET) break;
    facts.push(f);
  }
  const keep = new Set(facts.map((f) => f.text));
  const name = memory.relationship.name?.trim();
  return {
    ...(name ? { name } : {}),
    entries: [...all.filter((e) => e.kind === 'fact' && keep.has(e.text)), ...prefs],
  };
}

// ---------------------------------------------------------------------------
// The searchable past (NAV-171)
// ---------------------------------------------------------------------------

/** A finished session's transcript, kept so `recall` can find it. Decays like an episode. */
export interface SessionLog {
  /** Starts with `SESSION_PREFIX`, which is how the viewer's one forget button tells it apart. */
  id: string;
  at: number;
  lines: string[];
  usedAt?: number;
  uses: number;
}

export const SESSION_PREFIX = 's-';
/** A session longer than this keeps its last lines: what it ended up being about. */
export const MAX_SESSION_LINES = 400;
export const MAX_LINE_CHARS = 400;
/** What one `recall` may return: whatever the snapshot's two stores leave of the total. */
export const RECALL_BUDGET = TOTAL_BUDGET - RELATIONSHIP_BUDGET - FACT_BUDGET;

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

export function newSession(lines: readonly string[], at = Date.now()): SessionLog | null {
  const kept = lines.map((l) => clip(normalise(l), MAX_LINE_CHARS)).filter((l) => l !== '').slice(-MAX_SESSION_LINES);
  if (kept.length === 0) return null;
  return { id: `${SESSION_PREFIX}${newId(at)}`, at, lines: kept, uses: 0 };
}

/** Sessions nothing has looked at in `DECAY_MS` go, as episodes do. */
export function decaySessions(sessions: readonly SessionLog[], now = Date.now()): SessionLog[] {
  return sessions.filter((s) => now - (s.usedAt ?? s.at) < DECAY_MS);
}

export function coerceSession(stored: unknown): SessionLog | null {
  if (stored === null || typeof stored !== 'object') return null;
  const raw = stored as Partial<SessionLog>;
  if (typeof raw.id !== 'string' || !raw.id.startsWith(SESSION_PREFIX) || typeof raw.at !== 'number') return null;
  const lines = Array.isArray(raw.lines) ? raw.lines.filter((l): l is string => typeof l === 'string' && l !== '') : [];
  return {
    id: raw.id,
    at: raw.at,
    lines,
    uses: typeof raw.uses === 'number' ? raw.uses : 0,
    ...(typeof raw.usedAt === 'number' ? { usedAt: raw.usedAt } : {}),
  };
}

/** A kept session as the memory viewer lists it: when, and how it opened. */
export interface SessionView {
  id: string;
  at: number;
  text: string;
}

/** What `memory:get` answers: the stores, and the kept sessions beside them. */
export type MemoryView = Memory & { sessions?: SessionView[] };

export function sessionView(s: SessionLog): SessionView {
  const first = s.lines.find((l) => l.startsWith('User: ')) ?? s.lines[0] ?? '';
  return { id: s.id, at: s.at, text: `${clip(first.replace(/^User: /, ''), 120)} (${s.lines.length} lines)` };
}

export interface PastFound {
  /** Dated, best first, inside `RECALL_BUDGET`. Empty when nothing matches. */
  lines: string[];
  episodes: string[];
  sessions: string[];
}

/**
 * The best few things in the past for a query: session summaries, and single lines of session
 * transcripts, ranked together by the same keyword-and-recency score. A transcript is searched a
 * line at a time so what comes back is the part that matched, not the whole conversation.
 */
export function searchPast(
  episodes: readonly Episode[],
  sessions: readonly SessionLog[],
  query: string,
  now = Date.now(),
  budget = RECALL_BUDGET,
): PastFound {
  const terms = keywords(query);
  const found: PastFound = { lines: [], episodes: [], sessions: [] };
  if (terms.size === 0) return found;

  type Hit = { value: number; at: number; text: string; from: 'episodes' | 'sessions'; id: string };
  const hits: Hit[] = [];
  for (const e of episodes) {
    const value = score(e, terms, now);
    if (value > 0) hits.push({ value, at: e.at, text: e.text, from: 'episodes', id: e.id });
  }
  for (const s of sessions) {
    let best: Hit | undefined;
    for (const line of s.lines) {
      const value = score({ tags: [...keywords(line)], at: s.at }, terms, now);
      if (value > (best?.value ?? 0)) best = { value, at: s.at, text: line, from: 'sessions', id: s.id };
    }
    if (best) hits.push(best);
  }
  hits.sort((a, b) => b.value - a.value || b.at - a.at);

  let tokens = 0;
  for (const hit of hits.slice(0, MAX_EPISODES)) {
    const line = `- (${new Date(hit.at).toISOString().slice(0, 10)}) ${clip(hit.text, 240)}`;
    const cost = estimateTokens(line);
    if (tokens + cost > budget) break;
    tokens += cost;
    found.lines.push(line);
    found[hit.from].push(hit.id);
  }
  return found;
}

/**
 * Reads a stored file back, dropping anything that no longer looks like memory.
 *
 * Same rule as `coerceState` and `coerce`: a file written by an older build should degrade to
 * something usable rather than propagate a shape the rest of the app will misread.
 */
export function coerceMemory(stored: unknown): Memory {
  if (stored === null || typeof stored !== 'object') return structuredClone(EMPTY);
  const raw = stored as Partial<Record<keyof Memory, unknown>>;

  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

  const rel = (raw.relationship ?? {}) as Partial<Relationship>;
  const name = typeof rel.name === 'string' ? rel.name : undefined;

  return {
    relationship: {
      likes: list(rel.likes).map(str).filter((s) => s !== '').slice(0, MAX_PREFERENCES),
      dislikes: list(rel.dislikes).map(str).filter((s) => s !== '').slice(0, MAX_PREFERENCES),
      ...(name === undefined ? {} : { name }),
    },
    facts: list(raw.facts)
      .map((f) => f as Partial<Fact>)
      .filter((f) => typeof f.text === 'string' && f.text !== '')
      .map((f) => ({ id: str(f.id) || newId(), text: str(f.text), at: num(f.at) })),
    episodes: list(raw.episodes)
      .map((e) => e as Partial<Episode>)
      .filter((e) => typeof e.text === 'string' && e.text !== '')
      .map((e) => ({
        id: str(e.id) || newId(),
        text: str(e.text),
        at: num(e.at),
        tags: list(e.tags).map(str).filter((s) => s !== ''),
        uses: num(e.uses),
        ...(typeof e.usedAt === 'number' ? { usedAt: e.usedAt } : {}),
      })),
  };
}
