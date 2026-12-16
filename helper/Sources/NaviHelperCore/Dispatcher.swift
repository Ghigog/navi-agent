import ApplicationServices
import CoreGraphics
import Foundation

/// Routes a decoded `Request` to the right piece of logic and encodes its result. The only file
/// that knows the op names on the wire — `main.swift` just feeds it lines, and the test target
/// calls `handle(_:)` directly, skipping the stdio round-trip entirely.
public final class Dispatcher {
  private let registry = ElementRegistry()
  private lazy var windows = WindowList(registry: registry)
  private lazy var tree = AXTree(registry: registry)
  private lazy var input = InputSynthesis(registry: registry)
  private lazy var control = WindowControl(registry: registry)
  private lazy var menuBar = MenuBar()
  private lazy var page = Page()
  private lazy var notifications = Notifications()
  private lazy var keyWatch = KeyWatch(emit: { [weak self] event in self?.emit?(event) })
  private lazy var showWatch = ShowWatch(emit: { [weak self] event in self?.emit?(event) })

  /// Writes a line that answers no request: the watched key's events (`KeyWatch`). `main.swift`
  /// sets it; with nothing set they go nowhere.
  public var emit: ((JSONValue) -> Void)?

  public init() {}

  public func handle(_ request: Request) -> Response {
    do {
      return try route(request)
    } catch let error as HelperError {
      return .failure(request.id, code: error.code, message: error.message)
    } catch {
      return .failure(request.id, code: "internal_error", message: "\(error)")
    }
  }

  private func route(_ request: Request) throws -> Response {
    switch request.op {
    case "status":
      return .success(request.id, .object(["trusted": .bool(isProcessTrusted())]))

    case "request_trust":
      return .success(request.id, .object(["trusted": .bool(requestProcessTrust())]))

    case "request_capture":
      return .success(request.id, .object(["granted": .bool(requestCaptureAccess())]))

    case "page":
      // The web page in a window, in the page's own order (`Page`). No page there: `page` is null.
      let deny = try denyList(request.params)
      guard isProcessTrusted() else { throw HelperError.notTrusted }
      let window: AXUIElement
      if let handle = request.params?["windowId"]?.stringValue {
        guard let element = registry.resolve(handle), elementIsAlive(element) else { throw HelperError.windowGone }
        window = element
      } else {
        window = try focusedWindowAXElement()
      }
      let owner = appInfo(for: window)
      if deny.denies(owner) { throw HelperError.appDenied(owner?.name ?? "That application") }
      let maxRuns = Int(request.params?["maxRuns"]?.doubleValue ?? 600)
      let read = page.read(window: window, maxRuns: maxRuns)
      return .success(request.id, .object(["page": read.map(toJSONValue) ?? .null]))

    case "list_windows":
      return .success(request.id, .object(["windows": toJSONValue(windows.listWindows())]))

    case "dock_items":
      return .success(request.id, .object(["items": toJSONValue(windows.dockItems())]))

    case "notifications":
      return .success(request.id, .object(["banners": toJSONValue(notifications.banners())]))

    case "menu_bar_items":
      return .success(request.id, .object(["items": toJSONValue(menuBar.items())]))

    case "app_windows":
      let pid = pid_t(try requireDouble(request.params, "pid"))
      return .success(request.id, .object(["windows": toJSONValue(try control.appWindows(pid: pid, reach: request.params?["reach"]?.boolValue ?? false))]))

    case "window_action":
      try control.act(handle: try requireString(request.params, "id"), action: try requireString(request.params, "action"))
      return .success(request.id, .object(["ok": true]))

    case "focused_window":
      return .success(request.id, .object(["window": toJSONValue(try windows.focusedWindow())]))

    case "focus_window":
      try windows.focusWindow(handle: try requireString(request.params, "id"))
      return .success(request.id, .object(["ok": true]))

    case "dump_tree":
      let handle = request.params?["windowId"]?.stringValue
      let maxDepth = Int(request.params?["maxDepth"]?.doubleValue ?? 12)
      let node = try tree.dumpTree(handle: handle, maxDepth: maxDepth)
      return .success(request.id, .object(["root": toJSONValue(node)]))

    case "describe_element":
      let d = try tree.describeElement(handle: try requireString(request.params, "handle"))
      return .success(
        request.id,
        .object([
          "app": d.app.map(toJSONValue) ?? .null,
          "secure": .bool(d.secure),
          "role": .string(d.role.rawValue),
          "title": d.title.map(JSONValue.string) ?? .null,
          "enabled": .bool(d.enabled),
        ])
      )

    case "menu_commands":
      return .success(request.id, .object(["commands": toJSONValue(menuBar.commands())]))

    case "press_menu_command":
      try menuBar.pressCommand(menu: try requireString(request.params, "menu"), title: try requireString(request.params, "title"))
      return .success(request.id, .object(["ok": true]))

    case "focused_element":
      guard let f = tree.focusedElement() else { return .success(request.id, .object(["element": .null])) }
      return .success(request.id, .object(["element": .object([
        "role": .string(f.role),
        "name": f.name.map(JSONValue.string) ?? .null,
        "app": f.app.map(toJSONValue) ?? .null,
      ])]))

    case "focused_element_secure":
      let f = tree.focusedElementSecure()
      return .success(request.id, .object(["secure": .bool(f.secure), "app": f.app.map(toJSONValue) ?? .null]))

    case "selected_text":
      let deny = try denyList(request.params)
      guard isProcessTrusted() else { throw HelperError.notTrusted }
      let text = try tree.selectedText(deny: deny)
      return .success(request.id, .object(["text": text.map(JSONValue.string) ?? .null]))

    case "click_element":
      try input.clickElement(handle: try requireString(request.params, "handle"))
      return .success(request.id, .object(["ok": true]))

    case "set_value":
      try input.setValue(handle: try requireString(request.params, "handle"), text: try requireString(request.params, "text"))
      return .success(request.id, .object(["ok": true]))

    case "click_point":
      try input.clickPoint(x: try requireDouble(request.params, "x"), y: try requireDouble(request.params, "y"))
      return .success(request.id, .object(["ok": true]))

    case "right_click_point":
      try input.rightClickPoint(x: try requireDouble(request.params, "x"), y: try requireDouble(request.params, "y"))
      return .success(request.id, .object(["ok": true]))

    case "glide":
      let steering = try input.glide(
        to: CGPoint(x: try requireDouble(request.params, "x"), y: try requireDouble(request.params, "y")),
        dwellMs: try requireDouble(request.params, "dwellMs")
      )
      var out: [String: JSONValue] = ["arrived": .bool(steering.arrived), "handMs": .number(steering.handMs)]
      if let yank = steering.yank {
        out["yankSpeed"] = .number(yank.speed)
        out["yankX"] = .number(yank.x)
        out["yankY"] = .number(yank.y)
      }
      return .success(request.id, .object(out))

    case "drag_points":
      try input.dragPoints(
        from: CGPoint(x: try requireDouble(request.params, "fromX"), y: try requireDouble(request.params, "fromY")),
        to: CGPoint(x: try requireDouble(request.params, "toX"), y: try requireDouble(request.params, "toY"))
      )
      return .success(request.id, .object(["ok": true]))

    case "type_text":
      try input.typeText(try requireString(request.params, "text"))
      return .success(request.id, .object(["ok": true]))

    case "key":
      try input.key(try requireString(request.params, "combo"))
      return .success(request.id, .object(["ok": true]))

    case "scroll":
      try input.scroll(dx: try requireDouble(request.params, "dx"), dy: try requireDouble(request.params, "dy"))
      return .success(request.id, .object(["ok": true]))

    case "nudge_cursor":
      let moved = try input.nudgeCursor(dx: try requireDouble(request.params, "dx"), dy: try requireDouble(request.params, "dy"))
      return .success(request.id, .object(["moved": .bool(moved)]))

    case "app_at_point":
      let app = windows.appAtPoint(x: try requireDouble(request.params, "x"), y: try requireDouble(request.params, "y"))
      return .success(request.id, .object(["app": app.map(toJSONValue) ?? .null]))

    case "frontmost_app":
      return .success(request.id, .object(["app": windows.frontmostApp().map(toJSONValue) ?? .null]))

    case "element_at":
      let x = try requireDouble(request.params, "x")
      let y = try requireDouble(request.params, "y")
      let radius = try requireDouble(request.params, "radius")
      guard radius >= 0 else { throw HelperError.invalidParams("\"radius\" must not be negative") }
      let deny = try denyList(request.params)
      guard isProcessTrusted() else { throw HelperError.notTrusted }
      let found = try ElementFinder(source: AXElementSource()).find(x: x, y: y, radius: radius, deny: deny)
      return .success(request.id, found.json)

    case "ocr":
      return .success(request.id, try ocr(request.params).json)

    case "watch_key":
      // `{ key: "rightOption" | "rightCommand" | "fn" | null }`: null stops reporting.
      let name = request.params?["key"]?.stringValue
      let key = name.flatMap(KeyWatch.Key.init(rawValue:))
      if name != nil && key == nil { throw HelperError.invalidParams("unknown key \"\(name!)\"") }
      return .success(request.id, .object(["watching": .bool(keyWatch.watch(key))]))

    case "show_start":
      // They agreed to show her: what they do is reported as `show` events until `show_stop`.
      return .success(request.id, .object(["watching": .bool(showWatch.start(words: request.params?["words"]?.stringValue ?? ""))]))

    case "show_stop":
      showWatch.stop()
      return .success(request.id, .object(["ok": true]))

    default:
      throw HelperError.unknownOp(request.op)
    }
  }
}

/// `ocr { imagePath, frame? }` reads a file; `ocr { rect }` captures that part of the screen.
private func ocr(_ params: JSONValue?) throws -> OcrResult {
  let deny = try denyList(params)
  let imagePath = params?["imagePath"]
  let rect = params?["rect"]
  let frame = params?["frame"]

  switch (isPresent(imagePath), isPresent(rect)) {
  case (true, false):
    let path = try requireString(params, "imagePath")
    let covers = isPresent(frame) ? try requireRect(frame, "frame") : nil
    let picture = try loadPicture(path: path, covers: covers)
    // With no frame the picture has no place on the screen, so there is no window to compare with.
    return try readText(
      [picture], space: covers == nil ? .image : .screen, bounds: picture.covers,
      windows: covers == nil || deny.isEmpty ? [] : onScreenWindows(), deny: deny)
  case (false, true):
    guard !isPresent(frame) else { throw HelperError.invalidParams("\"frame\" goes with \"imagePath\", not \"rect\"") }
    let region = try requireRect(rect, "rect")
    // Listed before the capture, so the two describe as near the same moment as they can.
    let windows = deny.isEmpty ? [] : onScreenWindows()
    return try readText(try captureScreen(region), space: .screen, bounds: region, windows: windows, deny: deny)
  default:
    throw HelperError.invalidParams("give exactly one of \"imagePath\" or \"rect\"")
  }
}

private func isPresent(_ value: JSONValue?) -> Bool {
  value != nil && value != .null
}

private func requireRect(_ value: JSONValue?, _ key: String) throws -> CGRect {
  guard
    let x = value?["x"]?.doubleValue, let y = value?["y"]?.doubleValue,
    let width = value?["width"]?.doubleValue, let height = value?["height"]?.doubleValue,
    width > 0, height > 0
  else { throw HelperError.invalidParams("\"\(key)\" must be { x, y, width, height } with a positive size") }
  return CGRect(x: x, y: y, width: width, height: height)
}

/// Absent means nothing is denied. Present and malformed is refused: a deny list that silently
/// read as empty would be the one way to get this wrong.
private func denyList(_ params: JSONValue?) throws -> DenyList {
  guard let value = params?["deny"], value != .null else { return DenyList() }
  guard let items = value.arrayValue else { throw HelperError.invalidParams("\"deny\" must be a list of strings") }
  return DenyList(
    try items.map { item in
      guard let s = item.stringValue else { throw HelperError.invalidParams("\"deny\" must be a list of strings") }
      return s
    })
}

private func requireString(_ params: JSONValue?, _ key: String) throws -> String {
  guard let value = params?[key]?.stringValue else { throw HelperError.invalidParams("\"\(key)\" must be a string") }
  return value
}

private func requireDouble(_ params: JSONValue?, _ key: String) throws -> Double {
  guard let value = params?[key]?.doubleValue else { throw HelperError.invalidParams("\"\(key)\" must be a number") }
  return value
}

/// Round-trips any `Encodable` through `JSONValue` so `Response.result` never needs a
/// hand-written encoder per domain type — `UiNode`'s recursive `children` in particular would be
/// tedious and error-prone to encode by hand.
func toJSONValue<T: Encodable>(_ value: T) -> JSONValue {
  guard let data = try? JSONEncoder().encode(value), let decoded = try? JSONDecoder().decode(JSONValue.self, from: data) else {
    return .null
  }
  return decoded
}
