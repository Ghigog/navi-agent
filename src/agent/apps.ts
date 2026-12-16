/**
 * Opening and quitting apps, when they ask.
 *
 * Two flat tools rather than one with an action switch: NAV-173 measured that a small model
 * almost never calls a tool whose first argument picks what it does. They sit outside
 * `merged-tools.ts`'s ten for the same reason the goal tools do: they route to no old tool.
 *
 * Every call goes through the gate, so the kill switch stops it and the audit log records it.
 * The policy lets both through without a card (`shared/policy.ts`, APP_ACTIONS): they asked for
 * it, opening changes nothing inside an app, and a quit is the app's own quit, which asks about
 * unsaved work itself.
 *
 * Runs on the desktop (ADR 0002 § 5): core offers the schemas, `main/tool-host.ts` runs them, and
 * `main/apps.ts` is the Mac half.
 */

import type { Action } from '../shared/policy.js';
import type { Tool, ToolResult } from './tools.js';
import type { RouteStep } from './show-me.js';

export const OPEN_APP = 'open_app';
/**
 * open_app's argument for a chat to click open once the app is in front. Named "chat" because the
 * name is what a small model goes by (12 December 2026, gemma4:e2b on "open my chat with Mum in
 * WhatsApp": "then_open" and "then_click" were filled in 0 of 8 runs each, "chat" in 8 of 8).
 */
export const THEN_OPEN = 'chat';

/** One item from a look: its id and what the look called it (`cell "Mum"`). */
export interface SeenItem {
  id: string;
  label: string;
  secure?: boolean;
  /** Read from the picture, not from the app: no element to press, and its box may span rows. */
  ocr?: boolean;
  /** Where its top and bottom edges are on screen, when known: which result is first, what is inside a field. */
  y?: number;
  bottom?: number;
}

/** Kinds that are never the thing to open: typing into these is not opening a chat. */
const NOT_OPENED = /^(window title|text field|search field|secure text field|menu|dock icon|status icon)$/;

const fold = (t: string): string => t.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** The label with what comes before its first letter or digit taken off: "❤️ My Love Nora" is "my love nicole". */
const head = (t: string): string => t.replace(/^[^\p{L}\p{N}]+/u, '');

/**
 * The one item in a window that shows `words`, best level first:
 * 1. its whole text is the words;
 * 2. its text starts with them, as a chat row does ("Paul Growcoot — Your message, …" in WhatsApp,
 *    16 December 2026), so a message that only mentions the name further in is not taken for it;
 * 3. its text holds the words whole anywhere.
 * Two or more at the best level is a guess, so none is picked.
 */
export function pickItem(items: readonly SeenItem[], words: string, opts: { rowsOnly?: boolean; shortest?: 'any' | 'clear' } = {}): { id: string } | { several: string[] } | null {
  const want = head(fold(words));
  if (want === '') return null;
  const seen = items.flatMap((item) => {
    // Text read off the picture (16 Dec 2026): Slack's search results came as one block of several
    // rows, "Nora Alves Active Nora Alves Clara, Nora Alves …", and a press there
    // lands on whichever row is under its middle.
    if (item.secure || item.ocr) return [];
    const m = /^(.*?) "(.*)"$/s.exec(item.label);
    if (!m || NOT_OPENED.test(m[1]!)) return [];
    return [{ id: item.id, text: head(fold(m[2]!)) }];
  });
  const escaped = want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const starts = new RegExp(`^${escaped}($|[^\\p{L}\\p{N}])`, 'u');
  const whole = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u');
  const levels = [seen.filter((i) => i.text === want), seen.filter((i) => starts.test(i.text))];
  // In a search's results the name inside other text is another row's (Slack, 16 Dec 2026: "Search
  // for: Nobody Atall in: …", and its recent list read as one text, "Fred, Nora Alves Marcelo
  // Gallegos, Direct Message"), so only the first two levels count there.
  if (!opts.rowsOnly) levels.push(seen.filter((i) => whole.test(i.text)));
  for (const level of levels) {
    if (level.length === 1) return { id: level[0]!.id };
    // Where the window's title will say which chat opened, the row with least else in it is tried
    // first: Slack lists "Nora Alves Active Nora Alves" (her 1:1) above "Nora Alves,
    // Pablo Pons, …" (a group), 16 Dec 2026. The title check catches a wrong one.
    if (level.length > 1 && opts.shortest) {
      const sorted = [...level].sort((x, y) => x.text.length - y.text.length);
      // 'clear': much shorter than the next, as a 1:1 is beside groups with the same person in
      // them; two people who share a first name are not that, and are asked about.
      const [a, b] = [sorted[0]!.text.length, sorted[1]!.text.length];
      if (opts.shortest === 'any' ? a < b : a <= b * CLEAR_SHORTER) return { id: sorted[0]!.id };
    }
    if (level.length > 1) return { several: level.map((i) => i.id) };
  }
  return null;
}

/** How much shorter the row with least else in it must be than the next to be taken without asking. */
export const CLEAR_SHORTER = 0.7;

/** How long the card asking which one waits for a tap before no answer counts. */
/** The most rows a which-one card offers. */
export const MAX_CHOICES = 4;
/** How long a jump-to box is given to open after its key. */
export const JUMP_WAIT_MS = 500;
export const CHOICE_WAIT_MS = 30_000;

/** What the open-chat chain needs from the desktop: a look, a click by id, typing, and what an id was. */
export interface ChatChainDeps {
  look(args: Record<string, unknown>): Promise<ToolResult>;
  click(id: string): Promise<ToolResult>;
  /** Types into the field with this id (clicked first), then Return when `submit`. Without it there is no search. */
  type?(id: string, text: string, submit?: boolean): Promise<ToolResult>;
  item(id: string): SeenItem | null;
  wait(ms: number): Promise<void>;
  log?(line: string): void;
  /** Her Courage now. Absent: middle. */
  courage?(): CourageTier;
  /** She flies to an item and points at it. */
  point?(id: string): Promise<void>;
  /**
   * Asks them which one, on a card beside her (Nico, 16 Dec 2026: her model did not put the
   * question into words): the index they picked, 'none' for none of these, or null for no answer.
   */
  choose?(question: string, options: readonly string[], waitMs: number): Promise<number | 'none' | null>;
  /** What worked before for these words in this app, as the item's text (step 2 of the plan). */
  remembered?(app: string, words: string): string | null;
  /** Keeps what worked, or forgets it (`text` null) when it led somewhere else. */
  remember?(app: string, words: string, text: string | null): void;
  /**
   * A key combo pressed in the app, with no card: asking for the chat is the permission for the
   * chain's own keys (Nico, 16 Dec 2026). An error when the app is not in front or focus is secure.
   */
  shortcut?(combo: string): Promise<ToolResult>;
  /** Types where the keyboard focus is, in the app, with the same refusals. */
  typeFocused?(text: string): Promise<ToolResult>;
  /**
   * The app's own command for going to a conversation by name, read from its menus (Slack's
   * "Jump to…", 16 Dec 2026), pressed there or by its key: null when its menus have none.
   */
  jump?(): Promise<ToolResult | null>;
  /** What has keyboard focus now, as its name; null when nothing does. */
  focused?(): Promise<string | null>;
  /** The route they showed her for this app ("show me"), tried first: her tools' steps. */
  route?(): readonly RouteStep[] | null;
}

/** What a chain run is told besides the app and the words. */
export interface ChatChainOptions {
  /** The item's text to press when a look shows it: their answer to a choice. */
  prefer?: string;
  /** Called when a step stops on a choice it will not make alone. */
  onChoice?(choice: ChatChoice): void;
}

/** Down presses she tries in a list before going to the mouse. */
export const MAX_ARROWS = 6;
/** How long a card she asked on takes to go, so a click after it lands on the app (trial 15). */
export const CARD_GONE_MS = 2600;

const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];

/** How sure she is she has the right thing (emotions.md: Courage), as a chain uses it. */
export type CourageTier = 'high' | 'middle' | 'low';

/** A step that found more than one candidate and pressed none: what was shown, for asking. */
export interface ChatChoice {
  app: string;
  words: string;
  /** Each candidate's text, as the look read it. */
  options: string[];
  /** Her best guess among them: the one with least else in it. */
  best: string;
  /** What no answer means (Nico, 15 Dec 2026): middle Courage, her guess; low, nothing. */
  silence: 'guess' | 'leave';
}

/** How many items the chain's look keeps: a chat list's rows sit among the open chat's messages. */
export const CHAT_LOOK_LIMIT = 25;
/**
 * How deep the chain reads the window. Twelve, her own looks' depth, stops above Slack's lists:
 * its search results are pressable rows (16 Dec 2026 dump) that her look never listed, so only the
 * picture's text of them came through.
 */
export const CHAT_LOOK_DEPTH = 30;

const seenIn = (look: ToolResult, item: (id: string) => SeenItem | null): SeenItem[] =>
  [...look.content.matchAll(/^e\d+(?= )/gm)].flatMap(([id]) => {
    const it = item(id);
    return it ? [it] : [];
  });

/** The item nearest below `field`, by top edge: a search's first result. Undefined without positions. */
function firstBelow(items: readonly SeenItem[], field: SeenItem): SeenItem | undefined {
  if (field.y === undefined) return undefined;
  return items
    .filter((i) => i.y !== undefined && i.y > field.y! && i.id !== field.id && !i.label.startsWith('window title ') && !i.secure && !i.ocr)
    .sort((a, b) => a.y! - b.y!)[0];
}

/**
 * "Open my chat with Mum in WhatsApp" as code (Nico's plan, 16 December 2026): each step has a
 * check of its own, and a step whose check fails is done again, once. Only the end reaches her.
 *
 * 1. Find: a look at the app's window ranked by the name (all of it, not the forty nearest the
 *    pointer), and `pickItem`. Already open (the title or a control names it): done, no click.
 *    Not in view (a list scrolled away, 16 Dec 2026): the name is typed into the app's own search
 *    (its "Search" button opened first when it has one, as Slack's top bar does) and the look is
 *    taken again.
 * 2. Click it.
 * 3. Check, by what the screen shows and never by what was said: after the click the window shows
 *    something with the name in it that it did not show before (the chat's header, its call
 *    buttons, its title). If the title now names another chat, that is said and nothing more is
 *    clicked; if nothing changed, steps 1 to 3 run once more.
 *
 * A chain that ends without its check passing is an error: an honest miss, which costs her Power.
 * A dialog or sheet in front stops it: answering one is theirs.
 */
export async function openChatChain(deps: ChatChainDeps, app: string, words: string, opts: ChatChainOptions = {}): Promise<ToolResult> {
  const log = deps.log ?? ((): void => {});
  const want = head(fold(words));
  const escaped = want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const names = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u');
  const text = (label: string): string => head(fold(/^(.*?) "(.*)"$/s.exec(label)?.[2] ?? label));
  // A control that ends with the name is the open chat's own: "Start video call with Mum" in
  // WhatsApp, "Message Mum" in Slack. Never a message: those are text, and one may end "…call Mum".
  const ends = new RegExp(`[^\\p{L}\\p{N}]${escaped}$`, 'u');
  // Not a chat row: WhatsApp's end "…Received from Paul Growcoot" too (16 Dec 2026, real screen),
  // and a row starts with the name.
  const starts = new RegExp(`^${escaped}($|[^\\p{L}\\p{N}])`, 'u');
  const isTitle = (i: SeenItem): boolean => i.label.startsWith('window title ');
  // Or the window's title is the chat: Slack's is "Milo Costa de Abreu (DM) - acme - Slack" (16 Dec
  // 2026). Its first part must be the name and nothing else: "Fred, Nora Alves (DM)" is a group
  // chat with her in it, not hers.
  const titled = (i: SeenItem): boolean => {
    if (!isTitle(i)) return false;
    const first = text(i.label).split(/ [-\u2013\u2014|] /)[0]!.replace(/\s*\([^)]*\)\s*$/, '').trim();
    // Or the whole name the words begin, one person's ("Alejandro Pérez" for "Alejandro", trial
    // 19): a group's title lists more, after a comma.
    return first === want || (first.startsWith(`${want} `) && !first.includes(','));
  };
  // An app whose title names what is open (Slack: "Fred, Nora Alves (DM) - acme - Slack")
  // is judged by its title alone: a group chat's "Conversation details for Alex Espin,
  // Dana Pine" ends with the name too (16 Dec 2026). WhatsApp's title is only "WhatsApp".
  const appName = head(fold(app));
  const namesSomething = (items: readonly SeenItem[]): boolean =>
    items.some((i) => isTitle(i) && text(i.label).split(/ [-\u2013\u2014|] /)[0]!.trim() !== appName);
  const isOpen = (items: readonly SeenItem[]): SeenItem | undefined =>
    items.find(titled)
    ?? (namesSomething(items) ? undefined
      : items.find((i) => /^(button|text field|link)\b/.test(i.label) && ends.test(text(i.label)) && !starts.test(text(i.label))));
  const isSearch = (i: SeenItem): boolean => /^(text field|search field)\b/.test(i.label) && /search/i.test(i.label);
  // Slack's search is a button, "Search", that opens a box of its own, "Query" (16 Dec 2026).
  // Its label keeps the last query: "Search: Nobody Atall in:Adam Gray, …" (16 Dec 2026).
  const isSearchButton = (i: SeenItem): boolean => /^button\b/.test(i.label) && /^search($|:)/.test(text(i.label));
  const isQuery = (i: SeenItem): boolean => /^(text field|search field|element)\b/.test(i.label) && /search|query/i.test(i.label);
  const waiting = /has a dialog open in front|^A dialog is open in front/m;
  const look = { area: 'window', for: words, limit: CHAT_LOOK_LIMIT, depth: CHAT_LOOK_DEPTH };

  let lastSeen: ToolResult | null = null;
  // What a press came to, kept for next time: the item that opened the chat, or forgotten when
  // the one kept from before opened another.
  const kept = (verdict: ToolResult, label: string): ToolResult => {
    const pressed = text(label);
    if (verdict.settled) deps.remember?.(app, words, pressed);
    else if (verdict.isError && pressed === prefer) deps.remember?.(app, words, null);
    return verdict;
  };
  /**
   * After a press: a look, and what it shows. The chat (done), another chat (said, and nothing more
   * is pressed: a second try would land somewhere else again), or nothing new (null: once more).
   */
  const check = async (items: readonly SeenItem[], titles: ReadonlySet<string>, what: string): Promise<ToolResult | null> => {
    await deps.wait(400);
    const after = await deps.look(look);
    if (after.isError) { log(`check look failed: ${after.content}`); return null; }
    const had = new Set(items.map((i) => text(i.label)));
    const now = seenIn(after, deps.item);
    // A new title is the whole answer when there is one: it says which chat is open.
    const newTitle = now.find((i) => isTitle(i) && !titles.has(text(i.label)));
    const shown = isOpen(now) ?? (newTitle || namesSomething(now) ? undefined : now.find((i) => names.test(text(i.label)) && !had.has(text(i.label))));
    if (shown) {
      log(`checked: ${shown.label} is new`);
      return { content: `${app} shows the chat "${words}" now: ${shown.label} is on screen.`, settled: true };
    }
    // Another chat came up instead (Slack, 16 Dec 2026: the list moved under the click).
    const title = now.find(isTitle);
    if (title && !titles.has(text(title.label))) {
      log(`checked: the window changed to ${title.label}, not "${words}"`);
      return { content: `${what}, but ${app}'s window changed to ${title.label}, not the chat "${words}".`, isError: true };
    }
    log(`checked: nothing new with the name; trying once more. Seen after it:\n${after.content.split('\n').filter((l) => /^e\d+ /.test(l)).slice(0, 25).join('\n')}`);
    lastSeen = after;
    return null;
  };
  let clicked: string | null = null;
  let failed: { label: string; why: string } | null = null;
  let searchTries = 0;
  let jumped = false;
  let arrowed = false;
  const route = deps.route?.() ?? [];
  /**
   * The route they showed her, step by step, up to their row, which the look after it picks as
   * any search's rows are picked. True when it got that far; a step that fails ends it.
   */
  const replay = async (): Promise<boolean> => {
    log('following the route they showed');
    const ok = await follow();
    // A route that broke part way leaves what its keys opened: Escape closes it, so the next way
    // starts from the window as it was (trial 21: the jump key then closed the switcher instead).
    if (!ok && route.some((s) => s.tool === 'key') && deps.shortcut) await deps.shortcut('escape');
    return ok;
  };
  const follow = async (): Promise<boolean> => {
    for (const step of route) {
      if (step.tool === 'gap') continue;
      if (step.tool === 'press-name') return true;
      if (step.tool === 'key') {
        const k = deps.shortcut ? await deps.shortcut(step.combo) : { content: 'no keys', isError: true };
        if (k.isError) { log(`route: ${step.combo} failed: ${k.content}`); return false; }
        log(`route: pressed ${step.combo}`);
      } else if (step.tool === 'type-name') {
        const t = deps.typeFocused ? await deps.typeFocused(words) : { content: 'no typing', isError: true };
        if (t.isError) { log(`route: typing failed: ${t.content}`); return false; }
        log(`route: typed "${words}"`);
        jumped = true;
        searched = true;
        searchOpened = true;
      } else {
        const seenNow = await deps.look(look);
        const target = seenIn(seenNow, deps.item).find((i) => text(i.label) === head(fold(step.text)));
        if (!target) { log(`route: "${step.text}" is not on screen`); return false; }
        const c = await deps.click(target.id);
        if (c.isError) { log(`route: pressing "${step.text}" failed: ${c.content}`); return false; }
        log(`route: pressed ${target.label}`);
      }
      await deps.wait(JUMP_WAIT_MS);
    }
    return searched;
  };
  /** The app's jump command, then the name typed where it put the keyboard. True when both went. */
  const jumpTo = async (): Promise<boolean> => {
    jumped = true;
    const j = await deps.jump!().catch((e: unknown) => ({ content: String(e), isError: true }) as ToolResult);
    if (j === null) { log('no jump command in its menus'); return false; }
    if (j.isError) { log(`the jump command failed: ${j.content}`); return false; }
    log(j.content);
    await deps.wait(JUMP_WAIT_MS);
    const t = await deps.typeFocused!(words);
    if (t.isError) { log(`typing after the jump failed: ${t.content}`); return false; }
    log(`typed "${words}" where it put the keyboard`);
    searched = true;
    searchOpened = true;
    return true;
  };
  let searched = false;
  let searchOpened = false;
  let typedInto: SeenItem | null = null;
  const prefer = opts.prefer ? head(fold(opts.prefer)) : deps.remembered?.(app, words) ?? null;
  let returned = false;
  let clicks = 0;
  // Three looks: a window still drawing, then a search (four when the search had to be opened);
  // at most two clicks.
  for (let attempt = 0; attempt < (searchOpened ? 4 : 3) && clicks < 2; attempt++) {
    await deps.wait(attempt === 0 ? 600 : 1200);
    const before = await deps.look(look);
    if (before.isError) { log(`look failed: ${before.content}`); continue; }
    lastSeen = before;
    // A first-run sheet or a question in front (Messages, 16 Dec 2026): not ours to answer.
    if (waiting.test(before.content)) {
      log('the app is waiting on a dialog; nothing clicked');
      return { content: `${app} is waiting for an answer to what it shows in front, so nothing was clicked. ${before.content}`, isError: true };
    }
    const seen = seenIn(before, deps.item);
    // The window's own element says its title again; it is never the chat to click.
    const titles = new Set(seen.filter(isTitle).map((i) => text(i.label)));
    const items = seen.filter((i) => isTitle(i) || !titles.has(text(i.label)));
    // Keyboard first (Nico, 16 Dec 2026: "why didn't she use the keys?"): the app's own command
    // for going to a conversation, from its menus, unless the chat is open already.
    if (attempt === 0 && !isOpen(items) && route.length > 0 && await replay()) continue;
    if (attempt === 0 && !jumped && !isOpen(items) && deps.jump && deps.typeFocused && await jumpTo()) continue;
    const already = clicked === null ? isOpen(items) : undefined;
    if (already) {
      log(`checked: already open (${already.label})`);
      return { content: `${app} already shows the chat "${words}": ${already.label} is on screen.`, settled: true };
    }
    // Once the search is open, the name is typed before anything is picked: what it shows first is
    // a list of recent chats, not an answer (16 Dec 2026).
    // What was typed shows again inside the field (Slack's Query box holds a text of it, 16 Dec
    // 2026, and pressing that changes nothing): it is not a result.
    // Found again by its name, whatever it holds now: 'element "Search query — Nobody Atall"' is
    // 'element "Search query — Dana Pine"' once typed into.
    const fieldName = typedInto ? typedInto.label.replace(/ — [^"]*"$/, '').replace(/"$/, '') : '';
    const typedField = typedInto ? items.find((i) => i.label === `${fieldName}"` || i.label.startsWith(`${fieldName} — `))
      // After the jump key: the field that holds what was typed.
      : jumped && searched ? items.find((i) => /^(text field|search field|combo box|combobox|element)\b/.test(i.label) && text(i.label).includes(want)) : undefined;
    const inField = (i: SeenItem): boolean => typedField?.y !== undefined && typedField.bottom !== undefined && i.y !== undefined
      && i.y >= typedField.y - 2 && i.y <= typedField.bottom + 2;
    const results = typedField ? items.filter((i) => i !== typedField && !inField(i)) : items;
    // Sure of herself, she takes the row with least else in it; otherwise two are a question.
    const tier = deps.courage?.() ?? 'middle';
    const preferred = prefer ? results.find((i) => text(i.label) === prefer && !i.label.startsWith('window title ')) : undefined;
    const pick = preferred ? { id: preferred.id }
      : searchOpened && !searched ? null : pickItem(results, words, { rowsOnly: searched || namesSomething(items), ...(namesSomething(items) ? { shortest: tier === 'high' ? 'any' : 'clear' } : {}) });
    if (pick === null) {
      log(`nothing shows "${words}" (${items.length} items)`);
      // A search button first: Slack has one at the top whose results are one row a chat, "Nora
      // Alves, Direct Message" (16 Dec 2026), and a field beside the list that only narrows it.
      // The look is ranked by the name, so the search may be left out of it (Slack, 16 Dec 2026:
      // its top "Search" was not among the 25): a look for "search" finds it.
      let pool = items;
      if (!searched && deps.type && !items.some(searchOpened ? isQuery : (i) => isSearchButton(i) || isSearch(i))) {
        const more = await deps.look({ ...look, for: searchOpened ? 'search query' : 'search' });
        if (!more.isError) pool = seenIn(more, deps.item);
      }
      // A search box left open (by an earlier job, 16 Dec 2026) is typed into like the window's own.
      const field = searched || !deps.type ? undefined : (searchOpened ? pool.find(isQuery) : pool.find(isSearch) ?? pool.find(isQuery));
      if (field) {
        searched = true;
        log(`typing "${words}" into ${field.label}`);
        const typed = await deps.type!(field.id, words);
        if (typed.isError) { log(`typing failed: ${typed.content}`); continue; }
        // The window's own search field, not a search box of its own (where the first row is
        // "Search for: …"): Return may open the first result (Nico, 16 Dec 2026), once a look
        // shows that the first result is the chat.
        typedInto = field;
        continue;
      }
      const button = searched || searchOpened || searchTries >= 2 || !deps.type ? undefined : pool.find(isSearchButton);
      if (button) {
        searchOpened = true;
        searchTries++;
        log(`opening the search: ${button.label}`);
        const opened = await deps.click(button.id);
        // Not opened (16 Dec 2026: "what was there changed before you clicked"): the next look tries it again, once.
        if (opened.isError) { log(`opening the search failed: ${opened.content}`); searchOpened = false; }
        continue;
      }
      // The search button would not open (trial 14, 16 Dec 2026): the app's own "jump to" key,
      // Cmd+K, as a person would (Nico, 16 Dec 2026). Only where a search button was there, so an
      // app with no such box gets no key it might take for something else.
      if (!searched && !jumped && searchTries > 0 && deps.shortcut && deps.typeFocused) {
        log('the search did not open');
        if (!(deps.jump && await jumpTo())) {
          jumped = true;
          log('pressing cmd+k');
          const k = await deps.shortcut('cmd+k');
          if (k.isError) { log(`cmd+k failed: ${k.content}`); continue; }
          await deps.wait(JUMP_WAIT_MS);
          const t = await deps.typeFocused(words);
          if (t.isError) { log(`typing after cmd+k failed: ${t.content}`); continue; }
          log(`typed "${words}" where cmd+k put the keyboard`);
          searched = true;
          searchOpened = true;
        }
      }
      continue;
    }
    // More than one (16 Dec 2026: Nora's name on four group chats in Slack's list). What worked
    // before, or their answer, settles it; else her Courage does (Nico, 16 Dec 2026): high, her
    // best guess, which the check after the press judges; otherwise she points and asks.
    let chosen: string | null = null;
    if ('several' in pick) {
      // The rows with least else in them first (a 1:1 before a group that has the name too,
      // Slack 16 Dec 2026), one of each text, at most four: a card a person can read.
      const seenText = new Set<string>();
      const options = pick.several.map((id) => results.find((i) => i.id === id)!).filter(Boolean)
        .sort((a, b) => text(a.label).length - text(b.label).length)
        // The same row twice, once with a state after it: "Name" and "Name (active)" (Slack, trial 16).
        .filter((o) => { const t = text(o.label).replace(/\s*\([^()]*\)$/, ''); if (seenText.has(t)) return false; seenText.add(t); return true; })
        .slice(0, MAX_CHOICES);
      const known = prefer ? options.find((i) => text(i.label) === prefer) : undefined;
      const best = [...options].sort((a, b) => text(a.label).length - text(b.label).length)[0]!;
      // The 1:1 before groups that have the same person in them (Nico, 16 Dec 2026): when every
      // other row starts with the shortest one and goes on with more people, it is that person.
      const one = text(options[0]!.label).replace(/\s*\([^()]*\)$/, '');
      // Only when that text is one item: Slack shows the name alone inside each group's row too
      // (trial 18), and which row such an item is in is not seen.
      const alone = pick.several.filter((id) => text(results.find((i) => i.id === id)?.label ?? '').replace(/\s*\([^()]*\)$/, '') === one).length === 1;
      const groupsOfOne = alone && options.length > 1 && options.slice(1).every((o) => text(o.label).startsWith(`${one}, `));
      if (options.length === 1 || groupsOfOne) {
        log(`several show "${words}"; ${options.length === 1 ? 'all the same row' : 'the rest are groups with the same person'}; taking ${options[0]!.label}`);
        chosen = options[0]!.id;
      } else if (known) {
        log(`several show "${words}"; taking ${known.label}, as before or as told`);
        chosen = known.id;
      } else if (tier === 'high') {
        log(`several show "${words}"; Courage is high, so guessing ${best.label}`);
        chosen = best.id;
      } else {
        log(`several show "${words}": ${pick.several.join(', ')}; Courage is ${tier}, so asking`);
        for (const o of options) await deps.point?.(o.id).catch(() => {});
        if (deps.choose) {
          const shown = options.map((o) => /^.*? "(.*)"$/s.exec(o.label)?.[1] ?? o.label);
          const at = await deps.choose(`Which ${words}?`, shown, CHOICE_WAIT_MS).catch(() => null);
          if (typeof at === 'number' && options[at]) {
            log(`they chose ${options[at].label}`);
            chosen = options[at].id;
            // The card is over the app until it goes: a click before that lands on her (trial 15).
            await deps.wait(CARD_GONE_MS);
          } else if (at === 'none') {
            log('they said none of these; nothing is pressed');
            return { content: `${COUNT[options.length] ?? options.length} rows in ${app} show "${words}". They were asked which, and said none of these, so none was pressed.` };
          } else if (tier === 'middle') {
            // No answer: at middle Courage her guess stands (Nico, 15 Dec 2026).
            log(`no choice made; Courage is middle, so guessing ${best.label}`);
            chosen = best.id;
          } else {
            log('no choice made; Courage is low, so nothing is pressed');
            return { content: `${COUNT[options.length] ?? options.length} rows in ${app} show "${words}": ${options.map((o) => `${o.id} ${JSON.stringify(/^.*? "(.*)"$/s.exec(o.label)?.[1] ?? o.label)}`).join(', ')}. They were asked which, and none was chosen, so none was pressed.`, isError: true };
          }
        }
      }
      if (chosen === null) {
        opts.onChoice?.({ app, words, options: options.map((o) => text(o.label)), best: text(best.label), silence: tier === 'low' ? 'leave' : 'guess' });
        const listed = options.map((o) => `${o.id} ${JSON.stringify(/^.*? "(.*)"$/s.exec(o.label)?.[1] ?? o.label)}`).join(', ');
        return { content: `${COUNT[options.length] ?? options.length} rows in ${app} show "${words}": ${listed}. None was pressed.` };
      }
    }
    const pickedId = chosen ?? (pick as { id: string }).id;
    const label = items.find((i) => i.id === pickedId)?.label ?? pickedId;
    // Return, as a person ends a search, when the first result under the field is the one picked;
    // the field is found again in this look, so Return goes where the name was typed.
    // It now holds the name too: 'text field "Search query"' reads 'text field "Search query — Nora Alves"'.
    const field = typedField;
    const first = field ? firstBelow(results, field) : undefined;
    if (field && first && first.id === pickedId && (typedInto ? deps.type : deps.shortcut) && !returned) {
      returned = true;
      log(`the first result is ${label}; pressing Return in ${field.label}`);
      clicks++;
      const out = typedInto ? await deps.type!(field.id, words, true) : await deps.shortcut!('return');
      if (out.isError) { log(`Return failed: ${out.content}`); continue; }
      clicked = `Return on ${label}`;
      const verdict = await check(items, titles, `Return was pressed on ${label}`);
      if (verdict) return kept(verdict, label);
      continue;
    }
    // Arrows after the jump: down until what has focus is the row picked, then Return, each key
    // checked by what has focus; the mouse only when focus does not move or never gets there.
    if (jumped && searched && !returned && !arrowed && deps.focused && deps.shortcut) {
      arrowed = true;
      const want = text(label);
      let last = await deps.focused().catch(() => null);
      for (let n = 0; n < MAX_ARROWS; n++) {
        const k = await deps.shortcut('down');
        if (k.isError) { log(`down failed: ${k.content}`); break; }
        const now = await deps.focused().catch(() => null);
        if (now === null || now === last) { log(`down ${n + 1}: focus did not move${now ? ` from "${now}"` : ''}; the mouse instead`); break; }
        last = now;
        log(`down ${n + 1}: focus on "${now}"`);
        if (head(fold(now)) === want) {
          returned = true;
          clicks++;
          const r = await deps.shortcut('return');
          if (r.isError) { log(`Return failed: ${r.content}`); break; }
          clicked = `Return on ${label}`;
          const verdict = await check(items, titles, `Return was pressed on ${label}`);
          if (verdict) return kept(verdict, label);
          break;
        }
      }
      if (returned) continue;
    }
    if (field && first && first.id !== pickedId) log(`the first result is ${first.label}, not the chat; pressing ${label} instead`);
    log(`clicking ${pickedId} ${label}`);
    clicks++;
    const out = await deps.click(pickedId);
    if (out.isError) { log(`click failed: ${out.content}`); failed = { label, why: out.content }; continue; }
    clicked = label;
    const verdict = await check(items, titles, `${label} was clicked`);
    if (verdict) return kept(verdict, label);
  }
  if (clicked !== null) {
    return { content: `${clicked} was clicked, but ${app}'s window showed nothing new with "${words}" in it after, so the chat did not open.`, isError: true };
  }
  if (failed !== null) {
    return { content: `${failed.label} was found in ${app}'s window, but clicking it did not go through: ${failed.why}`, isError: true };
  }
  return { content: `Nothing in ${app}'s window showed "${words}"${searched ? ', even after searching for it' : ''}, so nothing was clicked.${lastSeen ? ` ${lastSeen.content}` : ''}`, isError: true };
}

/** Named close_app, not quit_app (owner, 10 Dec 2026): on gemma4:e2b "close the discord app" went to close_window 2/2 under every description, and a tool's name outweighs its description. It still quits, as Cmd-Q does. */
export const QUIT_APP = 'close_app';
export const MINIMIZE_WINDOW = 'minimize_window';
export const MAXIMIZE_WINDOW = 'maximize_window';
export const CLOSE_WINDOW = 'close_window';
export const SWITCH_TO_WINDOW = 'switch_to_window';
export const WINDOW_TOOLS: readonly string[] = [MINIMIZE_WINDOW, MAXIMIZE_WINDOW, CLOSE_WINDOW, SWITCH_TO_WINDOW];
export const APP_TOOLS: readonly string[] = [OPEN_APP, QUIT_APP, ...WINDOW_TOOLS];
/**
 * Which apps are open, when she wants to know (10 December 2026). It used to ride along with every
 * message, and with nothing else concrete in front of her she talked about it: every new session
 * opened with "are you using Discord?". Now it is something she looks up, like the screen.
 */
export const LIST_OPEN_APPS = 'list_open_apps';

/**
 * What a window tool does to the window. Maximize is full screen, as the green button does. Front
 * brings that one window forward (un-minimizing it if it was down), so whatever comes next, typing
 * or pasting, lands in it.
 */
export type WindowAction = 'minimize' | 'maximize' | 'close' | 'front';
const ACTION_OF: Record<string, WindowAction> = {
  [MINIMIZE_WINDOW]: 'minimize',
  [MAXIMIZE_WINDOW]: 'maximize',
  [CLOSE_WINDOW]: 'close',
  [SWITCH_TO_WINDOW]: 'front',
};

/**
 * What an attempt came to. `name` is the app's real name, which is what she says back. `was` says
 * what opening actually did when it was more or less than a launch: a new window, or only bringing
 * an app that was already open to the front.
 */
export type AppOutcome =
  /** `running`: after closing its last window the app was seen still running (Discord does). */
  | { ok: true; name: string; was?: 'new-window' | 'already-open'; count?: number; running?: boolean }
  /** `idle`: nothing was wrong, there was only nothing to do (no window, or all already minimized). */
  | { ok: false; reason: string; idle?: true };

/** What she is told, in words that leave no room to claim a window that was never made. */
export function openedText(out: { name: string; was?: 'new-window' | 'already-open' }): string {
  if (out.was === 'new-window') return `A new ${out.name} window is open.`;
  if (out.was === 'already-open') return `${out.name} was already open, so it was brought to the front. No new window was made.`;
  return `${out.name} is open.`;
}

/**
 * Where on the screen she is about to act (the app's Dock icon, a window's button), so she can fly
 * there first. Awaited: she arrives, then it happens. Never rejects.
 */
export type Approach = (spot: { x: number; y: number }) => Promise<void>;

export interface AppPort {
  open(said: string, approach?: Approach): Promise<AppOutcome>;
  quit(said: string, approach?: Approach): Promise<AppOutcome>;
  /**
   * One window of the app: the main one, else the first she can see. `title` picks among several;
   * `all` takes every one (minimize and close only). `count` in the outcome says how many.
   */
  window(said: string, action: WindowAction, approach?: Approach, title?: string, all?: boolean): Promise<AppOutcome>;
  /** The apps open now, by name, for her to see before she acts. Empty when that cannot be told. */
  openApps?(): Promise<string[]>;
}

/** The part of `main/gate.ts`'s `Gate` these need, duck-typed as in `agent/ui.ts`. */
export interface AppGate {
  attempt(action: Action): Promise<{ proceed: boolean; decision: { reason: string } }>;
}

export interface AppToolsDeps {
  port: AppPort;
  gate: AppGate;
  /** Flies her to a spot. Without it she acts from wherever she is. */
  approach?: Approach;
  /**
   * Awaited once the gate has said yes, before anything happens: what she said she is about to
   * do is heard before she does it. Never rejects.
   */
  before?(): Promise<void>;
  /**
   * Clicks the chat that shows `words` in the app's window, once the app is in front: what she is
   * told after the open. Without it a chat is not clicked and the open is all that happens.
   */
  openChat?(app: string, words: string): Promise<ToolResult>;
}

/** What she is told after a window action. */
export function windowText(action: WindowAction, name: string, count = 1): string {
  const which = count === 1 ? `The ${name} window is` : `All ${count} ${name} windows are`;
  if (action === 'minimize') return `${which} minimized.`;
  if (action === 'maximize') return `${which} full screen.`;
  if (action === 'front') return `The ${name} window is in front now.`;
  const asked = count === 1 ? `The ${name} window was` : `All ${count} ${name} windows were`;
  return `${asked} asked to close. If one has unsaved work it will ask them first.`;
}

const nameArg = { type: 'string', description: 'The app, as they called it, e.g. "Spotify".' };
/** The same field on a tool that takes a set: one app, several, or every open one. */
const setArg = { type: 'string', description: 'The app, e.g. "Spotify". Several: "Terminal, Notes". Every open app: "all".' };

/**
 * What her `name` argument stands for: the apps she listed, or every open one. This reads her own
 * tool call, never what the user typed: "all" is a value the schema gives her, like an enum.
 *
 * The point of taking a set (8 December 2026): with one app per call, "close all my windows" was a
 * plan of one call per app, and `gemma4:e4b` answered "I can only close the windows for one
 * application at a time". Now one, several, all and all-but-one are the same call.
 */
export function targetsOf(said: string): string[] | 'all' {
  const parts = said.split(',').map((p) => p.trim()).filter((p) => p !== '');
  return parts.some((p) => /^(all|everything)$/i.test(p)) ? 'all' : parts;
}

/** Never quit as part of "all": the Finder is the desktop itself, and macOS starts it again. */
const KEPT_WHEN_QUITTING_ALL: readonly string[] = ['Finder'];

type Verb = WindowAction | 'open' | 'quit';
const DID: Record<Verb, string> = { minimize: 'Minimized', maximize: 'Made full screen', close: 'Asked to close', front: 'Brought to the front', open: 'Opened', quit: 'Asked to quit' };
const TO: Record<Verb, string> = { minimize: 'minimize', maximize: 'make full screen', close: 'close', front: 'bring to the front', open: 'open', quit: 'quit' };

/** What she is told after acting on a set: each app it worked for, then each it did not and why. */
export function setText(verb: Verb, done: ReadonlyArray<{ name: string; count?: number }>, failed: ReadonlyArray<{ name: string; reason: string }>): string {
  const windows = verb === 'minimize' || verb === 'maximize' || verb === 'close';
  const each = done.map((d) => (windows ? `${d.name} (${d.count ?? 1} window${(d.count ?? 1) === 1 ? '' : 's'})` : d.name));
  const parts: string[] = [];
  if (each.length > 0) parts.push(`${DID[verb]}: ${each.join(', ')}.`);
  if (each.length > 0 && (verb === 'close' || verb === 'quit')) parts.push('If one has unsaved work it will ask them first.');
  if (failed.length > 0) parts.push(`Could not ${TO[verb]}: ${failed.map((f) => `${f.name} (${f.reason.replace(/[.\s]+$/, '')})`).join('; ')}.`);
  return parts.join(' ');
}

export function createAppTools(deps: AppToolsDeps): Tool[] {
  const run = async (tool: string, args: Record<string, unknown>): Promise<ToolResult> => {
    const said = typeof args['name'] === 'string' ? args['name'].trim() : '';
    // "All" with no app named is every app. On gemma4:e2b (8 December 2026) "close all my windows"
    // came as {all: true} with no name, every time, and never as name "all": so that is taken too.
    // Window tools only: close_app has no `all`, and on gemma4:e2b (10 Dec 2026) "minimize
    // everything" once came as close_app{all: true}, which this used to turn into quitting every app.
    if (said === '' && args['all'] === true && (tool === MINIMIZE_WINDOW || tool === CLOSE_WINDOW)) return runSet(tool, 'all');
    if (said === '') return { content: 'the "name" field is missing', isError: true };

    const targets = targetsOf(said);
    if (targets === 'all' || targets.length > 1) return runSet(tool, targets);

    const gated = await deps.gate.attempt({ name: tool, detail: said, args: { name: said } });
    if (!gated.proceed) return { content: gated.decision.reason, isError: true };

    await deps.before?.().catch(() => undefined);
    try {
      const action = ACTION_OF[tool];
      if (action) {
        const title = typeof args['title'] === 'string' && args['title'].trim() !== '' ? args['title'].trim() : undefined;
        const all = args['all'] === true && action !== 'front';
        const out = await deps.port.window(said, action, deps.approach, title, all);
        if (!out.ok) return { content: out.reason, isError: true };
        // What happened, as seen: an app that outlives its last window is a fact she is told, not a
        // hint about what to do. Without it "it's still open" read as her having failed (10 Dec 2026).
        const after = out.running ? ` ${out.name} is still running, with no window open.` : '';
        // Not settled when it runs on: the receipt would end her turn before she had seen that
        // (10 Dec 2026, "close the discord app"). What she does with it is hers to decide.
        // Nor is bringing a window forward: it is how typing or pasting there starts, and ending the
        // turn on its receipt left "type a message in Claude" at the switch (10 Dec 2026).
        return { content: windowText(action, out.name, out.count ?? 1) + after, ...(out.running || action === 'front' ? {} : { settled: true }) };
      }
      const out = tool === OPEN_APP ? await deps.port.open(said, deps.approach) : await deps.port.quit(said, deps.approach);
      if (!out.ok) return { content: out.reason, isError: true };
      const chat = typeof args[THEN_OPEN] === 'string' ? args[THEN_OPEN].trim() : '';
      if (tool === OPEN_APP && chat !== '' && deps.openChat) {
        const inside = await deps.openChat(out.name, chat).catch((err: unknown) => ({ content: err instanceof Error ? err.message : String(err), isError: true }) as ToolResult);
        // A chat asked for and not opened is a miss of the whole request (16 December 2026), though the app opened.
        return { content: `${openedText(out)} ${inside.content}`, ...(inside.isError ? { isError: true } : inside.settled ? { settled: true } : {}) };
      }
      return {
        content: tool === OPEN_APP
          ? openedText(out)
          : `${out.name} was asked to quit. If it has unsaved work it will ask them first.`,
        // "Already open" is a surprise worth a word; a plain open or quit is not. Left unsettled
        // (12 December 2026) so "open my chat with Mum in WhatsApp" could go on past the open,
        // gemma4:e2b opened the app a second time in 6 of 9 opens, a second Terminal window each
        // time, and never went on to the chat in 11 runs, even with the window read into the open.
        ...(tool === OPEN_APP && out.was === 'already-open' ? {} : { settled: true }),
      };
    } catch (err) {
      return { content: err instanceof Error ? err.message : String(err), isError: true };
    }
  };

  /**
   * One call on a set of apps. It is one decision of hers, so it goes through the gate once and
   * spends one of the turn's writes, however many apps it reaches. Each app is tried whatever
   * happened to the one before, and she is told which worked and which did not.
   */
  async function runSet(tool: string, targets: string[] | 'all'): Promise<ToolResult> {
    const action = ACTION_OF[tool];
    const verb: Verb = action ?? (tool === OPEN_APP ? 'open' : 'quit');
    if (verb === 'open' && targets === 'all') return { content: 'say which apps to open', isError: true };
    if (verb === 'maximize') return { content: 'only one window can be made full screen at a time: say which app', isError: true };
    if (verb === 'front') return { content: 'only one window can be in front: say which app', isError: true };

    let names: string[];
    if (targets === 'all') {
      const open = await deps.port.openApps?.().catch(() => [] as string[]) ?? [];
      names = verb === 'quit' ? open.filter((n) => !KEPT_WHEN_QUITTING_ALL.includes(n)) : open;
      if (names.length === 0) return { content: `nothing is open to ${TO[verb]}, or the open apps could not be listed`, isError: true };
    } else {
      names = targets;
    }

    const detail = names.join(', ');
    const gated = await deps.gate.attempt({ name: tool, detail, args: { name: detail } });
    if (!gated.proceed) return { content: gated.decision.reason, isError: true };

    await deps.before?.().catch(() => undefined);
    const done: Array<{ name: string; count?: number }> = [];
    const failed: Array<{ name: string; reason: string }> = [];
    let idle = 0;
    for (const name of names) {
      try {
        const out = action
          // Every window of each: "close everything" and "close Terminal and Notes" both mean that.
          ? await deps.port.window(name, action, deps.approach, undefined, true)
          : verb === 'open' ? await deps.port.open(name, deps.approach) : await deps.port.quit(name, deps.approach);
        if (out.ok) done.push({ name: out.name, ...(out.count !== undefined ? { count: out.count } : {}) });
        // An app with no window to close is not a failure of "close everything".
        else if (out.idle) idle++;
        else failed.push({ name, reason: out.reason });
      } catch (err) {
        failed.push({ name, reason: err instanceof Error ? err.message : String(err) });
      }
    }

    if (done.length === 0 && failed.length === 0) return { content: `there was nothing to ${TO[verb]}${idle > 0 ? ': no app had a window for it' : ''}`, isError: true };
    if (done.length === 0) return { content: setText(verb, done, failed), isError: true };
    // With a failure there is something to say; without, the receipt is the whole reply.
    return { content: setText(verb, done, failed), ...(failed.length === 0 ? { settled: true } : {}) };
  }

  return [
    {
      schema: {
        name: OPEN_APP,
        description: 'Launches an app on their Mac, or brings it to the front if it is already running. Several at once: list them. It opens apps only, not folders or files.',
        parameters: {
          type: 'object',
          properties: {
            name: { ...nameArg, description: `${nameArg.description} Several: "Terminal, Notes".` },
            [THEN_OPEN]: { type: 'string', description: 'A chat in the app to click open once it is in front, by the name it shows. For example "Sam".' },
          },
          required: ['name'],
        },
      },
      run: (args) => run(OPEN_APP, args),
      changes: () => true,
    },
    {
      schema: {
        name: QUIT_APP,
        description: 'Quits one app, several, or every open one, as Cmd-Q does: their windows close and the apps stop running.',
        parameters: { type: 'object', properties: { name: setArg }, required: ['name'] },
      },
      run: (args) => run(QUIT_APP, args),
      changes: () => true,
    },
    windowTool(MINIMIZE_WINDOW, "Minimizes an app's window to the Dock, all of its windows, or every window of every app. The app keeps running.", true),
    windowTool(MAXIMIZE_WINDOW, "Makes one of an app's windows full screen, as its green button does.", false),
    windowTool(CLOSE_WINDOW, "Closes an app's window, as its red button does: one window, all of an app's windows, or every window of every app. The app itself is not quit, and some apps keep running with no window.", true),
    windowTool(SWITCH_TO_WINDOW, "Brings one of an app's windows to the front, so what is typed or pasted next goes there.", false),
    {
      schema: {
        name: LIST_OPEN_APPS,
        description: 'List the apps open on their Mac, by name.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
      run: async () => {
        const open = await deps.port.openApps?.().catch(() => [] as string[]) ?? [];
        return open.length === 0
          ? { content: 'the open apps could not be listed', isError: true }
          : { content: `Open on their Mac: ${open.join(', ')}.` };
      },
      changes: () => false,
    },
  ];

  function windowTool(name: string, description: string, many: boolean): Tool {
    const allArg = { all: { type: 'boolean', description: 'True for every window of the app ("all my Terminal windows"). With no name: every window of every app. Default: one.' } };
    return {
      schema: {
        name,
        description: `${description} It finds the window itself, even on another desktop or full screen.`,
        parameters: {
          type: 'object',
          properties: {
            name: many ? setArg : nameArg,
            title: { type: 'string', description: 'Optional: words from the window title, when the app has several windows.' },
            ...(many ? allArg : {}),
          },
          // With `all`, the name may be left out: every app.
          required: many ? [] : ['name'],
        },
      },
      run: (args) => run(name, args),
      changes: () => true,
    };
  }
}
