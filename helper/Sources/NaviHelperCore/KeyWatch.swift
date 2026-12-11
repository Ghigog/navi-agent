import CoreGraphics
import Foundation

/// Her one key: a modifier pressed on its own (right Option by default), watched so that a
/// double tap opens her pill and a double tap held down is talking to her.
///
/// Electron's `globalShortcut` cannot see a modifier alone, and it never sees a release, so this
/// lives here. It reports three things and nothing else: the watched key went `down`, came `up`,
/// or something else was pressed while it was down (`chord`, as in Option+E for an accent). Which
/// other key that was is never read, let alone sent: this is not a keyboard log.
///
/// The tap only listens. Every event is passed on unchanged, so the key still does whatever else
/// it does: another app that also reacts to a double Option (the Claude app's quick entry does)
/// reacts too, and that is that app's setting to change. Holding events back to stop it would
/// leave modifiers stuck in every other app.
///
/// An active tap is tried first because the Accessibility grant the helper already has covers it;
/// a listen-only tap would need Input Monitoring, a second prompt, and is only the fallback.
public final class KeyWatch {
  public enum Key: String {
    case rightOption, rightCommand, fn

    /// The virtual key code macOS gives the key in its `flagsChanged` events.
    var keycode: Int64 {
      switch self {
      case .rightOption: return 61
      case .rightCommand: return 54
      case .fn: return 63
      }
    }

    /// Whether the key is down, from the device-dependent flag bits (`NX_DEVICERALTKEYMASK`,
    /// `NX_DEVICERCMDKEYMASK`), so the left key of the pair never counts.
    func isDown(_ flags: CGEventFlags) -> Bool {
      switch self {
      case .rightOption: return flags.rawValue & 0x40 != 0
      case .rightCommand: return flags.rawValue & 0x10 != 0
      case .fn: return flags.contains(.maskSecondaryFn)
      }
    }
  }

  /// The globe key also arrives as a key event of its own; it is the fn key, not a chord.
  private static let globeKeycode: Int64 = 179

  private let lock = NSLock()
  private var key: Key?
  private var down = false
  private var tap: CFMachPort?
  /// Events go out from here, in order, so a full stdout pipe never stalls the tap's thread.
  private let queue = DispatchQueue(label: "navi-key-watch.emit")
  private let emit: (JSONValue) -> Void

  public init(emit: @escaping (JSONValue) -> Void) {
    self.emit = emit
  }

  /// Watches `key`, or nothing when nil. Returns whether a tap is running.
  public func watch(_ key: Key?) -> Bool {
    lock.lock()
    self.key = key
    down = false
    let running = tap != nil
    lock.unlock()
    if key == nil || running { return running }
    return start()
  }

  private func start() -> Bool {
    let mask: CGEventMask =
      (1 << CGEventType.flagsChanged.rawValue) | (1 << CGEventType.keyDown.rawValue)
      | (1 << CGEventType.leftMouseDown.rawValue) | (1 << CGEventType.rightMouseDown.rawValue)
    let me = Unmanaged.passUnretained(self).toOpaque()
    let callback: CGEventTapCallBack = { _, type, event, info in
      if let info { Unmanaged<KeyWatch>.fromOpaque(info).takeUnretainedValue().handle(type, event) }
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
    thread.name = "navi-key-watch"
    thread.start()
    return true
  }

  private func handle(_ type: CGEventType, _ event: CGEvent) {
    lock.lock()
    defer { lock.unlock() }
    // macOS switches a tap off when it thinks it is slow; it is switched straight back on.
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
      if let tap { CGEvent.tapEnable(tap: tap, enable: true) }
      return
    }
    guard let key else { return }
    switch type {
    case .flagsChanged:
      if event.getIntegerValueField(.keyboardEventKeycode) == key.keycode {
        let isDown = key.isDown(event.flags)
        if isDown != down {
          down = isDown
          send(isDown ? "down" : "up")
        }
      } else if down {
        send("chord")
      }
    case .keyDown:
      if down && !(key == .fn && event.getIntegerValueField(.keyboardEventKeycode) == Self.globeKeycode) {
        send("chord")
      }
    default:
      if down { send("chord") }
    }
  }

  private func send(_ kind: String) {
    let emit = self.emit
    queue.async { emit(.object(["event": "key", "kind": .string(kind)])) }
  }
}
