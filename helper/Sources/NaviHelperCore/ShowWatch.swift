import ApplicationServices
import CoreGraphics
import Foundation

/// "Show me" (Nico, 16 Dec 2026): while they show her how to do something, what they did, as
/// steps her own tools can do again: a click names the item under the pointer, a key is a key
/// with ⌘ or one of Return, Tab, Escape and the arrows, and typing says which field it went into.
///
/// What was typed never leaves here, except as whether it was the words they asked for: a
/// message is not hers to keep. Nothing typed into a password field is looked at. It runs only
/// between `start` and `stop`, which the app calls after they agreed to show her, and the tap
/// only listens: every event goes on unchanged.
public final class ShowWatch {
  private let lock = NSLock()
  private var tap: CFMachPort?
  private var watching = false
  private var words = ""
  private var typed = ""
  private var typedInto: (role: String, name: String?, app: AppInfo?)?
  private var secureTyping = false
  private let queue = DispatchQueue(label: "navi-show-watch.emit")
  private let emit: (JSONValue) -> Void

  public init(emit: @escaping (JSONValue) -> Void) {
    self.emit = emit
  }

  /// Starts watching; `words` is what they asked for, the only typing that may be named.
  public func start(words: String) -> Bool {
    lock.lock()
    self.words = Self.fold(words)
    typed = ""
    typedInto = nil
    secureTyping = false
    watching = true
    let running = tap != nil
    lock.unlock()
    return running || startTap()
  }

  /// Stops watching, after saying what was being typed.
  public func stop() {
    lock.lock()
    flushTyping()
    watching = false
    lock.unlock()
  }

  private static func fold(_ s: String) -> String {
    s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
      .trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private static let named: [Int64: String] = [36: "return", 76: "return", 48: "tab", 53: "escape", 123: "left", 124: "right", 125: "down", 126: "up"]

  private func startTap() -> Bool {
    let mask: CGEventMask = (1 << CGEventType.keyDown.rawValue) | (1 << CGEventType.leftMouseDown.rawValue)
    let me = Unmanaged.passUnretained(self).toOpaque()
    let callback: CGEventTapCallBack = { _, type, event, info in
      if let info { Unmanaged<ShowWatch>.fromOpaque(info).takeUnretainedValue().handle(type, event) }
      return Unmanaged.passUnretained(event)
    }
    guard
      let port = CGEvent.tapCreate(
        tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .defaultTap,
        eventsOfInterest: mask, callback: callback, userInfo: me)
        ?? CGEvent.tapCreate(
          tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .listenOnly,
          eventsOfInterest: mask, callback: callback, userInfo: me)
    else { return false }
    lock.lock()
    tap = port
    lock.unlock()
    let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, port, 0)
    let thread = Thread {
      CFRunLoopAddSource(CFRunLoopGetCurrent(), source, .commonModes)
      CGEvent.tapEnable(tap: port, enable: true)
      CFRunLoopRun()
    }
    thread.name = "navi-show-watch"
    thread.start()
    return true
  }

  private func handle(_ type: CGEventType, _ event: CGEvent) {
    lock.lock()
    defer { lock.unlock() }
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
      if let tap { CGEvent.tapEnable(tap: tap, enable: true) }
      return
    }
    guard watching else { return }
    switch type {
    case .leftMouseDown:
      flushTyping()
      let at = event.location
      queue.async { [weak self] in self?.click(at) }
    case .keyDown:
      let code = event.getIntegerValueField(.keyboardEventKeycode)
      let flags = event.flags
      let command = flags.contains(.maskCommand)
      if let name = Self.named[code], !command {
        flushTyping()
        send(["kind": .string("key"), "combo": .string(Self.combo(flags, name))])
      } else if command {
        flushTyping()
        if let key = Self.character(event) { send(["kind": .string("key"), "combo": .string(Self.combo(flags, key))]) }
      } else if let char = Self.character(event) {
        if typedInto == nil {
          let focus = AXTree.focusedNow()
          secureTyping = focus?.role == UiRole.secureField.rawValue
          typedInto = focus ?? (role: "other", name: nil, app: nil)
        }
        if code == 51 { if !typed.isEmpty { typed.removeLast() } } else if !secureTyping { typed.append(char) }
      }
    default:
      break
    }
  }

  private static func character(_ event: CGEvent) -> String? {
    var length = 0
    var chars = [UniChar](repeating: 0, count: 4)
    event.keyboardGetUnicodeString(maxStringLength: 4, actualStringLength: &length, unicodeString: &chars)
    guard length > 0 else { return nil }
    let s = String(utf16CodeUnits: chars, count: length)
    return s.unicodeScalars.allSatisfy({ CharacterSet.controlCharacters.contains($0) }) ? nil : s.lowercased()
  }

  private static func combo(_ flags: CGEventFlags, _ key: String) -> String {
    var parts: [String] = []
    if flags.contains(.maskCommand) { parts.append("cmd") }
    if flags.contains(.maskControl) { parts.append("ctrl") }
    if flags.contains(.maskAlternate) { parts.append("alt") }
    if flags.contains(.maskShift) { parts.append("shift") }
    return (parts + [key]).joined(separator: "+")
  }

  /// What was typed, said as the field and whether it was their words; the text itself never.
  private func flushTyping() {
    guard let into = typedInto else { return }
    // The name, or the start of it, or the name with more of it (trial 20: what was typed did not
    // read as the name exactly): still only a yes or no ever leaves here.
    let t = Self.fold(typed)
    let matches = !secureTyping && !words.isEmpty && t.count >= 3 && (t == words || words.hasPrefix(t) || t.hasPrefix(words))
    var out: [String: JSONValue] = [
      "kind": .string("typed"),
      "role": .string(into.role),
      "matches": .bool(matches),
      // How many letters, never which: says whether the typing was seen at all.
      "letters": .number(Double(t.count)),
      "secure": .bool(secureTyping),
    ]
    if let name = into.name { out["name"] = .string(name) }
    if let app = into.app { out["app"] = toJSONValue(app) }
    send(out)
    typed = ""
    typedInto = nil
    secureTyping = false
  }

  /// The item under the pointer, named as a look names it: the nearest one with a name.
  private func click(_ at: CGPoint) {
    var element: AXUIElement?
    guard AXUIElementCopyElementAtPosition(systemWideElement, Float(at.x), Float(at.y), &element) == .success, var node = element else {
      send(["kind": .string("click"), "role": .string("other")])
      return
    }
    for _ in 0..<6 {
      let role = neutralRole(role: axString(node, kAXRoleAttribute), subrole: axString(node, kAXSubroleAttribute))
      let name = [axString(node, kAXTitleAttribute), axString(node, kAXDescriptionAttribute), role == .secureField ? nil : axString(node, kAXValueAttribute)]
        .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty }
      if let name {
        var out: [String: JSONValue] = ["kind": .string("click"), "role": .string(role.rawValue), "name": .string(String(name.prefix(200)))]
        if let app = appInfo(for: node) { out["app"] = toJSONValue(app) }
        send(out)
        return
      }
      guard let up = axElement(node, kAXParentAttribute) else { break }
      node = up
    }
    send(["kind": .string("click"), "role": .string("other")])
  }

  private func send(_ fields: [String: JSONValue]) {
    let emit = self.emit
    var body = fields
    body["event"] = .string("show")
    queue.async { emit(.object(body)) }
  }
}

extension AXTree {
  /// What has keyboard focus, without a tree: for `ShowWatch`, which has none.
  static func focusedNow() -> (role: String, name: String?, app: AppInfo?)? {
    guard let focused = axElement(systemWideElement, kAXFocusedUIElementAttribute) else { return nil }
    let role = neutralRole(role: axString(focused, kAXRoleAttribute), subrole: axString(focused, kAXSubroleAttribute))
    let named = [axString(focused, kAXTitleAttribute), axString(focused, kAXDescriptionAttribute)]
      .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty }
    return (role.rawValue, named, appInfo(for: focused))
  }
}
