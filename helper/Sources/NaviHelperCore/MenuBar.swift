import ApplicationServices
import AppKit
import Foundation

/// The menu bar, as accessibility names it: the app in front's menus ("File", "Edit") and every
/// app's status icons on the right (Wi-Fi, Battery, Tailscale). None of it is in a window, so a
/// look at the screen or a window never had it, and its icons carry no text for OCR to read.
public final class MenuBar {
  /// How long one app may take to answer. The default is six seconds, and a hung app in the
  /// list would stall the whole look.
  private static let timeout: Float = 0.25

  public init() {}

  public func items() -> [MenuBarItem] {
    var out: [MenuBarItem] = []
    if let front = NSWorkspace.shared.frontmostApplication, let info = appInfo(forPid: front.processIdentifier) {
      let app = AXUIElementCreateApplication(front.processIdentifier)
      AXUIElementSetMessagingTimeout(app, Self.timeout)
      if let bar = axElement(app, kAXMenuBarAttribute) {
        for item in axElements(bar, kAXChildrenAttribute) ?? [] {
          guard let title = axString(item, kAXTitleAttribute), !title.isEmpty else { continue }
          let frame = axFrame(item)
          guard frame.width > 0, frame.height > 0 else { continue }
          out.append(MenuBarItem(kind: "menu", title: title, app: info, frame: frame))
          // An open menu's items, so "open the File menu, then New Window" can be done by id.
          for entry in WindowList.menuItems(of: item) {
            out.append(MenuBarItem(kind: "menu item", title: entry.title, app: info, frame: entry.frame))
          }
        }
      }
    }
    for running in NSWorkspace.shared.runningApplications where running.activationPolicy != .prohibited || isMenuExtraHost(running) {
      guard let info = appInfo(forPid: running.processIdentifier) else { continue }
      let app = AXUIElementCreateApplication(running.processIdentifier)
      AXUIElementSetMessagingTimeout(app, Self.timeout)
      guard let extras = axElement(app, "AXExtrasMenuBar") else { continue }
      for item in axElements(extras, kAXChildrenAttribute) ?? [] {
        let frame = axFrame(item)
        guard frame.width > 0, frame.height > 0 else { continue }
        // Status icons rarely have a title; their description is what VoiceOver reads ("Wi-Fi").
        let named = [axString(item, kAXTitleAttribute), axString(item, kAXDescriptionAttribute), axString(item, kAXHelpAttribute)]
          .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
          .first { !$0.isEmpty }
        out.append(MenuBarItem(kind: "status", title: named ?? info.name, app: info, frame: frame))
        for entry in WindowList.menuItems(of: item) {
          out.append(MenuBarItem(kind: "menu item", title: entry.title, app: info, frame: entry.frame))
        }
      }
    }
    return out
  }

  /// Control Center and SystemUIServer hold the system's own status icons and are `.prohibited`.
  private func isMenuExtraHost(_ app: NSRunningApplication) -> Bool {
    ["com.apple.controlcenter", "com.apple.systemuiserver"].contains(app.bundleIdentifier ?? "")
  }
}
