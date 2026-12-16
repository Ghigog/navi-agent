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
    if let front = frontmostPid(), let info = appInfo(forPid: front) {
      let app = AXUIElementCreateApplication(front)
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

/// One command in the front app's menus, with the key that does it ("Jump to…", "k", 0).
public struct MenuCommand: Codable, Equatable {
  public var menu: String
  public var title: String
  /// AXMenuItemCmdChar: the key, lower case, or nil when it has none.
  public var key: String?
  /// AXMenuItemCmdModifiers: 0 is ⌘ alone; 1 adds ⇧, 2 ⌥, 4 ⌃; 8 means no ⌘.
  public var modifiers: Int
  public var enabled: Bool
}

extension MenuBar {
  /// Every command in the front app's menus, one submenu deep, closed menus included: their
  /// items are in the tree with no frame, so `items()` leaves them out. An app's own way to do a
  /// thing ("Jump to…", ⌘K) is read here rather than known in advance (Nico, 16 Dec 2026).
  public func commands() -> [MenuCommand] {
    guard let front = frontmostPid() else { return [] }
    let app = AXUIElementCreateApplication(front)
    AXUIElementSetMessagingTimeout(app, 0.5)
    guard let bar = axElement(app, kAXMenuBarAttribute) else { return [] }
    var out: [MenuCommand] = []
    func walk(_ element: AXUIElement, menu: String, depth: Int) {
      for child in axElements(element, kAXChildrenAttribute) ?? [] where axString(child, kAXRoleAttribute) == (kAXMenuRole as String) {
        for entry in axElements(child, kAXChildrenAttribute) ?? [] {
          guard let title = axString(entry, kAXTitleAttribute), !title.isEmpty else { continue }
          let key = axString(entry, "AXMenuItemCmdChar").map { $0.lowercased() }.flatMap { $0.isEmpty ? nil : $0 }
          let modifiers = (axCopy(entry, "AXMenuItemCmdModifiers") as? NSNumber)?.intValue ?? 0
          out.append(MenuCommand(menu: menu, title: title, key: key, modifiers: modifiers, enabled: axBool(entry, kAXEnabledAttribute) != false))
          if depth < 1 { walk(entry, menu: "\(menu) > \(title)", depth: depth + 1) }
        }
      }
    }
    for item in axElements(bar, kAXChildrenAttribute) ?? [] {
      guard let title = axString(item, kAXTitleAttribute), !title.isEmpty, title != "Apple" else { continue }
      walk(item, menu: title, depth: 0)
    }
    return out
  }

  /// Presses a command of the front app's menus by its menu and title, as a click on it would.
  public func pressCommand(menu: String, title: String) throws {
    guard let front = frontmostPid() else { throw HelperError.actionFailed("no app is in front") }
    let app = AXUIElementCreateApplication(front)
    AXUIElementSetMessagingTimeout(app, 0.5)
    guard let bar = axElement(app, kAXMenuBarAttribute) else { throw HelperError.actionFailed("the app has no menu bar") }
    let path = menu.components(separatedBy: " > ")
    var level: [AXUIElement] = axElements(bar, kAXChildrenAttribute) ?? []
    for name in path {
      guard let next = level.first(where: { axString($0, kAXTitleAttribute) == name }) else {
        throw HelperError.actionFailed("no menu \(name)")
      }
      level = (axElements(next, kAXChildrenAttribute) ?? [])
        .filter { axString($0, kAXRoleAttribute) == (kAXMenuRole as String) }
        .flatMap { axElements($0, kAXChildrenAttribute) ?? [] }
    }
    guard let entry = level.first(where: { axString($0, kAXTitleAttribute) == title }) else {
      throw HelperError.actionFailed("no command \(title)")
    }
    let err = AXUIElementPerformAction(entry, kAXPressAction as CFString)
    guard err == .success else { throw HelperError.actionFailed("the command did not press (\(err.rawValue))") }
  }
}
