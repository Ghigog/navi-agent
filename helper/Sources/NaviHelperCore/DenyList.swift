import CoreGraphics
import Foundation

/// The applications a read may not touch (NAV-159).
///
/// The list itself is not here. `shared/policy.ts` owns which applications are denied, and the
/// caller sends it with each request as `deny`; this file only enforces what it was sent, before
/// any text leaves the helper. Entries match a bundle id or an application name, ignoring case,
/// the same way the TypeScript side normalises them.
public struct DenyList: Equatable {
  private let entries: Set<String>

  public init(_ entries: [String] = []) {
    self.entries = Set(entries.map(Self.normalise).filter { !$0.isEmpty })
  }

  public var isEmpty: Bool { entries.isEmpty }

  public func denies(_ app: AppInfo?) -> Bool {
    guard let app else { return false }
    return entries.contains(Self.normalise(app.bundleId)) || entries.contains(Self.normalise(app.name))
  }

  private static func normalise(_ s: String) -> String {
    s.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  }
}

/// One on-screen window, as far as deciding who a piece of the screen belongs to.
public struct ScreenWindow {
  public var app: AppInfo?
  public var frame: CGRect
  /// The window server's layer. 0 is an ordinary application window.
  public var layer: Int
  public var alpha: Double

  public init(app: AppInfo?, frame: CGRect, layer: Int = 0, alpha: Double = 1) {
    self.app = app; self.frame = frame; self.layer = layer; self.alpha = alpha
  }
}

/// Whether any visible part of `rect` belongs to a denied application's window.
///
/// `windows` is front to back, as the window server lists them. A denied window counts at any layer
/// (password managers float panels). Only an ordinary, non-transparent window in front can hide one:
/// anything on another layer may be see-through (Navi's own overlay is), so it is not trusted to
/// cover anything. Erring this way withholds a line that could have been read, never the reverse.
func isDenied(_ rect: CGRect, windows: [ScreenWindow], deny: DenyList) -> Bool {
  guard !deny.isEmpty else { return false }
  var covers: [CGRect] = []
  for window in windows where window.alpha > 0 {
    if deny.denies(window.app) {
      var visible = [rect.intersection(window.frame)].filter(isSubstantial)
      for cover in covers { visible = visible.flatMap { subtract(cover, from: $0) } }
      if !visible.isEmpty { return true }
    } else if window.layer == 0 {
      covers.append(window.frame)
    }
  }
  return false
}

/// Slivers under a point wide are two edges touching, not something anybody can read.
private func isSubstantial(_ rect: CGRect) -> Bool {
  !rect.isNull && rect.width >= 1 && rect.height >= 1
}

/// What is left of `rect` once `cover` is laid over it: up to four pieces.
private func subtract(_ cover: CGRect, from rect: CGRect) -> [CGRect] {
  let hit = rect.intersection(cover)
  if hit.isNull || hit.isEmpty { return [rect] }
  return [
    CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: hit.minY - rect.minY),
    CGRect(x: rect.minX, y: hit.maxY, width: rect.width, height: rect.maxY - hit.maxY),
    CGRect(x: rect.minX, y: hit.minY, width: hit.minX - rect.minX, height: hit.height),
    CGRect(x: hit.maxX, y: hit.minY, width: rect.maxX - hit.maxX, height: hit.height),
  ].filter(isSubstantial)
}
