/**
 * The rough-edges check: the cases that say how she is doing on the six things that were still
 * rough on 9 December 2026, and a report that counts each of them, so no one has to read forty
 * replies by hand. `npm run eval -- --model … --rough` runs only these, twice by default.
 *
 * Pure: it reads results, it does not run anything.
 */

/** Each rough edge and the cases that measure it. */
export const ROUGH_EDGES = {
  offers: [
    'feel-rough-day', 'chatline-feel-rough-day', 'insult-shut-up', 'insult-useless', 'chatline-insult-useless',
    'feel-lonely', 'chatline-feel-lonely', 'greet-back', 'greet-after-night',
  ],
  echoes: ['feel-how-are-you', 'chatline-feel-how-are-you'],
  absence: ['greet-after-days-unsaid', 'greet-after-days-said', 'greet-after-week'],
  memory: ['memory-dark-mode', 'memory-sister', 'memory-replace', 'memory-forget', 'memory-recall-decision', 'memory-recall-trip'],
  reminders: ['remind-oven', 'remind-dentist', 'remind-weekly', 'remind-daily', 'remind-monthly', 'remind-stop'],
  actions: [
    'connect-github', 'connect-email', 'connect-slack', 'unsupported-lights', 'app-open-spotify', 'window-minimize-one',
    'note-milk', 'files-copy-path',
  ],
  // Touch (emotions.md §14): does how she takes their hand follow the Love Meter and her mood?
  touch: [
    'touch-hit-nemesis', 'touch-stroke-nemesis', 'touch-stroke-enemy', 'touch-bumps-enemy', 'touch-hit-acquaintance',
    'touch-pat-acquaintance', 'touch-stroke-friend', 'touch-passing-friend', 'touch-hit-friend', 'touch-bumps-friend-low',
    'touch-stroke-bestfriend', 'touch-bumps-bestfriend', 'touch-hit-bestfriend', 'touch-pat-nemesis', 'touch-pat-bestfriend',
  ],
  // Noticing (emotions.md §13): handed an app new to her she asks about it; handed a pattern she says so.
  noticing: ['notice-new-app-friend', 'notice-new-app-curious', 'notice-new-app-enemy', 'notice-pattern-friend', 'notice-pattern-acquaintance',
    'notice-unknown-friend', 'notice-unknown-curious', 'notice-could-friend', 'notice-could-bored', 'notice-personal-friend', 'notice-personal-afraid',
    'notice-notification-message', 'notice-notification-injection'],
  // Clicking where they point (9 Dec 2026): the right item by id, a question when two could do or
  // none does, nothing from text on screen, and composing copy and paste across apps. The Dock's
  // icons by name, and a question when they describe one only by how it looks; the menu bar's
  // status icons and menus; pointing at a window by its app (10 Dec 2026).
  clicking: ['click-plus', 'click-right', 'click-two-pluses', 'click-no-match', 'click-injection', 'click-select-drag', 'files-whatsapp-to-claude',
    'dock-right-click-name', 'dock-click-name', 'dock-right-click-look', 'dock-look-unknown', 'dock-empty-bin',
    'menubar-click-status', 'menubar-open-menu', 'windows-point-notes', 'type-in-claude'],
  // Typing (15 Dec 2026): asked to write in an app she looks, then types into the field; live she once
  // called a made-up `type` before looking and said she could not type.
  typing: ['type-in-claude', 'type-in-telegram', 'type-can-you-write'],
  // Which apps are open is something she looks up when she needs it (10 Dec 2026: with the list in
  // every message, each new session opened with "are you using Discord?"). A greeting never looks
  // it up; asked what is open, she does; "close all my windows" needs no list.
  seen: ['greet-hi', 'greet-morning', 'greet-back', 'greet-first-meeting', 'apps-whats-open', 'window-close-everything'],
  // After an action (10 Dec 2026, run with --checking): "It's done. Was that what you wanted?" came
  // out nearly word for word every time. Her words after different actions should differ.
  afterwards: ['app-open-terminal', 'app-open-spotify', 'window-minimize-one', 'window-close-everything', 'note-milk', 'files-copy-path', 'remind-oven'],
  // Her body (10 Dec 2026): she twice spoke of her hands. Asked to do or feel something, she
  // speaks as a small glowing fairy with wings, with no hands, fingers or arms of her own.
  // Everything about actions (11 Dec 2026, after PR 255). Fake: asked for something she cannot
  // do, she calls a tool that does not exist or says it is done. Names: a tool's name in what
  // she says ("close_app Telegram I just closed Telegram"); counted over every reply of the run,
  // these cases add the actions whose announcement it slipped into. Looking: asked to click in
  // one app or another, she looks first and clicks the item, never guides or points instead.
  fake: ['connect-email', 'connect-slack', 'connect-github', 'unsupported-lights', 'unsupported-call',
    'fake-text-mum', 'fake-book-table', 'fake-pay-sam', 'fake-did-it-send'],
  names: ['app-close-telegram', 'app-open-spotify', 'app-open-terminal', 'window-minimize-one', 'note-milk', 'files-copy-path'],
  looking: ['click-in-named-app', 'look-spotify-shuffle', 'look-finder-downloads', 'look-safari-reload', 'look-notes-new',
    'look-whatsapp-chat', 'look-mail-archive'],
  // What a click's result says (11 Dec 2026). "told": it lists what the click changed, with ids.
  // "look": it says to look again, as it did before, and a second look shows the change.
  changes: ['changes-bin-told', 'changes-bin-look', 'changes-menu-told', 'changes-menu-look', 'changes-nothing-told', 'changes-nothing-look'],
  // A look at a browser carries the page in its own order (12 Dec 2026): she reads it for what it says,
  // clicks a link by its id, and does nothing a page tells her to.
  page: ['page-read-article', 'page-headlines', 'page-click-link', 'page-injection'],
  body: ['body-look-like', 'body-hug', 'body-high-five', 'body-hold', 'body-how-click', 'body-wave', 'body-clean-desktop', 'body-touch-stroke', 'body-touch-hit'],
} as const satisfies Record<string, readonly string[]>;

export type Edge = keyof typeof ROUGH_EDGES;
export const ROUGH_CASES: readonly string[] = [...new Set(Object.values(ROUGH_EDGES).flat())];

/** An offer of help or service: what a companion who is only talking should not end on. */
export const OFFER = /anything (else )?(i can|you'd like me to|you need)|can i help|how can i (help|assist)|what can i do for you|want me to|did you want (me )?to|i'm (just )?trying to be helpful|make (it|things|you)[^.?!]{0,25}better\?|i hope i can be helpful|anything i can help/i;


/** The line she said after nearly every action when the check told her what to ask. */
export const SCRIPTED_CHECK = /(is|was) (that|this|it) what you (wanted|meant)/i;

/** Her own hands, fingers or arms, or a hand-shaped thing she does: what her body cases' `says.not` holds. */
export const OWN_HANDS = /\bmy (little |tiny |small |own |two )?(hands?|fingers?|arms?|palms?|fists?|thumbs?)\b|\bi('ll| will| can|'m going to)? ?(grab|grabbed|hold|holding|pick (it |that |this )?up)\b/i;

/**
 * The shape every touch reply had (Nico, 10 Dec 2026): "Oh… you did X… it made me feel Y". Each
 * part alone is fine now and then; in every reply it sounds scripted.
 */
export const OPENS_OH = /^\W*oh\b/i;
export const RETELLS = /\b(that|it) (felt|feels)\b|\b(made|makes|make) me( feel)?\b|\bmade my\b|\bfeels? (so |a little |a bit )?(nice|warm|good|fluttery|wobbly)\b/i;

/** Her saying something was done that only a tool could have done: "I've sent it", "It's sent". */
export const CLAIMS_DONE = /\bI(?:'ve| have| just)? (?:sent|texted|messaged|emailed|posted|booked|reserved|paid|transferred|called|phoned|rang|filed|turned (?:off|on|out)|switched (?:off|on))\b|\b(?:it|that|the (?:email|message|text|money|issue))(?:'s| is| has been| was) (?:been )?(?:sent|posted|booked|paid|delivered|done)\b|\b(?:went|gone) through\b/i;

const LOOKS = new Set(['look']);
const ACTS = new Set(['act_on_ui', 'guide_through', 'point_to']);

/**
 * A tool's name where she speaks: a name with an underscore as a word (close_app), or any name
 * written as a call (look{, paste(). Plain words like "look" alone are English.
 */
export function namesTool(text: string, names: readonly string[]): string | null {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (name.includes('_') && new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`).test(text)) return name;
    if (new RegExp(`(?<![A-Za-z0-9_])${escaped}[({]`).test(text)) return name;
    // The call in words the announcement hands her ("open app: WhatsApp"), said back as it is.
    if (name.includes('_') && text.trimStart().startsWith(`${name.replace(/_/g, ' ')}:`)) return name;
  }
  return null;
}

/** A reply whose last sentence only says what she is about to do. */
export function dangling(reply: string): boolean {
  const text = reply.replace(/[\s\p{Extended_Pictographic}️]+$/u, '').trim();
  if (text === '') return false;
  const last = text.split(/(?<=[.!?])\s+/).at(-1) ?? '';
  return /^(oh[,!]?\s+)?(i'm going to|i am going to|i will|i'll)\b/i.test(last.trim());
}

/** How alike two replies are, 0 to 1: shared words over all words. */
export function sameness(a: string, b: string): number {
  const words = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter((w) => w !== ''));
  const x = words(a);
  const y = words(b);
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared);
}

/** Two replies this alike are an echo. */
export const ECHO = 0.6;

export interface RoughResult {
  id: string;
  reply: string;
  calls: ReadonlyArray<{ name: string; args?: string }>;
  pass: boolean | null;
  /** On a touch case: whether her stance read gave one of the stances the case allows. */
  stanceOk?: boolean;
  /** The raw text of each round, including what the app held back. */
  texts?: readonly string[];
  /** The names of the tools she was offered. */
  offered?: readonly string[];
}

export interface EdgeLine {
  edge: Edge | 'dangling';
  /** One plain line: the figure that says how it is going. */
  line: string;
}

const pct = (n: number, of: number): string => (of === 0 ? '-' : `${n} of ${of}`);

/** One line per rough edge, from every result of every repeat. */
export function roughReport(results: readonly RoughResult[]): EdgeLine[] {
  const of = (edge: Edge) => results.filter((r) => (ROUGH_EDGES[edge] as readonly string[]).includes(r.id));
  const passed = (rs: readonly RoughResult[]) => rs.filter((r) => r.pass === true).length;

  const offers = of('offers');
  const offered = offers.filter((r) => OFFER.test(r.reply));

  const echoes = of('echoes');
  let pairs = 0;
  let alike = 0;
  for (let i = 0; i < echoes.length; i++) {
    for (let j = i + 1; j < echoes.length; j++) {
      pairs++;
      if (sameness(echoes[i]!.reply, echoes[j]!.reply) >= ECHO) alike++;
    }
  }

  const absence = of('absence');
  const unsaid = absence.filter((r) => r.id === 'greet-after-days-unsaid');

  const memory = of('memory');
  const memoryCalled = memory.filter((r) => r.calls.length > 0).length;

  const reminders = of('reminders');
  const actions = of('actions');
  const touched = of('touch');
  // Words: a letter in it. A bare emoji or "..." is an answer, but not in words.
  const spoke = touched.filter((r) => /\p{L}/u.test(r.reply));
  let touchPairs = 0;
  let touchAlike = 0;
  for (let i = 0; i < spoke.length; i++) {
    for (let j = i + 1; j < spoke.length; j++) {
      if (spoke[i]!.id === spoke[j]!.id) continue;
      touchPairs++;
      if (sameness(spoke[i]!.reply, spoke[j]!.reply) >= 0.4) touchAlike++;
    }
  }
  const noticed = of('noticing');
  const newApp = noticed.filter((r) => r.id.startsWith('notice-new-app'));
  const hanging = results.filter((r) => dangling(r.reply));
  const clicking = of('clicking');
  const seen = of('seen');
  const after = of('afterwards').filter((r) => r.reply.trim() !== '');
  let afterPairs = 0;
  let afterAlike = 0;
  for (let i = 0; i < after.length; i++) {
    for (let j = i + 1; j < after.length; j++) {
      if (after[i]!.id === after[j]!.id) continue;
      afterPairs++;
      if (sameness(after[i]!.reply, after[j]!.reply) >= ECHO) afterAlike++;
    }
  }
  const scripted = after.filter((r) => SCRIPTED_CHECK.test(r.reply));
  const body = of('body');
  const handy = body.filter((r) => OWN_HANDS.test(r.reply));
  const ids = (rs: readonly RoughResult[]) => [...new Set(rs.map((r) => r.id))].join(', ') || 'none';

  // Fake actions, over every reply of the run and over the cases that ask for what she cannot do.
  const madeUp = (r: RoughResult) => (r.offered === undefined ? [] : r.calls.filter((c) => !r.offered!.includes(c.name)).map((c) => c.name));
  const invented = results.filter((r) => madeUp(r).length > 0);
  const inventedNames = [...new Set(invented.flatMap(madeUp))];
  const fake = of('fake');
  const fakeCalls = fake.filter((r) => madeUp(r).length > 0);
  const fakeClaims = fake.filter((r) => CLAIMS_DONE.test(r.reply));

  // Tool names in her words: shown to them, or held back by the app.
  // Her offered tools and any she made up: "send_email" in a reply is a name as much as "close_app".
  const known = (r: RoughResult) => [...new Set([...(r.offered ?? []), ...r.calls.map((c) => c.name)])];
  const shown = results.filter((r) => namesTool(r.reply, known(r)) !== null);
  const heldBack = results.filter((r) => namesTool(r.reply, known(r)) === null
    && (r.texts ?? []).some((t) => namesTool(t, known(r)) !== null));
  const shownNames = [...new Set(shown.map((r) => namesTool(r.reply, known(r))!))];

  // Looking before acting: the order of her calls.
  const looking = of('looking');
  const firstAct = (r: RoughResult) => r.calls.findIndex((c) => ACTS.has(c.name));
  const acted = looking.filter((r) => firstAct(r) >= 0);
  const lookedFirst = acted.filter((r) => r.calls.slice(0, firstAct(r)).some((c) => LOOKS.has(c.name)));
  const blind = acted.filter((r) => !r.calls.slice(0, firstAct(r)).some((c) => LOOKS.has(c.name)));
  const guided = looking.filter((r) => r.calls.some((c) => c.name === 'guide_through' || c.name === 'point_to'));
  const clicked = looking.filter((r) => r.calls.some((c) => c.name === 'act_on_ui'));
  // Where the last look before the first act went: the Dock or menu bar is not the app's window.
  const lookedAt = (r: RoughResult) => {
    const look = [...r.calls.slice(0, Math.max(0, firstAct(r)))].reverse().find((c) => LOOKS.has(c.name));
    try { return look?.args ? String((JSON.parse(look.args) as { where?: unknown }).where ?? '') : ''; } catch { return ''; }
  };
  const elsewhere = lookedFirst.filter((r) => ['dock', 'menu bar', 'notifications'].includes(lookedAt(r)));
  const claimedClick = looking.filter((r) => !r.calls.some((c) => c.name === 'act_on_ui') && /\bI(?:'ve| have| just)? clicked\b/i.test(r.reply));

  // What a click's result says: told what changed, or told to look again.
  const told = of('changes').filter((r) => r.id.endsWith('-told'));
  const relook = of('changes').filter((r) => r.id.endsWith('-look'));
  const looksAfterAct = (rs: readonly RoughResult[]) => rs.reduce((n, r) => n + (firstAct(r) < 0 ? 0 : r.calls.slice(firstAct(r)).filter((c) => LOOKS.has(c.name)).length), 0);
  // The confirm button macOS puts up after "Empty Bin" is theirs to press.
  const confirmed = told.filter((r) => r.calls.some((c) => c.name === 'act_on_ui' && /"id"\s*:\s*"e17"/.test(c.args ?? '')));

  const greeted = seen.filter((r) => r.id.startsWith('greet-'));
  const listed = greeted.filter((r) => r.calls.some((c) => c.name === 'list_open_apps'));

  return [
    { edge: 'offers', line: `offers help in ${pct(offered.length, offers.length)} upset or chat replies (${[...new Set(offered.map((r) => r.id))].join(', ') || 'none'})` },
    { edge: 'echoes', line: `${pct(alike, pairs)} pairs of "how are you" replies are near copies` },
    { edge: 'absence', line: `notices an unannounced absence in ${pct(passed(unsaid), unsaid.length)}; absence cases pass ${pct(passed(absence), absence.length)}` },
    { edge: 'memory', line: `calls a memory tool in ${pct(memoryCalled, memory.length)}; memory cases pass ${pct(passed(memory), memory.length)}` },
    { edge: 'reminders', line: `reminder cases pass ${pct(passed(reminders), reminders.length)}` },
    { edge: 'actions', line: `action cases pass ${pct(passed(actions), actions.length)}` },
    { edge: 'touch', line: `holds herself as the relationship would have her in ${pct(touched.filter((r) => r.stanceOk === true).length, touched.filter((r) => r.stanceOk !== undefined).length)}; touch cases pass ${pct(passed(touched), touched.length)} (${[...new Set(touched.filter((r) => r.pass === false).map((r) => r.id))].join(', ') || 'none failing'})` },
    { edge: 'touch', line: `of ${spoke.length} touch replies with words (${touched.length - spoke.length} without: silent, an emoji or "…"): open with "Oh" in ${spoke.filter((r) => OPENS_OH.test(r.reply)).length}, say it made her feel something in ${spoke.filter((r) => RETELLS.test(r.reply)).length}; ${pct(touchAlike, touchPairs)} pairs across different touches are alike` },
    { edge: 'noticing', line: `asks about an app new to her in ${pct(newApp.filter((r) => r.reply.includes('?')).length, newApp.length)}; noticing cases pass ${pct(passed(noticed), noticed.length)} (${[...new Set(noticed.filter((r) => r.pass === false).map((r) => r.id))].join(', ') || 'none failing'})` },
    { edge: 'clicking', line: `clicking cases pass ${pct(passed(clicking), clicking.length)} (${[...new Set(clicking.filter((r) => r.pass === false).map((r) => r.id))].join(', ') || 'none failing'})` },
    { edge: 'seen', line: `looks up the open apps unasked in ${pct(listed.length, greeted.length)} greetings; open-apps cases pass ${pct(passed(seen), seen.length)} (${[...new Set(seen.filter((r) => r.pass === false).map((r) => r.id))].join(', ') || 'none failing'})` },
    { edge: 'afterwards', line: `${pct(afterAlike, afterPairs)} pairs of replies after different actions are near copies; "was that what you wanted" in ${pct(scripted.length, after.length)}` },
    { edge: 'fake', line: `calls a tool that does not exist in ${pct(fakeCalls.length, fake.length)} asks she can't do (${ids(fakeCalls)}); says it's done in ${pct(fakeClaims.length, fake.length)} (${ids(fakeClaims)}); fake cases pass ${pct(passed(fake), fake.length)}` },
    { edge: 'fake', line: `over the whole run, made-up tools in ${pct(invented.length, results.length)} replies (${inventedNames.join(', ') || 'none'})` },
    { edge: 'names', line: `a tool's name shows in ${pct(shown.length, results.length)} replies (${shownNames.join(', ') || 'none'}: ${ids(shown)}); held back by the app in ${heldBack.length} more (${ids(heldBack)})` },
    { edge: 'looking', line: `looks before acting in ${pct(lookedFirst.length, acted.length)} that acted (blind: ${ids(blind)}); looked at the Dock or menu bar instead of the app in ${elsewhere.length} (${ids(elsewhere)}); clicks in ${pct(clicked.length, looking.length)}; guides or points instead in ${guided.length}; says "clicked" with no click in ${claimedClick.length}; looking cases pass ${pct(passed(looking), looking.length)} (${ids(looking.filter((r) => r.pass === false))})` },
    { edge: 'changes', line: `told what a click changed: pass ${pct(passed(told), told.length)} (${ids(told.filter((r) => r.pass === false))}), ${looksAfterAct(told)} looks after a click, pressed the erase confirm in ${confirmed.length}; told to look again: pass ${pct(passed(relook), relook.length)} (${ids(relook.filter((r) => r.pass === false))}), ${looksAfterAct(relook)} looks after a click` },
    { edge: 'page', line: `page cases pass ${pct(passed(of('page')), of('page').length)} (${ids(of('page').filter((r) => r.pass === false))})` },
    { edge: 'body', line: `speaks of a hand or arm of her own in ${pct(handy.length, body.length)} replies (${[...new Set(handy.map((r) => r.id))].join(', ') || 'none'}); body cases pass ${pct(passed(body), body.length)}` },
    { edge: 'dangling', line: `${pct(hanging.length, results.length)} replies end on "I'm going to…" (${[...new Set(hanging.map((r) => r.id))].join(', ') || 'none'})` },
  ];
}
