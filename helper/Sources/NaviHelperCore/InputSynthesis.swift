import ApplicationServices
import AppKit
import CoreGraphics
import Foundation

/// Actuation. Two families:
///
///  - `clickElement`/`setValue` act on an `AXUIElement` directly — `AXPress`, value-setting —
///    which is precise and survives scrolling/resizing because it never touches a coordinate.
///  - `clickPoint`/`typeText`/`key`/`scroll` synthesize real `CGEvent`s, for the canvas-drawn UIs
///    the accessibility tree does not describe at all (the ticket's own fallback case).
///
/// Stateless, same as the rest of this target: every call is fully described by its arguments,
/// nothing here remembers what the previous call did.
public final class InputSynthesis {
  private let registry: ElementRegistry

  public init(registry: ElementRegistry) { self.registry = registry }

  public func clickElement(handle: String) throws {
    guard let element = registry.resolve(handle) else { throw HelperError.elementGone }
    guard elementIsAlive(element) else { throw HelperError.elementGone }
    if canPress(element) {
      let err = AXUIElementPerformAction(element, kAXPressAction as CFString)
      guard err == .success else { throw HelperError.actionFailed("AXPress returned \(err.rawValue)") }
      return
    }
    // A row's name is often a static text inside it that cannot be pressed (Slack, 16 Dec 2026).
    // Of up to five enclosing elements that can be pressed, the first whose own title or
    // description says the same name is pressed: in Slack that is the DM row ("You to Nora
    // Alves: …"), not the untitled group just around the text, which takes a press and does
    // nothing. With none that says it, the nearest that can be pressed.
    let said = [kAXTitleAttribute, kAXValueAttribute, kAXDescriptionAttribute]
      .compactMap { axString(element, $0 as String) }
      .first { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    var pressable: [AXUIElement] = []
    var current = axElement(element, kAXParentAttribute)
    for _ in 0..<5 {
      guard let node = current else { break }
      if canPress(node) { pressable.append(node) }
      current = axElement(node, kAXParentAttribute)
    }
    let naming = pressable.first { node in
      guard let said else { return false }
      return [kAXTitleAttribute, kAXDescriptionAttribute]
        .compactMap { axString(node, $0 as String) }
        .contains { $0.localizedCaseInsensitiveContains(said) }
    }
    guard let target = naming ?? pressable.first else {
      throw HelperError.actionFailed("it cannot be pressed, and nothing around it can")
    }
    let err = AXUIElementPerformAction(target, kAXPressAction as CFString)
    guard err == .success else { throw HelperError.actionFailed("AXPress returned \(err.rawValue)") }
  }

  private func canPress(_ element: AXUIElement) -> Bool {
    var names: CFArray?
    guard AXUIElementCopyActionNames(element, &names) == .success, let list = names as? [String] else { return false }
    return list.contains(kAXPressAction as String)
  }

  public func setValue(handle: String, text: String) throws {
    guard let element = registry.resolve(handle) else { throw HelperError.elementGone }
    guard elementIsAlive(element) else { throw HelperError.elementGone }
    let err = AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, text as CFTypeRef)
    guard err == .success else { throw HelperError.actionFailed("setting the value returned \(err.rawValue)") }
  }

  public func clickPoint(x: Double, y: Double) throws {
    try press(at: CGPoint(x: x, y: y), down: .leftMouseDown, up: .leftMouseUp, button: .left)
  }

  /// A right-click, which opens the context menu of whatever is under the point.
  public func rightClickPoint(x: Double, y: Double) throws {
    try press(at: CGPoint(x: x, y: y), down: .rightMouseDown, up: .rightMouseUp, button: .right)
  }

  public struct Steering {
    public var arrived: Bool
    public var handMs: Double
    public var yank: (speed: Double, x: Double, y: Double)?
  }

  /// Their hand moving the pointer faster than this, in points a second, is them taking it back.
  /// A resting hand's tremor is a few tens of points a second; a deliberate yank is thousands.
  public static let jerkSpeed: Double = 1200

  /// Drives the real pointer from wherever it is to `to`, visibly, then rests on it for `dwellMs`
  /// so they can see what she is about to click. Their hand stays in charge, like a driver's in a
  /// car that steers itself: small movements are overridden and she carries on, but a jerk faster
  /// than `jerkSpeed`, or any mouse button going down, stops her at once. Returns false when they
  /// took it back. Also says how long their hand was felt on the mouse, and how hard the yank
  /// was, which her touch sense takes as a pat and a hit.
  ///
  /// Moves are posted as `mouseMoved` events rather than warps, so the app under the pointer sees
  /// it arrive (hover states, tooltips), as it would a hand.
  public func glide(to: CGPoint, dwellMs: Double) throws -> Steering {
    guard let from = CGEvent(source: nil)?.location else { throw HelperError.actionFailed("could not read the pointer's position") }
    let distance = ((to.x - from.x) * (to.x - from.x) + (to.y - from.y) * (to.y - from.y)).squareRoot()
    let travel = min(0.9, 0.25 + distance / 2000)
    let total = travel + max(0, dwellMs) / 1000
    let start = Date()
    var expected = from
    var last = start
    var handMs = 0.0
    // A hand is a pointer that keeps going its own way: off the path in two samples running, and
    // moving between them. One sample off, or a pointer held still off the path, is the system's
    // (16 Dec 2026: her first glide of a session was taken for a hard hit, with nobody at the Mac).
    var seen: CGPoint? = nil
    var offBefore = false
    while true {
      usleep(10_000)
      let now = Date()
      let dt = max(0.001, now.timeIntervalSince(last))
      last = now
      for button in [CGMouseButton.left, .right, .center] where CGEventSource.buttonState(.combinedSessionState, button: button) {
        return Steering(arrived: false, handMs: handMs, yank: nil)
      }
      if let here = CGEvent(source: nil)?.location {
        let dx = here.x - expected.x, dy = here.y - expected.y
        let moved = (dx * dx + dy * dy).squareRoot()
        let stirred = seen.map { (here.x - $0.x) * (here.x - $0.x) + (here.y - $0.y) * (here.y - $0.y) >= 1 } ?? true
        let off = moved / dt > InputSynthesis.jerkSpeed && stirred
        if off && offBefore {
          return Steering(arrived: false, handMs: handMs, yank: (speed: moved / dt, x: dx / moved, y: dy / moved))
        }
        offBefore = off
        seen = here
        if moved >= 0.5 { handMs += dt * 1000 }
      }
      let elapsed = now.timeIntervalSince(start)
      let t = min(1, elapsed / travel)
      let eased = t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2
      let p = CGPoint(x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased)
      guard let move = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left)
      else { throw HelperError.actionFailed("could not create a mouse event") }
      move.post(tap: .cghidEventTap)
      expected = p
      if elapsed >= total { return Steering(arrived: true, handMs: handMs, yank: nil) }
    }
  }

  /// Presses at `from`, moves to `to` in small steps with the button held, and lets go. The steps
  /// and the short pauses are what an app needs to see a drag rather than a jump: text selection
  /// in most apps ignores a press and release that arrive with nothing in between.
  public func dragPoints(from: CGPoint, to: CGPoint) throws {
    guard let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: from, mouseButton: .left)
    else { throw HelperError.actionFailed("could not create a mouse event") }
    down.post(tap: .cghidEventTap)
    usleep(50_000)
    let steps = 12
    for i in 1...steps {
      let t = Double(i) / Double(steps)
      let p = CGPoint(x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t)
      guard let drag = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: p, mouseButton: .left)
      else { break }
      drag.post(tap: .cghidEventTap)
      usleep(15_000)
    }
    guard let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: to, mouseButton: .left)
    else { throw HelperError.actionFailed("could not create a mouse event") }
    up.post(tap: .cghidEventTap)
  }

  private func press(at point: CGPoint, down downType: CGEventType, up upType: CGEventType, button: CGMouseButton) throws {
    guard
      let down = CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: point, mouseButton: button),
      let up = CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: point, mouseButton: button)
    else { throw HelperError.actionFailed("could not create a mouse event") }
    down.post(tap: .cghidEventTap)
    up.post(tap: .cghidEventTap)
  }

  public func scroll(dx: Double, dy: Double) throws {
    guard
      let event = CGEvent(
        scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
        wheel1: Int32(dy.rounded()), wheel2: Int32(dx.rounded()), wheel3: 0
      )
    else { throw HelperError.actionFailed("could not create a scroll event") }
    event.post(tap: .cghidEventTap)
  }

  /// The furthest one call may move the pointer, in points. A nuzzle is a few; nothing here may
  /// throw it across the screen.
  public static let maxNudge: Double = 12

  /// Moves the pointer by (dx, dy) from wherever it is now: Navi pressing back against their hand
  /// (emotions.md §14). Relative on purpose, read here at the moment of moving, so a stale position
  /// from the caller cannot yank it. Returns false, having done nothing, while any mouse button is
  /// down (a drag or a click in progress is theirs) or when the move would leave every display.
  ///
  /// A warp posts no mouse event and needs no permission. macOS then ignores the physical mouse
  /// for a quarter of a second unless it is re-associated, which is what the second call is for.
  public func nudgeCursor(dx: Double, dy: Double) throws -> Bool {
    let length = (dx * dx + dy * dy).squareRoot()
    guard length.isFinite, length <= InputSynthesis.maxNudge else {
      throw HelperError.invalidParams("a nudge moves the pointer at most \(Int(InputSynthesis.maxNudge)) points")
    }
    guard length > 0 else { return false }
    for button in [CGMouseButton.left, .right, .center] where CGEventSource.buttonState(.combinedSessionState, button: button) {
      return false
    }
    guard let here = CGEvent(source: nil)?.location else { throw HelperError.actionFailed("could not read the pointer's position") }
    let to = CGPoint(x: here.x + dx, y: here.y + dy)
    var onDisplays: UInt32 = 0
    guard CGGetDisplaysWithPoint(to, 0, nil, &onDisplays) == .success, onDisplays > 0 else { return false }
    let err = CGWarpMouseCursorPosition(to)
    CGAssociateMouseAndMouseCursorPosition(1)
    guard err == .success else { throw HelperError.actionFailed("moving the pointer returned \(err.rawValue)") }
    return true
  }

  /// Types real text by handing whole characters to the OS rather than mapping each one to a
  /// virtual keycode — the keycode table is US-QWERTY-shaped and would silently mangle anything
  /// outside it (accents, CJK, emoji). `CGEventKeyboardSetUnicodeString` types exactly what was
  /// asked for regardless of keyboard layout.
  public func typeText(_ text: String) throws {
    for scalar in text.unicodeScalars {
      guard
        let down = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true),
        let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false)
      else { throw HelperError.actionFailed("could not create a keyboard event") }
      let utf16 = Array(String(scalar).utf16)
      down.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: utf16)
      up.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: utf16)
      down.post(tap: .cghidEventTap)
      up.post(tap: .cghidEventTap)
    }
  }

  /// Parses `"cmd+shift+a"`-style combos. Modifiers before the last `+`-separated token; the
  /// last token is the key, looked up in `KeyCodes.named` first (so `"return"`, `"escape"`,
  /// `"tab"` work) and falling back to the first character of a single-character token.
  public func key(_ combo: String) throws {
    let parts = combo.lowercased().split(separator: "+").map(String.init)
    guard let keyName = parts.last else { throw HelperError.invalidParams("empty key combo") }
    let modifierNames = parts.dropLast()

    var flags: CGEventFlags = []
    for name in modifierNames {
      switch name {
      case "cmd", "command": flags.insert(.maskCommand)
      case "shift": flags.insert(.maskShift)
      case "alt", "option": flags.insert(.maskAlternate)
      case "ctrl", "control": flags.insert(.maskControl)
      default: throw HelperError.invalidParams("unknown modifier \"\(name)\" in \"\(combo)\"")
      }
    }

    guard let keyCode = KeyCodes.named[keyName] ?? KeyCodes.forCharacter(keyName) else {
      throw HelperError.invalidParams("unknown key \"\(keyName)\" in \"\(combo)\"")
    }

    guard
      let down = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: true),
      let up = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: false)
    else { throw HelperError.actionFailed("could not create a keyboard event") }
    down.flags = flags
    up.flags = flags
    down.post(tap: .cghidEventTap)
    up.post(tap: .cghidEventTap)
  }
}

/// US-QWERTY virtual keycodes for the keys a `key()` combo can name. The letter/digit rows are
/// mechanical layout positions on real keyboards (true regardless of input source for a physical
/// shortcut like ⌘A), which is the right table for `key()` — as opposed to `typeText`, which
/// must not go through keycodes at all; see its doc comment.
enum KeyCodes {
  static let named: [String: CGKeyCode] = [
    "return": 36, "enter": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51,
    "escape": 53, "esc": 53, "left": 123, "right": 124, "down": 125, "up": 126,
    "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97,
    "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
  ]

  private static let characters: [Character: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
    "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "9": 25, "7": 26, "8": 28, "0": 29,
    "-": 27, "=": 24, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35,
    "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47,
  ]

  static func forCharacter(_ name: String) -> CGKeyCode? {
    guard name.count == 1, let ch = name.first else { return nil }
    return characters[ch]
  }
}
