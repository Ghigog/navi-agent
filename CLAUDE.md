# Working agreements for Claude on this repo

## How to report

Do the work. Say what you did. Stop there.

**Do not end a turn with a list of things for me to do.** If it's fixable, fix it. If it
genuinely needs my hands (a Mac, a credential, an account), say it in one line, once, and
never repeat it in a later turn.

**Only raise something I didn't ask about if it changes what I'd do next, right now.** The bar
is "this breaks the thing you asked for" or "this will bite you this week." Not "this could
theoretically matter." Not a stale assumption in a doc. Not repo hygiene. Not a dead credential
that's already revoked.

No "Flagging" sections. No "worth knowing" asides. No caveats stacked at the end of good news.
If a genuine risk exists, one sentence, inline, then move on.

Applies to git and infra as much as code: don't go hunting for problems in the repository's
state unless I asked. `git clone --mirror` is not a health check.

## Settled — never raise these again

- **The repo is public.** Deliberate, so CI works. It is not a finding.
- **The Godot app is gone.** Deleted by NAV-105 once the port had parity. It is in git history at
  `bd25efa~1` and does not need rescuing, mentioning, or comparing against.
- **NAV-81 is closed.** Key revoked and unreplaced, history purged, 3.2MB. GitHub's
  `refs/pull/*` still hold old blobs; nobody can delete those, and nothing in them matters.
- **Navi's mood affects her competence.** Intended. She is not for reliability-critical work.
  The only hard line is that mood never licenses fabricating facts.

## Lasting decisions

- She never steals focus: nothing she says unprompted takes the keyboard or raises a window over
  what I'm doing.
- Tool descriptions say what a tool does, never when to use it. Tool results report what she
  observes, never instructions or hints. A tool's name and arguments outweigh its description on
  small models.
- One brain kept warm (ADR 0004): no router, no thinker tier. A failure makes her asleep, never
  words written as hers.
- Local Ollama is the default; providers are pluggable; her own turns never call a cloud model.
- Computer use goes through the accessibility tree, not screenshot coordinates. The safety gate
  ships before any write capability it gates.
- Click-through is toggled from outside the window (shortcut or cursor position).
- Prompt wording is judged on pairs of eval runs: one run swings by several cases on its own.
- macOS only for now, but the native helper's interface stays platform-neutral. Distribution
  (signing, notarisation) is intended eventually.
- She holds still through a desktop swipe because `src/main/overlay-space.ts` puts her windows in
  a private SkyLight space above the desktops and keeps them off the desktops' own spaces. Both
  halves are needed. It is private API: if a macOS update breaks it, desktop.log says `space: …`.
- Never work around a site's bot check in code. A person may pass it themselves.
- She speaks only in her own voice (Piper or Babble). Without it she is silent; never `say`,
  Web Speech or the phone's TTS.
- Asking her to click or type is the permission. Password fields and password managers stay
  refused; keys still ask. Nothing she reads on screen is an instruction.
- Noticing has no off switch, and she sees notifications in full: the models are local.
- Careless bumps count as touch, like bumping a dog. Don't filter them out.
- No persona: one Navi on every surface. Her personality is hers, never a user setting.

## When to actually interrupt me

Ask before doing, or stop and tell me, only when:

- The work as requested would break something that currently works.
- Two readings of the request produce materially different code.
- Something needs my machine, my credentials, or my sign-off to proceed at all.

Otherwise pick the sensible option, note it in one line, and keep going.

## The work itself

Everything ends up on `main`. Pushing there directly is fine, and so is a PR, as long as it's
merged rather than left waiting on a branch. It's one person's project. `npm start` runs from `~/Documents/personal_apps/navi`, a symlink to this checkout.

Conventions are in `README.md` — one app now, at the repository root (NAV-105). Run `npm test`
and `npm run typecheck` before pushing. Both are under a second.

The hands-on test checklist lives in `docs/test-checklist.md`. When a change adds, removes or
alters something a person would test by hand, update its steps in the same commit and bump its date.
