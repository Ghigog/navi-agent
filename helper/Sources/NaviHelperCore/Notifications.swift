import ApplicationServices
import AppKit
import Foundation

/// The notification banners on screen now, as accessibility reads them out of Notification
/// Center's own windows. A banner is gone in a few seconds, so a caller that wants to remember
/// one polls and keeps it; nothing here is kept.
public final class Notifications {
  private static let bundleId = "com.apple.notificationcenterui"
  /// Deep enough for a banner's texts inside its groups; a banner is a small tree.
  private static let maxDepth = 8

  public init() {}

  public func banners() -> [NotificationBanner] {
    guard let center = NSRunningApplication.runningApplications(withBundleIdentifier: Self.bundleId).first else { return [] }
    let app = AXUIElementCreateApplication(center.processIdentifier)
    AXUIElementSetMessagingTimeout(app, 0.25)
    var out: [NotificationBanner] = []
    for window in axElements(app, kAXWindowsAttribute) ?? [] {
      collect(window, depth: 0, into: &out)
    }
    return out
  }

  /// A banner is a group whose subrole names it, or failing that a group that reads as one line
  /// ("Messages, Sam, see you at 6"). Its texts, in order, are what it says.
  private func collect(_ element: AXUIElement, depth: Int, into out: inout [NotificationBanner]) {
    guard depth <= Self.maxDepth else { return }
    let subrole = axString(element, kAXSubroleAttribute) ?? ""
    if subrole.hasPrefix("AXNotificationCenter") && subrole != "AXNotificationCenterBannerStack" {
      var texts: [String] = []
      gatherText(element, depth: 0, into: &texts)
      if texts.isEmpty, let d = axString(element, kAXDescriptionAttribute), !d.isEmpty { texts = [d] }
      let frame = axFrame(element)
      if !texts.isEmpty, frame.width > 0, frame.height > 0 { out.append(NotificationBanner(texts: texts, frame: frame)) }
      return
    }
    for child in axElements(element, kAXChildrenAttribute) ?? [] {
      collect(child, depth: depth + 1, into: &out)
    }
  }

  private func gatherText(_ element: AXUIElement, depth: Int, into texts: inout [String]) {
    guard depth <= Self.maxDepth, texts.count < 6 else { return }
    if axString(element, kAXRoleAttribute) == (kAXStaticTextRole as String),
      let value = axString(element, kAXValueAttribute)?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty {
      texts.append(value)
    }
    for child in axElements(element, kAXChildrenAttribute) ?? [] {
      gatherText(child, depth: depth + 1, into: &texts)
    }
  }
}
