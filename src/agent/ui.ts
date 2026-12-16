/**
 * The UI tools (NAV-90). Seeing the accessibility tree, and acting on it.
 *
 * No Electron import, no `AXUIElement`, no native call of any kind — same shape as
 * `agent/screen.ts` and for the same reason: the decisions here (which op a request maps to,
 * what `Action` the gate is asked about, what the model is told when it is refused) run under
 * test without a helper process or a Mac. `main/helper.ts` supplies the real `UiPort`, spawning
 * and talking to the native helper; a test supplies one in a few lines.
 *
 * **The gate gets its inputs from the port, never from the model's arguments.** `act_on_ui`
 * resolves `app` and `secureField` itself — via `describeElement` for a handle-addressed action,
 * via `focusedElementSecure` for a coordinate/global one — before it ever builds an `Action` or
 * calls `gate.attempt`. That is the whole point of this ticket: `shared/policy.ts`'s gate has
 * been waiting since NAV-91 for an honest source of those two fields, and a tool that let the
 * model simply state them would not be one.
 */

import type { Action } from '../shared/policy.js';
import type { Steering } from '../shared/touch.js';
import type { ItemLookup, Snapshot } from './screen.js';
import type { AppInfo, UiNode, UiRole } from '../shared/ui-protocol.js';
import type { Tool, ToolResult } from './tools.js';

/**
 * Reading and acting, reduced to what the tools need. `main/helper.ts` implements it over the
 * native helper's stdio protocol; a test implements it in a few lines, the same way
 * `agent/screen.ts`'s `ScreenPort` is tested.
 */
export interface UiPort {
  /** The focused window's pruned accessibility tree. What `observe_ui` returns. */
  focusedWindow(maxDepth: number): Promise<UiNode>;
  /**
   * Fresh, live attributes for a handle from an earlier `focusedWindow()` call — never cached,
   * because the gate's decision has to be about what the element *is now*, not what it was when
   * it was last observed.
   */
  describeElement(
    handle: string,
  ): Promise<{ app: AppInfo | null; secure: boolean; role: UiRole; title: string | null; enabled: boolean }>;
  /**
   * Whatever currently has keyboard focus, system-wide — regardless of whether focus landed there
   * via a handle-addressed click or a raw coordinate one. The only honest way to gate `type_text`
   * and `key`, which have no handle of their own to ask.
   */
  focusedElementSecure(): Promise<{ secure: boolean; app: AppInfo | null }>;
  clickElement(handle: string): Promise<void>;
  setValue(handle: string, text: string): Promise<void>;
  focusWindow(handle: string): Promise<void>;
  clickPoint(x: number, y: number): Promise<void>;
  rightClickPoint(x: number, y: number): Promise<void>;
  /**
   * Drives the real pointer to `to` and rests there `dwellMs`, so they see what she is about to
   * do. False when they took the mouse back on the way (a jerk, or a button pressed): a hand on the
   * mouse that only trembles does not stop her.
   */
  glide(to: { x: number; y: number }, dwellMs: number): Promise<Steering>;
  /** Presses at one point, moves to the other with the button down, and lets go: a drag. */
  dragPoints(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void>;
  typeText(text: string): Promise<void>;
  key(combo: string): Promise<void>;
  scroll(dx: number, dy: number): Promise<void>;
  appAtPoint(x: number, y: number): Promise<AppInfo | null>;
  frontmostApp(): Promise<AppInfo | null>;
}

/** The part of `main/gate.ts`'s `Gate` that `act_on_ui` needs — duck-typed so this file does not import `main/gate.js`. */
export interface UiGate {
  attempt(action: Action): Promise<{ proceed: boolean; decision: { reason: string } }>;
  /** How many times the stop key has gone down, read before and after she moves: a stop while she moves cancels this action. */
  stops?(): number;
}

export interface UiToolsDeps {
  port: UiPort;
  gate: UiGate;
  /** What an id from this turn's look refers to (`agent/screen.ts`). Absent, ids are refused. */
  item?(id: string): ItemLookup;
  /**
   * How their hand felt on the mouse while she steered it, for her touch sense
   * (`shared/touch.ts`): told once she is done with the pointer, so a nuzzle cannot nudge it
   * between the rest and the click.
   */
  felt?(steering: Steering): void;
  /**
   * Reads what is on screen before and after a click or drag (`agent/screen.ts`), so the result
   * says what it changed. Absent, the result says only what was done.
   */
  watch?: {
    snapshot(at: { x: number; y: number }): Promise<Snapshot | null>;
    since(before: Snapshot, at: { x: number; y: number }): Promise<string | null>;
  };
  /** Waits for the screen to answer an action before it is read again. Absent: `SETTLE_MS`. */
  settle?(): Promise<void>;
  /**
   * Makes the app the active one, as a person's first click on its window does. Their own talking
   * to her makes her the active app, and Slack spent her click on "Activity" only coming forward
   * (12 December 2026). Absent, the click goes to the app as it is.
   */
  bringForward?(app: AppInfo): Promise<void>;
}

/** How long an app brought forward is given to become the active one before the click. */
export const FORWARD_MS = 250;

/** How long a menu or a window is given to appear after a click before the screen is read again. */
export const SETTLE_MS = 350;
/** How long a click on a field gets to take focus before she types into it. */
export const TYPE_AFTER_CLICK_MS = 150;

/** How long the pointer rests on a target before she clicks it: long enough to see, and to take the mouse back. */
export const DWELL_MS = 700;

/** What she is told when they took the mouse back: not a failure of hers to hide, a question to ask. */
export const TAKEN_BACK =
  'Nothing was done: they took the mouse back while you were moving it.';

/** Said after an action when the screen could not be read to see what it did. */
export const UNREAD_AFTER = 'What it did could not be read.';

type Point = { x: number; y: number };
type Found = Extract<ItemLookup, { ok: true }>;

const centre = (r: { x: number; y: number; width: number; height: number }): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
/** Just inside each end, so a drag over text selects it from its first letter to its last. */
const leftEnd = (r: { x: number; y: number; width: number; height: number }): Point => ({ x: r.x + Math.min(2, r.width / 2), y: r.y + r.height / 2 });
const rightEnd = (r: { x: number; y: number; width: number; height: number }): Point => ({ x: r.x + r.width - Math.min(2, r.width / 2), y: r.y + r.height / 2 });

/** A pruned tree for a typical window; the ticket's own bar. Not exposed as a model parameter — `observe_ui` takes none, same shape as `look_at_screen`. */
const DEFAULT_TREE_DEPTH = 12;

const ELEMENT_GONE =
  'That element is no longer there — its window or application likely closed or changed. Use ' +
  'observe_ui again to see the screen as it is now, rather than reusing a handle from before.';

function describeUiError(err: unknown): ToolResult {
  if (err instanceof Error && 'code' in err && (err as { code: unknown }).code === 'element_gone') {
    return { content: ELEMENT_GONE, isError: true };
  }
  const message = err instanceof Error ? err.message : String(err);
  return { content: `That did not work: ${message}`, isError: true };
}

export function createUiTools(deps: UiToolsDeps): Tool[] {
  /** Where her last select started, to extend from (see "select"). */
  let selected: { id: string; label: string; rect: { x: number; y: number } } | null = null;
  const observeUi: Tool = {
    schema: {
      name: 'observe_ui',
      description:
        "Read the accessibility tree of the user's focused window: every button, link, text " +
        'field and label, with a stable handle for each. Try this before take_screenshot for ' +
        'most questions about what is on screen or what to click — it is faster, cheaper, and ' +
        'precise where screen coordinates are not. Use act_on_ui with a handle from here to click ' +
        'or type.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
    async run(): Promise<ToolResult> {
      try {
        const root = await deps.port.focusedWindow(DEFAULT_TREE_DEPTH);
        return { content: `The focused window's accessibility tree, as JSON: ${JSON.stringify(root)}` };
      } catch (err) {
        return describeUiError(err);
      }
    },
  };

  const actOnUi: Tool = {
    schema: {
      name: 'act_on_ui',
      description:
        'Click, right-click, drag, type, focus or scroll on something from a look this turn. ' +
        '"op" is one of click, right_click, drag, select, type, focus, key, scroll. click and right_click ' +
        'take "id" (an item from the look, e.g. "e1") or "handle". drag takes "id" and "to": it ' +
        'presses at the start of one item and lets go at the end of the other, which selects the ' +
        'text between. type takes "handle" and "text", or just "text" to type into whatever ' +
        'already has focus. key takes "combo" (e.g. "cmd+a", "return"). scroll takes "dx"/"dy".',
      parameters: {
        type: 'object',
        properties: {
          op: { type: 'string', description: 'One of: click, right_click, drag, select, type, focus, key, scroll.' },
          id: { type: 'string', description: 'An item id from this turn\'s look, e.g. "e1".' },
          to: { type: 'string', description: 'For "drag": the item id to let go at.' },
          handle: { type: 'string', description: 'An element handle from observe_ui.' },
          text: { type: 'string', description: 'For "type": the text to type.' },
          x: { type: 'number', description: 'For "click" with no handle: the screen x coordinate.' },
          y: { type: 'number', description: 'For "click" with no handle: the screen y coordinate.' },
          combo: { type: 'string', description: 'For "key": e.g. "cmd+a", "return", "escape".' },
          dx: { type: 'number', description: 'For "scroll": horizontal amount.' },
          dy: { type: 'number', description: 'For "scroll": vertical amount.' },
        },
        required: ['op'],
      },
    },
    async run(args): Promise<ToolResult> {
      const op = args['op'];
      if (typeof op !== 'string') return { content: '"op" must be one of click, right_click, drag, type, focus, key, scroll.', isError: true };
      const id = typeof args['id'] === 'string' && args['id'].trim() !== '' ? args['id'].trim() : undefined;
      const to = typeof args['to'] === 'string' && args['to'].trim() !== '' ? args['to'].trim() : undefined;

      const handle = typeof args['handle'] === 'string' ? args['handle'] : undefined;
      const text = typeof args['text'] === 'string' ? args['text'] : undefined;
      const x = typeof args['x'] === 'number' ? args['x'] : undefined;
      const y = typeof args['y'] === 'number' ? args['y'] : undefined;
      const combo = typeof args['combo'] === 'string' ? args['combo'] : undefined;
      const dx = typeof args['dx'] === 'number' ? args['dx'] : undefined;
      const dy = typeof args['dy'] === 'number' ? args['dy'] : undefined;

      try {
        switch (op) {
          case 'click':
          case 'right_click': {
            const right = op === 'right_click';
            if (id !== undefined) {
              const found = lookUp(deps, id);
              if (!found.ok) return { content: found.reason, isError: true };
              const at = centre(found.rect);
              const pressing = !right && args['press'] === true && found.handle;
              const own = pressing ? await deps.port.describeElement(found.handle!).then((d) => ({ app: d.app }), () => undefined) : undefined;
              return runOnItems(
                right ? 'right_click' : 'click_element',
                deps,
                [found],
                [at],
                // `press` (code's own calls only, not in her schema): pressed by the element itself
                // when it has a handle, where Slack's positions sent the pointer to the row below
                // (16 Dec 2026); by the point when the press is refused.
                () => (right
                  ? deps.port.rightClickPoint(at.x, at.y)
                  : args['press'] === true && found.handle
                    ? deps.port.clickElement(found.handle).catch(async (e) => {
                      // By the point only where the point is the element's own app.
                      const there = await deps.port.appAtPoint(at.x, at.y);
                      if (own && there?.bundleId !== own.app?.bundleId) throw e;
                      await deps.port.clickPoint(at.x, at.y);
                    })
                    : deps.port.clickPoint(at.x, at.y)),
                `${right ? 'Right-clicked' : 'Clicked'} ${id}, the ${found.label}.`,
                own,
              );
            }
            if (right) return { content: 'right_click needs "id", an item from your look this turn.', isError: true };
            if (handle !== undefined) return runGated('click_element', deps, () => deps.port.describeElement(handle), () => deps.port.clickElement(handle), `Clicked ${handle}.`);
            if (x === undefined || y === undefined) return { content: 'click needs either "handle" or "x" and "y".', isError: true };
            return runGated(
              'click_element',
              deps,
              async () => ({ app: await deps.port.appAtPoint(x, y), secure: false }),
              () => deps.port.clickPoint(x, y),
              `Clicked (${x}, ${y}).`,
            );
          }
          case 'select': {
            // One item, a range, or more of what she selected last: "select" on e1, then e2, then
            // e3 (12 December 2026, gemma4:e2b's way of selecting three lines) is e1 through e3,
            // as a shift-click extends a selection. A start is kept only while its id still means
            // the same item, so a new look starts afresh.
            const prior = selected !== null && deps.item ? deps.item(selected.id) : null;
            const held = prior !== null && prior.ok && selected !== null && prior.label === selected.label
              && prior.rect.x === selected.rect.x && prior.rect.y === selected.rect.y ? selected.id : undefined;
            const startId = id !== undefined && to !== undefined ? id : held ?? id ?? to;
            const endId = to ?? id;
            if (startId === undefined || endId === undefined) return { content: 'select needs "id", an item from your look this turn, and "to" for the last one.', isError: true };
            const from = lookUp(deps, startId);
            if (!from.ok) return { content: from.reason, isError: true };
            const end = lookUp(deps, endId);
            if (!end.ok) return { content: end.reason, isError: true };
            const a = leftEnd(from.rect);
            const b = rightEnd(end.rect);
            const out = await runOnItems(
              'drag',
              deps,
              startId === endId ? [from] : [from, end],
              [a, b],
              () => deps.port.dragPoints(a, b),
              startId === endId ? `Selected ${startId}, the ${from.label}.` : `Selected from ${startId} through ${endId}.`,
            );
            if (out.isError !== true) selected = { id: startId, label: from.label, rect: from.rect };
            return out;
          }
          case 'drag': {
            if (id === undefined || to === undefined) return { content: 'drag needs "id" and "to", two items from your look this turn.', isError: true };
            const from = lookUp(deps, id);
            if (!from.ok) return { content: from.reason, isError: true };
            const end = lookUp(deps, to);
            if (!end.ok) return { content: end.reason, isError: true };
            const a = leftEnd(from.rect);
            const b = rightEnd(end.rect);
            return runOnItems(
              'drag',
              deps,
              [from, end],
              [a, b],
              () => deps.port.dragPoints(a, b),
              `Dragged from ${id} to ${to}.`,
            );
          }
          case 'type': {
            if (text === undefined) return { content: 'type needs "text".', isError: true };
            if (handle !== undefined) {
              return runGated('type_text', deps, () => deps.port.describeElement(handle), () => deps.port.setValue(handle, text), `Typed into ${handle}.`);
            }
            // An item from her look is clicked first, so the text lands there and not wherever focus
            // happened to be. gemma4:e2b names the field as often in "to" as in "id" (15 Dec 2026).
            const into = id ?? to;
            if (into !== undefined) {
              const found = lookUp(deps, into);
              if (!found.ok) return { content: found.reason, isError: true };
              const at = centre(found.rect);
              return await runOnItems(
                'type_text',
                deps,
                [found],
                [at],
                async () => {
                  await deps.port.clickPoint(at.x, at.y);
                  await new Promise((resolve) => setTimeout(resolve, TYPE_AFTER_CLICK_MS));
                  if ((await deps.port.focusedElementSecure()).secure) throw new Error('it clicked a password field, so nothing was typed');
                  // `replace` (code's own calls only, not in her schema): what the field held is
                  // selected first, so a search for Dana does not become "MiloDana" (16 Dec 2026).
                  if (args['replace'] === true) await deps.port.key('cmd+a');
                  await deps.port.typeText(text);
                  // `submit` (code's own calls only): Return after it, as a person ends a search.
                  if (args['submit'] === true) await deps.port.key('return');
                },
                `Typed into ${into}, the ${found.label}.`,
              );
            }
            return runGated('type_text', deps, () => deps.port.focusedElementSecure(), () => deps.port.typeText(text), 'Typed the text.');
          }
          case 'focus': {
            if (handle === undefined) return { content: 'focus needs "handle".', isError: true };
            return runGated('focus_window', deps, () => deps.port.describeElement(handle), () => deps.port.focusWindow(handle), `Focused ${handle}.`);
          }
          case 'key': {
            if (combo === undefined) return { content: 'key needs "combo".', isError: true };
            return runGated('press_key', deps, () => deps.port.focusedElementSecure(), () => deps.port.key(combo), `Pressed ${combo}.`);
          }
          case 'scroll': {
            if (dx === undefined || dy === undefined) return { content: 'scroll needs "dx" and "dy".', isError: true };
            return runGated(
              'scroll',
              deps,
              async () => ({ app: await deps.port.frontmostApp(), secure: false }),
              () => deps.port.scroll(dx, dy),
              'Scrolled.',
            );
          }
          default:
            return { content: `Unknown op "${op}". Use click, right_click, drag, type, focus, key or scroll.`, isError: true };
        }
      } catch (err) {
        return describeUiError(err);
      }
    },
  };

  return [observeUi, actOnUi];
}

const VERB: Record<string, string> = { click_element: 'Click', right_click: 'Right-click', drag: 'Drag from' };

function lookUp(deps: UiToolsDeps, id: string): Found | { ok: false; reason: string } {
  if (!deps.item) return { ok: false, reason: 'Item ids cannot be used here. Nothing was done.' };
  const found = deps.item(id);
  return found.ok ? found : { ok: false, reason: `Nothing was done: ${found.reason}.` };
}

/**
 * A click or drag on items from her look. Being asked is the permission (owner's decision,
 * 9 December 2026), so the care here is against a misclick:
 *
 * - The target is an item from her look, by id: never a coordinate the model made up.
 * - The app under every point is read fresh from macOS, never taken from the look or the model.
 *   Points in two apps, or one in a denied app, and nothing happens.
 * - She drives the real pointer there and rests on it for `DWELL_MS`, like a car that steers
 *   itself: their hand trembling on the mouse does not stop her, a jerk or a button does, and
 *   she asks them what is wrong. The stop switch is read again after.
 * - The app under each point is read again after the rest; if it changed, nothing happens.
 * - The screen is read before and after, and the result says what the action changed: what
 *   appeared (with ids she can act on next), what went, which window is in front. When it cannot
 *   be read, the result says so.
 */
async function runOnItems(
  actionName: string,
  deps: UiToolsDeps,
  items: readonly Found[],
  points: readonly Point[],
  perform: () => Promise<void>,
  done: string,
  /**
   * Pressed by the element itself: its own app, not what is at its point. Her card or chat over
   * the row does not stop a press (trial 15, 16 Dec 2026), as it would a click at the point.
   */
  own?: { app: AppInfo | null },
): Promise<ToolResult> {
  const appsAt = (): Promise<Array<AppInfo | null>> => own ? Promise.resolve(points.map(() => own.app)) : Promise.all(points.map((p) => deps.port.appAtPoint(p.x, p.y)));
  const idOf = (a: AppInfo | null): string | null => a?.bundleId ?? null;
  const apps = await appsAt();
  const first = apps[0] ?? null;
  if (!apps.every((a) => idOf(a) === idOf(first))) {
    return { content: 'Nothing was done: that would start in one app and end in another.', isError: true };
  }
  const action: Action = {
    name: actionName,
    ...(first ? { app: first.bundleId, appName: first.name } : {}),
    secureField: items.some((i) => i.secure),
    fromLook: true,
    detail: `${VERB[actionName] ?? actionName} ${items.map((i) => i.label).join(' to ')}${first ? ` in ${first.name}` : ''}`,
  };
  const { proceed, decision } = await deps.gate.attempt(action);
  if (!proceed) return { content: decision.reason, isError: true };

  const stopsBefore = deps.gate.stops?.();
  const steering = await deps.port.glide(points[0]!, DWELL_MS);
  if (!steering.arrived) {
    deps.felt?.(steering);
    return { content: TAKEN_BACK, isError: true };
  }
  if (deps.gate.stops?.() !== stopsBefore) return { content: 'Nothing was done: they stopped you.', isError: true };
  if (first && deps.bringForward) {
    const front = await deps.port.frontmostApp().catch(() => null);
    if (front?.bundleId !== first.bundleId) {
      await deps.bringForward(first).catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, FORWARD_MS));
    }
  }
  const after = await appsAt();
  if (!after.every((a) => idOf(a) === idOf(first))) {
    return { content: 'Nothing was done: what was there changed before you clicked.', isError: true };
  }

  // Where the action ends is where its effect shows: a menu opens under the pointer.
  const where = points[points.length - 1]!;
  const before = deps.watch ? await deps.watch.snapshot(where).catch(() => null) : null;
  try {
    await perform();
  } finally {
    deps.felt?.(steering);
  }
  let changed: string | null = null;
  if (deps.watch && before !== null) {
    await (deps.settle ? deps.settle() : new Promise<void>((resolve) => setTimeout(resolve, SETTLE_MS)));
    changed = await deps.watch.since(before, where).catch(() => null);
  }
  return { content: `${done} ${changed ?? UNREAD_AFTER}` };
}

/**
 * The one path every write in this file goes through: describe the real target, build an honest
 * `Action` from what the port actually said, ask the gate, and only then — if `proceed` is
 * true — perform it. No branch of `act_on_ui` reaches a port's mutating method any other way.
 */
async function runGated(
  actionName: string,
  deps: UiToolsDeps,
  describe: () => Promise<{ app: AppInfo | null; secure: boolean }>,
  perform: () => Promise<void>,
  successMessage: string,
): Promise<ToolResult> {
  const described = await describe();
  const action: Action = {
    name: actionName,
    ...(described.app ? { app: described.app.bundleId } : {}),
    secureField: described.secure,
  };

  const { proceed, decision } = await deps.gate.attempt(action);
  if (!proceed) return { content: decision.reason, isError: true };

  await perform();
  return { content: successMessage };
}
