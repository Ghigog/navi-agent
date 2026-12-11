import AppKit
import XCTest

@testable import NaviHelperCore

/// A tree that is on no screen, which also records what was asked of it.
private final class FakeNode {
  var attributes: [String: String]
  var frame: Frame
  var app: AppInfo
  var children: [FakeNode] = []
  weak var parent: FakeNode?

  init(
    _ role: String, _ x: Double, _ y: Double, _ width: Double, _ height: Double,
    app: AppInfo = FakeTree.editor, _ attributes: [String: String] = [:]
  ) {
    self.attributes = attributes.merging(["AXRole": role]) { given, _ in given }
    self.frame = Frame(x: x, y: y, width: width, height: height)
    self.app = app
  }

  @discardableResult
  func add(_ nodes: FakeNode...) -> FakeNode {
    for node in nodes { node.parent = self }
    children += nodes
    return self
  }
}

private final class FakeTree: ElementSource {
  static let editor = AppInfo(bundleId: "com.example.editor", name: "Editor")

  var hitNode: FakeNode?
  var reads: [(node: FakeNode, attribute: String)] = []

  func hit(x: Double, y: Double) -> FakeNode? { hitNode }
  func string(_ node: FakeNode, _ attribute: String) -> String? {
    reads.append((node, attribute))
    return node.attributes[attribute]
  }
  func frame(_ node: FakeNode) -> Frame { node.frame }
  func parent(_ node: FakeNode) -> FakeNode? { node.parent }
  func children(_ node: FakeNode) -> [FakeNode] { node.children }
  func app(_ node: FakeNode) -> AppInfo? { node.app }
  func same(_ a: FakeNode, _ b: FakeNode) -> Bool { a === b }

  func textRead(from node: FakeNode) -> [String] {
    reads.filter { $0.node === node && ["AXTitle", "AXValue", "AXDescription"].contains($0.attribute) }.map(\.attribute)
  }
}

final class ElementAtTests: XCTestCase {
  private var tree: FakeTree!
  private var application: FakeNode!
  private var window: FakeNode!
  private var group: FakeNode!
  private var save: FakeNode!
  private var password: FakeNode!
  private var far: FakeNode!

  override func setUp() {
    super.setUp()
    tree = FakeTree()
    application = FakeNode("AXApplication", 0, 0, 0, 0, ["AXTitle": "Editor"])
    window = FakeNode("AXWindow", 0, 0, 800, 600, ["AXTitle": "Sign in"])
    group = FakeNode("AXGroup", 0, 0, 800, 600)
    save = FakeNode("AXButton", 100, 100, 80, 20, ["AXTitle": "Save", "AXDescription": "Saves the form"])
    password = FakeNode(
      "AXTextField", 100, 130, 200, 20,
      ["AXSubrole": "AXSecureTextField", "AXValue": "hunter2", "AXTitle": "Password", "AXDescription": "secret"])
    far = FakeNode("AXStaticText", 700, 500, 50, 20, ["AXValue": "far away"])
    application.add(window)
    window.add(group)
    group.add(save, password, far)
  }

  private func find(radius: Double = 100, deny: DenyList = DenyList()) throws -> ElementAtResult {
    try ElementFinder(source: tree).find(x: 110, y: 110, radius: radius, deny: deny)
  }

  private func encoded(_ value: JSONValue) throws -> String {
    String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
  }

  func testReturnsTheElementWithItsAppAndWindow() throws {
    tree.hitNode = save
    let element = try XCTUnwrap(try find().element)
    XCTAssertEqual(element.role, .button)
    XCTAssertEqual(element.title, "Save")
    XCTAssertNil(element.value)
    XCTAssertEqual(element.description, "Saves the form")
    XCTAssertEqual(element.frame, save.frame)
    XCTAssertEqual(element.app, FakeTree.editor)
    XCTAssertEqual(element.window, WindowSummary(title: "Sign in", frame: window.frame))
  }

  func testAnIconOnlyButtonIsNamedByItsTooltip() throws {
    let send = FakeNode("AXButton", save.frame.x, save.frame.y, save.frame.width, save.frame.height, ["AXHelp": "Send message"])
    window.add(send)
    tree.hitNode = send
    let element = try XCTUnwrap(try find().element)
    XCTAssertNil(element.title)
    XCTAssertEqual(element.description, "Send message")
  }

  func testNeighboursAreLabelledWithinTheRadiusNearestFirstAndExcludeTheElementAndItsAncestors() throws {
    tree.hitNode = save
    let label = FakeNode("AXStaticText", 100, 160, 50, 20, ["AXValue": "Name"])
    group.add(label, FakeNode("AXImage", 100, 105, 10, 10))
    XCTAssertEqual(try find().neighbours.map(\.role), [.secureField, .text])
    XCTAssertEqual(try find(radius: 25).neighbours.map(\.role), [.secureField])
    XCTAssertEqual(try find(radius: 2000).neighbours.last?.value, "far away")
  }

  func testASecureFieldYieldsNoValue() throws {
    tree.hitNode = password
    let result = try find()
    XCTAssertEqual(result.element, ElementInfo(role: .secureField, frame: password.frame))
    XCTAssertEqual(tree.textRead(from: password), [], "a secure field's text must never even be read")

    let json = try XCTUnwrap(result.json["element"]?.objectValue)
    XCTAssertEqual(Set(json.keys), ["role", "frame"])
    XCTAssertFalse(try encoded(result.json).contains("hunter2"))
  }

  func testASecureNeighbourYieldsNoValue() throws {
    tree.hitNode = save
    let result = try find()
    XCTAssertEqual(result.neighbours.first, ElementInfo(role: .secureField, frame: password.frame))
    XCTAssertEqual(tree.textRead(from: password), [])
    XCTAssertFalse(try encoded(result.json).contains("hunter2"))
  }

  func testAHitInsideASecureFieldIsTheSecureFieldAndNothingInsideItIsRead() throws {
    let inner = FakeNode("AXStaticText", 100, 130, 60, 20, ["AXValue": "hunter2"])
    password.add(inner)
    tree.hitNode = inner
    let result = try find()
    XCTAssertEqual(result.element, ElementInfo(role: .secureField, frame: password.frame))
    XCTAssertEqual(tree.textRead(from: inner), [])
    XCTAssertFalse(try encoded(result.json).contains("hunter2"))

    tree.hitNode = save
    XCTAssertFalse(try encoded(try find().json).contains("hunter2"))
  }

  func testTheEncoderWritesNoTextForASecureFieldEvenIfGivenSome() throws {
    let info = ElementInfo(role: .secureField, title: "t", value: "hunter2", description: "d", frame: password.frame)
    XCTAssertEqual(Set(try XCTUnwrap(info.json.objectValue).keys), ["role", "frame"])
  }

  func testADeniedApplicationIsRefusedBeforeAnythingIsRead() {
    tree.hitNode = save
    XCTAssertThrowsError(try find(deny: DenyList(["com.example.editor"]))) { error in
      XCTAssertEqual((error as? HelperError)?.code, "app_denied")
    }
    XCTAssertTrue(tree.reads.isEmpty)
  }

  func testANeighbourFromADeniedProcessIsLeftOut() throws {
    tree.hitNode = save
    let vault = FakeNode(
      "AXStaticText", 100, 100, 20, 10, app: AppInfo(bundleId: "com.example.vault", name: "Vault"), ["AXValue": "secret"])
    group.add(vault)
    XCTAssertFalse(try find(deny: DenyList(["com.example.vault"])).neighbours.contains { $0.value == "secret" })
    XCTAssertEqual(tree.textRead(from: vault), [])
  }

  /// Seen live: a full-screen browser's toolbar lies outside the frame its window reports.
  func testAnAncestorWhoseFrameMissesThePointIsStillWalked() throws {
    window.frame = Frame(x: 0, y: 300, width: 800, height: 300)
    group.frame = window.frame
    tree.hitNode = save
    XCTAssertEqual(try find().neighbours.map(\.role), [.secureField])
  }

  func testOutsideAnyWindowTheSearchStartsAtTheOutermostAncestor() throws {
    let desktop = FakeNode("AXScrollArea", 0, 0, 800, 600)
    let file = FakeNode("AXImage", 100, 100, 64, 64, ["AXTitle": "report.pdf"])
    let other = FakeNode("AXImage", 180, 100, 64, 64, ["AXTitle": "notes.txt"])
    application.add(desktop)
    desktop.add(file, other)
    tree.hitNode = file
    let result = try find()
    XCTAssertNil(result.element?.window)
    XCTAssertEqual(result.neighbours.map(\.title), ["notes.txt"])
  }

  func testNothingUnderThePointIsAnEmptyAnswer() throws {
    XCTAssertEqual(try find(), ElementAtResult(element: nil, neighbours: []))
  }

  func testLongTextIsCutAndNeighboursAreCapped() throws {
    save.attributes["AXValue"] = String(repeating: "a", count: 5000)
    for i in 0..<60 { group.add(FakeNode("AXStaticText", 100, 100, 10, 10, ["AXValue": "\(i)"])) }
    tree.hitNode = save
    let result = try find()
    XCTAssertEqual(result.element?.value?.count, 2000)
    XCTAssertEqual(result.neighbours.count, 40)
  }

  func testNegativeRadiusIsRefused() throws {
    let line = #"{"id":2,"op":"element_at","params":{"x":1,"y":1,"radius":-1}}"#
    let request = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
    XCTAssertEqual(Dispatcher().handle(request).code, "invalid_params")
  }
}

/// The same rule against a real `NSSecureTextField`, through the real accessibility API.
final class ElementAtLiveSecureFieldTests: XCTestCase {
  func testARealSecureFieldYieldsRoleAndFrameOnly() throws {
    let window = NSWindow(
      contentRect: NSRect(x: 100, y: 100, width: 320, height: 120), styleMask: [.titled], backing: .buffered, defer: false)
    window.title = "NaviSecureFixture"
    window.isReleasedWhenClosed = false
    let field = NSSecureTextField(frame: NSRect(x: 16, y: 40, width: 220, height: 24))
    field.stringValue = "hunter2"
    let content = NSView(frame: NSRect(x: 0, y: 0, width: 320, height: 120))
    content.addSubview(field)
    window.contentView = content
    window.makeKeyAndOrderFront(nil)
    defer { window.close() }
    RunLoop.current.run(until: Date().addingTimeInterval(0.3))

    let source = AXElementSource()
    let app = AXUIElementCreateApplication(getpid())
    guard
      let match = axElements(app, kAXWindowsAttribute)?.first(where: { axString($0, kAXTitleAttribute) == "NaviSecureFixture" })
    else { throw XCTSkip("the fixture window did not register with the accessibility subsystem") }

    var queue = [match]
    var secure: AXUIElement?
    while !queue.isEmpty, secure == nil {
      let node = queue.removeFirst()
      if axString(node, kAXSubroleAttribute) == "AXSecureTextField" { secure = node }
      queue += source.children(node)
    }
    let element = try XCTUnwrap(secure)

    // Hit-testing needs the window to be topmost on a real screen, so the hit is handed over.
    let result = try ElementFinder(source: HitOverride(element: element)).find(x: 0, y: 0, radius: 0, deny: DenyList())
    let found = try XCTUnwrap(result.element)
    XCTAssertEqual(found.role, .secureField)
    XCTAssertEqual(Set(try XCTUnwrap(found.json.objectValue).keys), ["role", "frame"])
    XCTAssertGreaterThan(found.frame.width, 0)
  }

  private struct HitOverride: ElementSource {
    let element: AXUIElement
    private let real = AXElementSource()
    init(element: AXUIElement) { self.element = element }
    func hit(x: Double, y: Double) -> AXUIElement? { element }
    func string(_ node: AXUIElement, _ attribute: String) -> String? { real.string(node, attribute) }
    func frame(_ node: AXUIElement) -> Frame { real.frame(node) }
    func parent(_ node: AXUIElement) -> AXUIElement? { real.parent(node) }
    func children(_ node: AXUIElement) -> [AXUIElement] { real.children(node) }
    func app(_ node: AXUIElement) -> AppInfo? { real.app(node) }
    func same(_ a: AXUIElement, _ b: AXUIElement) -> Bool { real.same(a, b) }
  }
}
