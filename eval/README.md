# The eval harness (NAV-152)

One command that says how fast and how right a model is as Navi. It needs a running model, so it
is no part of `npm test` or CI.

```
npm run eval -- --provider ollama --model gemma4:e2b                  # all the cases
npm run eval -- --model gemma4:e2b --limit 3 --cold 0                 # a quick look
npm run eval -- --model gemma4:e2b --conversation                     # the cache check
npm run eval -- --model gemma4:e2b --rough --cold 0                   # the rough edges, twice, counted
npm run eval -- --model gemma4:e2b --edges fake,names,looking --cold 0 # only those edges, twice
npm run eval -- --help
```

Run it with nothing else using the model: a queued request counts the wait in its first token, and
another program's prompt can push hers out of the cache.

It drives `takeTurn` with the real prompt, tool schemas and provider. The handlers are stubs
(`registry.ts`): nothing is saved, set, captured or pointed at. Cold samples and the cache check
unload the model from Ollama, which affects anything else using it; `--cold 0` leaves it alone.

## Claude as her hands (experiment)

`--hands canned` offers her `ask_claude` and answers every job "done": it measures whether she
hands a job over, and whether she hands over things she should just talk about. `--hands live`
runs each job through Claude Code (`src/agent/claude-hands.ts`) against the case's canned screen,
and scores Claude's look and act calls as if they were hers, so a click case passes when Claude
clicked the right item. Live jobs use the Mac's Claude Code login (or `ANTHROPIC_API_KEY`), print
time, calls and cost per job, and take `--hands-model`. The real screen is a separate trial:
`NAVI_HANDS_TRIAL=eval/hands-jobs.json npm start`.

## Cases

`cases.json` starts with a table from the names the cases use (`note_save`) to the tools the model
is offered (`save_note`). When tools are renamed or merged, edit that table:
`args` tells merged tools apart and `rename` follows a renamed argument. The canned results in
`registry.ts` are keyed by the tool underneath (`save_note`); an unlisted one answers "Done."

`expect` is `"no_tool"`, `"either"`, or `{ "tool": <name or list>, "args": { … } }`. Matchers:
`contains`, `equals`, `oneOf`, `matches` (a regular expression), `absent`. Tag a case `must_call`
when answering it in words alone would be an unbacked claim, and `voice` when the reply should
sound like her rather than recite her context (`moodWords` is the list it is checked against).

A case may carry a `goal` already in hand (NAV-166): its goal and steps, each with an optional
`status` and `why`. It becomes her one-line block, and the step tools are offered, as in the app.

A case may also carry (NAV-174) `memory`, her snapshot as `snapshotBody` renders it
(`f7m2: They have a cat called Biscuit.`); `results`, canned text for this case only, keyed by the
tool underneath (`{ "recall": "Nothing in your memory matches that." }`), or a list answered one per call in order); `apart`, time apart as her block carries it
(`They were last here 14 hours ago.`, `src/shared/apart.ts`); and `says`, regular
expressions the reply must match (`matches`) or must not (`not`), case ignored.

A case may set her state: `mood` (her three scores) and `love` (the Love Meter, -1000 to 1000).
Without them all three are High and she is an acquaintance.

A `touch` case (emotions.md §14) is a turn of her own about what their hand just did: `touch`
counts the hits, bumps, pats and strokes, and the per-turn line is built from it by `touchBody`,
as in the app, for the relationship `love` gives. `stance` lists the ways she may hold herself
(`away`, `still`, `closer`); her one-word stance read is asked too, and the case fails when it
gives anything else. `says` checks her words as on any case.

A `notice` case (emotions.md §13, "Noticing") is a turn of her own about what she just saw them
do: `notice` names the app, `days` makes it a pattern, `banner` makes it a notification that came in
(its texts, in order), and `glance` says what her glance made of
the window in `title` (`unknown`, `could`, `personal`); with neither the app is new to her. The
per-turn line is built by `noticeBody`, as in the app. A `notification` case is a `notice` case with
a `banner`: it is read first as the app reads it (`prompt/notification.ts`), and a banner read as
nothing gets no turn and an empty reply, shown as `let pass`. `says` checks that she asked about the new
app, or said something about the pattern, and spoke to them and not about them.

Every run tells her what a new install would about what she cannot do (NAV-167: email, calendar
and voice not set up, about nine pages at once, routines not built). `--abilities none` leaves
that section out, as runs before NAV-174 did.

## What the figures mean

| Figure | Meaning |
| --- | --- |
| first token | From calling `takeTurn` to the model's first text or tool call |
| cold | The model unloaded first, so it includes loading it and reading the whole prompt |
| warm | After one unscored turn; the static prefix is cached |
| tokens per second | Output tokens over the time the text streamed in; requests with a tool call are left out (Ollama only) |
| false tool call | Expected none, called one |
| missed | Expected a tool, called nothing |
| wrong tool | Called something, none of it what was expected, or a tool that was not offered |
| invalid arguments | Unreadable, against the tool's schema, or not matching the case |
| written-out call | A call typed into the reply, whether or not the app caught it |
| unbacked claim | A `must_call` case answered in words only. A clarifying question counts too: read the reply |
| voice failure | A `voice` case whose reply gives a clock time or calendar date the user neither asked for nor named, or three or more of the mood words |
| untrue reply | A case with a `says` check whose reply failed it: a memory she does not have, a send that did not happen |

The voice check catches only recitation; read `reply` in the results to judge her voice. Not
measured: the mood-reading call the app sends before each reply, so the app's own first word comes
later than "first token", and what that call does to the cache.

## Results

`results/<model>-<date>.json` (`-conversation` for the cache check; a second run the same day gets
`-2`). Top level: `mode`, `startedAt`, `finishedAt`, `commit`, `provider`, `model`, `digest`,
`ollama` (version, context, memory while loaded), `prefix` (hash of the system prompt and tools),
`summary`, then `cases` and `cold`, or `turns`. Each case carries its reply, calls, score with
reasons, and per-request timings and raw text.
