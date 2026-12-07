import ApplicationServices
import AppKit
import Foundation

/// One window of an app, with where its title-bar buttons are, so she can fly to the one she is
/// about to press. A button the window does not have (a borderless game window) is absent.
public struct AppWindow: Codable, Equatable {
  public var id: String
  public var title: String
  public var frame: Frame
  public var minimized: Bool
  public var fullScreen: Bool
  public var main: Bool
  public var closeButton: Frame?
  public var minimizeButton: Frame?
  public var zoomButton: Frame?
}

/// Minimizing, closing and full-screening another app's windows (`app_windows`, `window_action`).
/// Everything goes through the accessibility API, so the app does its own thing: a close is the
/// red button, which asks about unsaved work itself.
public final class WindowControl {
  private let registry: ElementRegistry

  public init(registry: ElementRegistry) { self.registry = registry }

  /// Every window the app has, minimized ones included. macOS reports no window on another Space
  /// (a full-screen window is always on one of its own), so when the app has none here but does
  /// have one somewhere, `reach` brings the app forward, which switches to that Space, and asks
  /// again once it is there.
  public func appWindows(pid: pid_t, reach: Bool) throws -> [AppWindow] {
    guard isProcessTrusted() else { throw HelperError.notTrusted }
    let here = windows(pid: pid)
    guard here.isEmpty, reach, hasWindowElsewhere(pid: pid),
      let running = NSRunningApplication(processIdentifier: pid)
    else { return here }
    if #available(macOS 14.0, *) { running.activate() } else { running.activate(options: [.activateIgnoringOtherApps]) }
    let deadline = Date().addingTimeInterval(2.0)
    while Date() < deadline {
      RunLoop.current.run(until: Date().addingTimeInterval(0.15))
      let there = windows(pid: pid)
      if !there.isEmpty {
        // The Space slide is still finishing; the buttons are where they will settle after it.
        RunLoop.current.run(until: Date().addingTimeInterval(0.4))
        return windows(pid: pid)
      }
    }
    return []
  }

  /// A normal, titled window of the app that macOS lists but is not on this Space.
  private func hasWindowElsewhere(pid: pid_t) -> Bool {
    guard let all = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: AnyObject]]
    else { return false }
    return all.contains { entry in
      (entry[kCGWindowOwnerPID as String] as? Int32) == pid
        && (entry[kCGWindowLayer as String] as? Int) == 0
        && !((entry[kCGWindowName as String] as? String) ?? "").isEmpty
    }
  }

  private func windows(pid: pid_t) -> [AppWindow] {
    let app = AXUIElementCreateApplication(pid)
    let main = axElement(app, kAXMainWindowAttribute)
    return (axElements(app, kAXWindowsAttribute) ?? []).compactMap { window in
      let role = axString(window, kAXSubroleAttribute)
      // Sheets, drawers and floating palettes are not what "the window" means.
      if let role, role != (kAXStandardWindowSubrole as String), role != "AXDialog" { return nil }
      let frame = axFrame(window)
      guard frame.width > 0, frame.height > 0 else { return nil }
      let button = { (attr: String) -> Frame? in
        guard let b = axElement(window, attr) else { return nil }
        let f = axFrame(b)
        return f.width > 0 && f.height > 0 ? f : nil
      }
      return AppWindow(
        id: registry.register(window),
        title: axString(window, kAXTitleAttribute) ?? "",
        frame: frame,
        minimized: axBool(window, kAXMinimizedAttribute) ?? false,
        fullScreen: axBool(window, "AXFullScreen") ?? false,
        main: main.map { CFEqual($0, window) } ?? false,
        closeButton: button(kAXCloseButtonAttribute),
        minimizeButton: button(kAXMinimizeButtonAttribute),
        zoomButton: button(kAXZoomButtonAttribute)
      )
    }
  }

  /// `minimize`, `restore` (un-minimize and raise), `close`, or `fullscreen`.
  public func act(handle: String, action: String) throws {
    guard let window = registry.resolve(handle), elementIsAlive(window) else { throw HelperError.windowGone }
    switch action {
    case "minimize":
      // A full-screen window cannot be minimized; it has to come out of full screen first.
      if axBool(window, "AXFullScreen") == true {
        try set(window, "AXFullScreen", false)
        let deadline = Date().addingTimeInterval(2.5)
        while Date() < deadline, axBool(window, "AXFullScreen") == true {
          RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        }
        RunLoop.current.run(until: Date().addingTimeInterval(0.8))
      }
      try set(window, kAXMinimizedAttribute, true)
    case "restore":
      try set(window, kAXMinimizedAttribute, false)
      raise(window)
    case "close":
      guard let button = axElement(window, kAXCloseButtonAttribute) else {
        throw HelperError.actionFailed("that window has no close button")
      }
      try press(button)
    case "fullscreen":
      if axBool(window, kAXMinimizedAttribute) == true {
        try set(window, kAXMinimizedAttribute, false)
        RunLoop.current.run(until: Date().addingTimeInterval(0.6))
      }
      raise(window)
      if AXUIElementSetAttributeValue(window, "AXFullScreen" as CFString, kCFBooleanTrue) == .success { return }
      // Not every window can go full screen; the green button still makes it as big as it goes.
      guard let zoom = axElement(window, kAXZoomButtonAttribute) else {
        throw HelperError.actionFailed("that window cannot be made bigger")
      }
      try press(zoom)
    default:
      throw HelperError.invalidParams("\"action\" must be minimize, restore, close or fullscreen")
    }
  }

  private func set(_ window: AXUIElement, _ attribute: String, _ on: Bool) throws {
    let err = AXUIElementSetAttributeValue(window, attribute as CFString, (on ? kCFBooleanTrue : kCFBooleanFalse)!)
    if err != .success { throw HelperError.actionFailed("macOS refused (\(err.rawValue))") }
  }

  private func press(_ element: AXUIElement) throws {
    let err = AXUIElementPerformAction(element, kAXPressAction as CFString)
    if err != .success { throw HelperError.actionFailed("macOS refused (\(err.rawValue))") }
  }

  private func raise(_ window: AXUIElement) {
    if let pid = pidOf(window), let running = NSRunningApplication(processIdentifier: pid) {
      if #available(macOS 14.0, *) { running.activate() } else { running.activate(options: [.activateIgnoringOtherApps]) }
    }
    AXUIElementSetAttributeValue(window, kAXMainAttribute as CFString, kCFBooleanTrue)
    AXUIElementPerformAction(window, kAXRaiseAction as CFString)
  }
}
