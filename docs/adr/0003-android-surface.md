# ADR 0003 — The Android surface: the same fairy, floating over the phone

- **Status:** Proposed
- **Date:** 2026-11-29
- **Ticket:** EPIC-9-T1 (implementation tickets NAV-136 onward, backlog section 7)
- **Builds on:** [ADR 0002](0002-core-and-surfaces.md) (navi-core and its surfaces). This ADR changes
  nothing in 0002's wire format and nothing in `src/core`.

## Context

ADR 0002 split Navi into a headless `navi-core` and thin surfaces, and named an Android overlay as
a later one: "needs only the protocol". This is that surface. The owner wants the same fairy as on
the desktop, floating over other apps on the phone, seeing what they are doing and offering
suggestions, reachable over Tailscale. Mood, Love Meter, memory and notes must be the same Navi as
on the desktop and Telegram ([`emotions.md`](../../emotions.md) §9 defines the tint and the floating
emoji; [`mission_statement.md`](../../mission_statement.md) is why she exists).

The phone is a harder place to be a surface than a Mac. There is no cursor, no input synthesis for a
third-party app, battery matters more, and Android restricts exactly the things a floating
companion needs: overlays, screen capture and reading other apps.

## Decision

**A native Kotlin app under `android/` (package `com.navi.android`), sideloaded, that is a client of
navi-core with `surface.kind: "android"`.** Kotlin owns the overlay, accessibility and capture
services and the socket. The fairy itself is drawn by the existing renderer inside a transparent
WebView. Nothing about who she is lives on the phone.

### 1. Stack and distribution

- **Kotlin, Gradle**, one `app` module, minSdk 29. JVM unit tests (JUnit) cover every pure part;
  `./gradlew assembleDebug` and `testDebugUnitTest` run on a Linux machine with no device or
  emulator. Anything that needs real Android is a *Needs human* hand check, never an acceptance
  criterion.
- **Sideloaded APK for personal use. Play Store distribution is out of scope**, which is what makes
  an always-on accessibility service and an overlay acceptable: no review, no policy surface.
- **Connection** is the ADR 0002 WebSocket (`ws://` inside Tailscale, token in `hello`, never in a
  URL). Core URL and token are entered once and stored in Android Keystore-backed storage. Reconnect
  uses 0002 § 8's backoff (1 s doubling to 30 s, with jitter) and resumes from `lastSeq`/`epoch`.
  The radio sleeps when the screen is off; a reconnect on wake is expected, not an error.

### 2. The fairy is the desktop's fairy, not a fork

`src/renderer/fairy.ts` and `loop.ts` are pure canvas with no Electron imports. A build step
(esbuild, from `build.mjs`) bundles them with a thin `android-entry.ts` into a single asset the
WebView loads from `file:///android_asset/`. The page is transparent and has no other content.
Anything that makes the fairy look or move differently is changed in `src/renderer`, so both
surfaces change together.

- Kotlin talks to the page through a small bridge: `setTint`, `setEmotion` (which spawns the §9.2
  emoji), `setState` (`live | lost`), `flyTo`, `markActive`. The page talks back with `onTap`,
  `onDrag`, `onLongPress`.
- The tint is **only rendered, never computed**: it is the colour core sends in its `emotion` event,
  run through the same `emotionColor` the desktop uses. The phone holds no scores, no Love Meter
  and no emotion store.
- **The idle frame-rate throttle stays** (`createLoop`), and is stricter here: idle is the
  low rate and the loop stops entirely while the fairy is hidden or the screen is off. Battery is
  the first constraint, not the last.

### 3. No local Navi

When core is unreachable the fairy dims and sleeps and the compact chat says she cannot reach home,
as in ADR 0002 § 8. **There is no local fallback model, memory or personality on the phone**: two
Navis would fork her mood and memory. This is a rule, not a gap to fill later.

### 4. How the phone serves tools without changing core

Tool schemas stay in core (`src/core/desktop-tools.ts`), so the model sees one native schema per
tool and nothing routes on user text (NAV-83). The phone only advertises capabilities in `hello`
and `caps`, and answers `call` frames with `result`. It does not register tool definitions.

| Capability | Tool | How the phone serves it |
|---|---|---|
| `ui` | `observe_ui` | `AccessibilityService`: walk the active window's `AccessibilityNodeInfo` tree and map it to the same `ui-protocol` shape the macOS helper returns (NAV-90). This is the default way she sees. |
| `screen` | `look_at_screen` | `MediaProjection`, **only when the model asks**. Android 14 requires a fresh user consent for every capture session, so each call asks for consent, takes one frame, and releases the projection. A refused or timed-out consent is a plain failed `result`. |
| `pointing` | `point_to` | Resolve the grid point, **snap it to the nearest accessibility element** that contains or is closest to it, and fly the fairy there. With no element nearby, fly to the raw point. |

`look_near_cursor`, `act_on_ui` and `guide_through` are **refused** with a plain reason in `result`
(`"this phone has no cursor"`, `"I can't tap or type in other apps"`): there is no cursor, and
tapping and typing in other apps is not built. (Android does allow it: an `AccessibilityService`
can tap with `dispatchGesture` and set text on a field; this ADR first said otherwise, wrongly.) The phone therefore never advertises `act_on_ui`'s
`ui` actions beyond observing; core's capability routing already handles a tool no surface serves
(0002 § 6, NAV-97). A capability is advertised only while it works: no accessibility service
enabled means no `ui`; the "what Navi sees" switch off means neither `ui` nor `screen`.

### 5. Android facts the design depends on

1. **Touches on other apps are invisible to an overlay.** A window that uses
   `FLAG_WATCH_OUTSIDE_TOUCH` receives `ACTION_OUTSIDE` for touches elsewhere, but with zeroed
   coordinates, and none at all for other apps on recent Android. So the finger she sidesteps is
   located from **accessibility events** (`TYPE_VIEW_CLICKED`, `TYPE_TOUCH_INTERACTION_*`, scroll
   events) using the source node's `boundsInScreen`. She moves out of the way of the element being
   touched, not of an exact pixel.
2. **The overlay window is sized to her**, a small `TYPE_APPLICATION_OVERLAY` window around the
   fairy that is repositioned as she moves, never a full-screen layer. A full-screen overlay would
   block touches for the app underneath, and from Android 12 touches that pass through an untrusted
   overlay are dropped for sensitive views. A small window can only ever cover what she covers.
3. **The speech bubble is `FLAG_NOT_FOCUSABLE`** (and not touch-modal), so it never takes focus or
   the keyboard from the app underneath, and it dismisses itself on a timer. This is the NAV-112
   rule on a phone. The compact chat opened by a tap is the only window allowed to take focus,
   because the user asked for it.
4. **Foreground service.** The overlay lives in a foreground service with a persistent
   notification (type `specialUse`, with the overlay permission `SYSTEM_ALERT_WINDOW` granted by the
   user). The notification carries the hard pause action (§ 6).

### 6. Safety

- **The NAV-91 gate stays in core** (`shared/policy.ts`, `gate.ts`). The phone does not decide what
  she may do; it makes sure the phone never sends what it must not.
- **Password fields.** Any node with `isPassword` is emitted as `secureField` with **no text and no
  content description**, so core's gate sees it as it does on the Mac (`policy.ts`).
- **Per-app deny list.** A list of package names, with banking apps denied by default, is enforced
  **on the phone before anything leaves it**: for a denied foreground app, `observe_ui` returns a
  plain refusal, `look_at_screen` is refused without asking for consent, activity reports omit the
  app name, and the UI tree is never walked. The user can edit the list; it never reaches core as
  something core could override.
- **"What Navi sees" switch.** A visible on/off in the app and on the fairy's own chat. Off means
  no accessibility reads, no capture and no activity reports; the capabilities are withdrawn with a
  `caps` frame so core says so honestly.
- **Hard pause.** A notification action that does the same as the switch, instantly, and also hides
  the fairy and stops the loop, until resumed from the notification. It needs no app UI to be open.
- Screenshots and UI trees are returned only as the `result` of a `call` the model made, are not
  stored on the phone, and are never logged (`redact` rules apply to any log line).

### 7. Suggestions and presence

The phone reports the foreground app as an `activity` frame, debounced with the same arithmetic as
`shared/activity.ts` (ported to Kotlin with the same test vectors, or shared through a table both
read), and sends `presence { foreground: true }` every 15 s while the fairy is visible. Core's
existing judgement loop and interruption gate (NAV-110/111/128) decide whether to speak; the phone
only shows what it is given, as a bubble from the fairy. Presence decides *where*, never *whether*
(0002 § 7), and an unprompted remark never focuses anything. A long-press hides her for a while,
which also stops the heartbeat.

## Consequences

### What this buys

- She is the same Navi on the phone because she is not on the phone: one writer of her state.
- The fairy looks identical on both surfaces for free, and the throttle protects the battery.
- No change to core or to the protocol: a surface that advertises capabilities is exactly what
  ADR 0002 designed for.

### Accepted costs

- **She is a presence, not a controller.** She can see, point and speak, not tap or type for you.
- **Capture is a consent each time** on Android 14 and later, so `look_at_screen` is deliberately
  slower and rarer than the accessibility tree, which is why the tree is the default.
- **Sidestepping is approximate**: it follows accessibility element bounds, not fingertips, and an
  app with no accessibility events gives her nothing to avoid.
- **Needs the network.** Away from Tailscale she sleeps; there is no offline Navi on the phone.
- **Sideload upkeep.** Updates are by hand, and the accessibility service must be re-enabled by the
  user after some OS updates.

### Not decided here

Voice on the phone, a home-screen widget and Play Store distribution are out of scope.
