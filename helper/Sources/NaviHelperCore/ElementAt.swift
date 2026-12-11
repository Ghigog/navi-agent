import ApplicationServices
import Foundation

/// "What is under this point?" (NAV-159).
///
/// The decisions — what a secure field may say, which neighbours count, which applications are
/// never read — are made against `ElementSource`, so a test can hand them a tree that is not on
/// any screen. `AXElementSource` at the bottom is the only part that talks to macOS.
///
/// Every coordinate is a global screen point with a top-left origin, which is what the
/// accessibility API speaks natively: no Retina scale or display offset is applied.
public protocol ElementSource {
  associatedtype Node
  func hit(x: Double, y: Double) -> Node?
  /// A text attribute, by its `AX…` name.
  func string(_ node: Node, _ attribute: String) -> String?
  func frame(_ node: Node) -> Frame
  func parent(_ node: Node) -> Node?
  func children(_ node: Node) -> [Node]
  func app(_ node: Node) -> AppInfo?
  func same(_ a: Node, _ b: Node) -> Bool
  /// Asks the node's application to build its accessibility tree, if it holds it back until
  /// asked. True when it was switched on just now, so the point is worth hitting again.
  func wake(_ node: Node) -> Bool
}

public extension ElementSource {
  func wake(_ node: Node) -> Bool { false }
}

public struct WindowSummary: Equatable {
  public var title: String?
  public var frame: Frame
}

public struct ElementInfo: Equatable {
  public var role: UiRole
  public var title: String?
  public var value: String?
  public var description: String?
  public var frame: Frame
  public var app: AppInfo?
  public var window: WindowSummary?

  /// A secure field is its role and its frame, and the encoding is where that is guaranteed: no
  /// other key is written for one, whatever the struct happens to hold.
  var json: JSONValue {
    let base: [String: JSONValue] = ["role": .string(role.rawValue), "frame": toJSONValue(frame)]
    guard role != .secureField else { return .object(base) }
    var out = base
    out["title"] = title.map(JSONValue.string) ?? .null
    out["value"] = value.map(JSONValue.string) ?? .null
    out["description"] = description.map(JSONValue.string) ?? .null
    out["app"] = app.map(toJSONValue) ?? .null
    out["window"] = window.map { w in
      .object(["title": w.title.map(JSONValue.string) ?? .null, "frame": toJSONValue(w.frame)])
    } ?? .null
    return .object(out)
  }
}

public struct ElementAtResult: Equatable {
  public var element: ElementInfo?
  /// Nearest first.
  public var neighbours: [ElementInfo]

  var json: JSONValue {
    .object(["element": element?.json ?? .null, "neighbours": .array(neighbours.map(\.json))])
  }
}

public struct ElementFinder<Source: ElementSource> {
  public static var maxNeighbours: Int { 40 }
  /// A text area's value is its whole document; this is far more than any caller shows.
  public static var maxTextLength: Int { 2000 }

  private let source: Source
  private let maxVisited: Int
  private let timeBudget: TimeInterval

  public init(source: Source, maxVisited: Int = 3000, timeBudget: TimeInterval = 1.5) {
    self.source = source
    self.maxVisited = maxVisited
    self.timeBudget = timeBudget
  }

  public func find(x: Double, y: Double, radius: Double, deny: DenyList) throws -> ElementAtResult {
    guard var hit = source.hit(x: x, y: y) else { return ElementAtResult(element: nil, neighbours: []) }
    // Before a single attribute is read.
    let hitApp = source.app(hit)
    if deny.denies(hitApp) { throw HelperError.appDenied(hitApp?.name ?? "That application") }
    // An Electron app's first answer is its bare window; once woken, the point has a button under it.
    if source.wake(hit), let again = source.hit(x: x, y: y), !deny.denies(source.app(again)) { hit = again }

    // The element and its ancestors, innermost first, stopping short of the application.
    var chain = [hit]
    var current = hit
    while chain.count < 100, let up = source.parent(current), source.string(up, "AXRole") != "AXApplication" {
      chain.append(up)
      current = up
    }

    // A hit inside a secure field (its inner text view, say) is the secure field.
    let subjectIndex = chain.lastIndex(where: isSecure) ?? 0
    let subject = chain[subjectIndex]

    // The nearest window or, for what lives outside one (the desktop, a menu), the outermost
    // ancestor there is.
    let windowIndex = chain.firstIndex { ["AXWindow", "AXSheet", "AXDrawer"].contains(source.string($0, "AXRole") ?? "") }
    let root = chain[windowIndex ?? chain.count - 1]
    let window = windowIndex.map { index in
      WindowSummary(title: text(chain[index], "AXTitle"), frame: source.frame(chain[index]))
    }

    let ancestors = Array(chain[subjectIndex...])  // the subject among them
    return ElementAtResult(
      element: describe(subject, window: window, deny: deny),
      neighbours: neighbours(
        under: root, excluding: ancestors, x: x, y: y, radius: radius, window: window, deny: deny)
    )
  }

  private func isSecure(_ node: Source.Node) -> Bool {
    source.string(node, "AXSubrole") == "AXSecureTextField" || source.string(node, "AXRole") == "AXSecureTextField"
  }

  private func text(_ node: Source.Node, _ attribute: String) -> String? {
    guard let raw = source.string(node, attribute) else { return nil }
    if raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return nil }
    return String(raw.prefix(Self.maxTextLength))
  }

  /// Nil for something belonging to a denied application — a hosted view can come from another
  /// process than the window around it.
  private func describe(_ node: Source.Node, window: WindowSummary?, deny: DenyList) -> ElementInfo? {
    let app = source.app(node)
    if deny.denies(app) { return nil }
    let frame = source.frame(node)
    // Returns before any text attribute is asked for, so a password is never even read.
    if isSecure(node) { return ElementInfo(role: .secureField, frame: frame) }
    return ElementInfo(
      role: neutralRole(role: source.string(node, "AXRole"), subrole: source.string(node, "AXSubrole")),
      title: text(node, "AXTitle"),
      value: text(node, "AXValue"),
      description: text(node, "AXDescription") ?? text(node, "AXHelp"),
      frame: frame, app: app, window: window
    )
  }

  /// Breadth-first under `root`, bounded in nodes and in time because a real window can hold tens
  /// of thousands of elements and every read is a round trip to another process.
  private func neighbours(
    under root: Source.Node, excluding: [Source.Node], x: Double, y: Double, radius: Double,
    window: WindowSummary?, deny: DenyList
  ) -> [ElementInfo] {
    let deadline = Date().addingTimeInterval(timeBudget)
    var found: [(distance: Double, area: Double, info: ElementInfo)] = []
    var queue = [root]
    var next = 0

    while next < queue.count, next < maxVisited, Date() < deadline {
      let node = queue[next]
      next += 1

      let frame = source.frame(node)
      let hasArea = frame.width > 0 && frame.height > 0
      let away = distance(from: x, y, to: frame)
      let isAncestor = excluding.contains { source.same($0, node) }
      // A container wholly outside the radius has nothing visible inside it. One with no size says
      // nothing about where its children are, and an ancestor of the hit is known to hold it
      // whatever its frame says (a full-screen toolbar sits outside its window's), so both are
      // still walked.
      if hasArea && away > radius && !isAncestor { continue }

      let secure = isSecure(node)
      if hasArea, away <= radius, !isAncestor,
        let info = describe(node, window: window, deny: deny),
        secure || info.title != nil || info.value != nil || info.description != nil
      {
        found.append((away, frame.width * frame.height, info))
      }

      // Nothing inside a secure field is ever walked.
      if !secure { queue.append(contentsOf: source.children(node)) }
    }

    return found
      .sorted { ($0.distance, $0.area) < ($1.distance, $1.area) }
      .prefix(Self.maxNeighbours)
      .map(\.info)
  }

  private func distance(from x: Double, _ y: Double, to frame: Frame) -> Double {
    let dx = max(frame.x - x, 0, x - (frame.x + frame.width))
    let dy = max(frame.y - y, 0, y - (frame.y + frame.height))
    return (dx * dx + dy * dy).squareRoot()
  }
}

/// The real accessibility tree.
public struct AXElementSource: ElementSource {
  public init() {}

  public func hit(x: Double, y: Double) -> AXUIElement? {
    var element: AXUIElement?
    let err = AXUIElementCopyElementAtPosition(systemWideElement, Float(x), Float(y), &element)
    return err == .success ? element : nil
  }

  public func string(_ node: AXUIElement, _ attribute: String) -> String? { axString(node, attribute) }
  public func frame(_ node: AXUIElement) -> Frame { axFrame(node) }
  public func parent(_ node: AXUIElement) -> AXUIElement? { axElement(node, kAXParentAttribute) }
  public func children(_ node: AXUIElement) -> [AXUIElement] { axElements(node, kAXChildrenAttribute) ?? [] }
  public func app(_ node: AXUIElement) -> AppInfo? { appInfo(for: node) }
  public func same(_ a: AXUIElement, _ b: AXUIElement) -> Bool { CFEqual(a, b) }
  public func wake(_ node: AXUIElement) -> Bool { pidOf(node).map { wakeAccessibility(pid: $0) } ?? false }
}
