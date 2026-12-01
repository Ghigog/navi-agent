import CoreGraphics
import Foundation
import XCTest

@testable import NaviHelperCore

final class OCRTests: XCTestCase {
  /// 600×240 pixels, three lines of black text on white.
  private func fixturePath() throws -> String {
    try XCTUnwrap(Bundle.module.url(forResource: "three-lines", withExtension: "png", subdirectory: "Fixtures")).path
  }

  private let expected = ["Navi reads this line", "Quarterly report.pdf", "Meeting at 14:30 on Friday"]

  private func ask(_ params: String) throws -> [String: Any] {
    let line = #"{"id":1,"op":"ocr","params":\#(params)}"#
    let request = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
    let data = try JSONEncoder().encode(Dispatcher().handle(request))
    return try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
  }

  private func frame(_ value: Any?) throws -> CGRect {
    let f = try XCTUnwrap(value as? [String: Double])
    return CGRect(
      x: try XCTUnwrap(f["x"]), y: try XCTUnwrap(f["y"]),
      width: try XCTUnwrap(f["width"]), height: try XCTUnwrap(f["height"]))
  }

  func testFixtureImageReturnsItsThreeLinesWithBoxesInsideTheImage() throws {
    let response = try ask(#"{"imagePath":"\#(try fixturePath())"}"#)
    XCTAssertEqual(response["ok"] as? Bool, true, "\(response)")
    let result = try XCTUnwrap(response["result"] as? [String: Any])

    XCTAssertEqual(result["space"] as? String, "image")
    XCTAssertEqual(result["withheld"] as? Int, 0)
    let image = CGRect(x: 0, y: 0, width: 600, height: 240)
    XCTAssertEqual(try frame(result["bounds"]), image)

    let lines = try XCTUnwrap(result["lines"] as? [[String: Any]])
    XCTAssertEqual(lines.compactMap { $0["text"] as? String }, expected)
    for (index, line) in lines.enumerated() {
      let box = try frame(line["frame"])
      XCTAssertTrue(image.contains(box), "\(box) is outside the image")
      // Top-left origin: line n sits in the nth band from the top. Flip the axis and this fails.
      XCTAssertEqual(box.midY, 54 + Double(index) * 65, accuracy: 20)
      XCTAssertEqual(box.minX, 40, accuracy: 12)
      let confidence = try XCTUnwrap(line["confidence"] as? Double)
      XCTAssertTrue((0...1).contains(confidence))
    }
  }

  /// A frame says where on the screen the picture was taken: here a second display to the left of
  /// the first, at a 2× scale (600 pixels over 300 points).
  func testAFramePutsBoxesInGlobalScreenPoints() throws {
    let response = try ask(#"{"imagePath":"\#(try fixturePath())","frame":{"x":-1440,"y":200,"width":300,"height":120}}"#)
    let result = try XCTUnwrap(response["result"] as? [String: Any])
    XCTAssertEqual(result["space"] as? String, "screen")
    let covers = CGRect(x: -1440, y: 200, width: 300, height: 120)
    XCTAssertEqual(try frame(result["bounds"]), covers)

    let lines = try XCTUnwrap(result["lines"] as? [[String: Any]])
    XCTAssertEqual(lines.count, 3)
    let first = try frame(lines[0]["frame"])
    XCTAssertTrue(covers.contains(first))
    XCTAssertEqual(first.minX, -1420, accuracy: 6)
    XCTAssertEqual(first.midY, 227, accuracy: 10)
  }

  func testLinesOnADeniedWindowAreWithheld() throws {
    let picture = try loadPicture(path: try fixturePath(), covers: CGRect(x: 0, y: 0, width: 600, height: 240))
    // A denied window over the top third: the first line only.
    let vault = ScreenWindow(app: AppInfo(bundleId: "com.example.Vault", name: "Vault"), frame: CGRect(x: 0, y: 0, width: 600, height: 80))
    let result = try readText(
      [picture], space: .screen, bounds: picture.covers, windows: [vault], deny: DenyList(["com.example.vault"]))
    XCTAssertEqual(result.lines.map(\.text), Array(expected.dropFirst()))
    XCTAssertEqual(result.withheld, 1)
  }

  func testBadParametersAreRefused() throws {
    let cases = [
      "{}",
      #"{"imagePath":"/tmp/a.png","rect":{"x":0,"y":0,"width":1,"height":1}}"#,
      #"{"rect":{"x":0,"y":0,"width":0,"height":10}}"#,
      #"{"rect":{"x":0,"y":0,"width":10,"height":10},"frame":{"x":0,"y":0,"width":10,"height":10}}"#,
      #"{"imagePath":"\#(try fixturePath())","deny":"com.apple.terminal"}"#,
      #"{"imagePath":"\#(try fixturePath())","deny":[1]}"#,
    ]
    for params in cases {
      let response = try ask(params)
      XCTAssertEqual(response["code"] as? String, "invalid_params", params)
    }
  }

  func testAMissingImageIsReportedAsUnreadable() throws {
    XCTAssertEqual(try ask(#"{"imagePath":"/nonexistent/nothing.png"}"#)["code"] as? String, "image_unreadable")
  }

  // MARK: - geometry

  func testVisionBoxesArePlacedAndClamped() {
    let placed = place(CGRect(x: -0.1, y: 0.5, width: 0.6, height: 0.25), in: CGRect(x: 100, y: 200, width: 400, height: 80))
    XCTAssertEqual(placed, Frame(x: 100, y: 240, width: 200, height: 20))
  }

  func testARegionAcrossTwoDisplaysIsSplitBetweenThem() {
    let displays = [CGRect(x: 0, y: 0, width: 1440, height: 900), CGRect(x: -1920, y: -180, width: 1920, height: 1080)]
    let segments = displaySegments(of: CGRect(x: -100, y: 50, width: 300, height: 100), displays: displays)
    XCTAssertEqual(segments.map(\.display), [0, 1])
    XCTAssertEqual(segments.map(\.rect), [CGRect(x: 0, y: 50, width: 200, height: 100), CGRect(x: -100, y: 50, width: 100, height: 100)])
    XCTAssertTrue(displaySegments(of: CGRect(x: 5000, y: 0, width: 10, height: 10), displays: displays).isEmpty)
  }
}

final class DenyListTests: XCTestCase {
  private let terminal = AppInfo(bundleId: "com.apple.Terminal", name: "Terminal")
  private let editor = AppInfo(bundleId: "com.example.editor", name: "Editor")
  private let line = CGRect(x: 100, y: 100, width: 200, height: 20)
  private let deny = DenyList(["com.apple.terminal"])

  private func window(_ app: AppInfo, _ x: Double, _ width: Double, layer: Int = 0, alpha: Double = 1) -> ScreenWindow {
    ScreenWindow(app: app, frame: CGRect(x: x, y: 0, width: width, height: 500), layer: layer, alpha: alpha)
  }

  func testMatchesBundleIdOrNameIgnoringCase() {
    XCTAssertTrue(deny.denies(terminal))
    XCTAssertTrue(DenyList([" terminal "]).denies(terminal))
    XCTAssertFalse(deny.denies(editor))
    XCTAssertFalse(deny.denies(nil))
    XCTAssertFalse(DenyList().denies(terminal))
  }

  func testADeniedWindowInViewWithholds() {
    XCTAssertTrue(isDenied(line, windows: [window(terminal, 0, 500)], deny: deny))
    XCTAssertTrue(isDenied(line, windows: [window(terminal, 0, 500, layer: 3)], deny: deny))
    // Only partly in view is still in view.
    XCTAssertTrue(isDenied(line, windows: [window(editor, 0, 250), window(terminal, 0, 500)], deny: deny))
  }

  func testADeniedWindowOutOfViewDoesNot() {
    XCTAssertFalse(isDenied(line, windows: [window(terminal, 400, 100)], deny: deny))
    XCTAssertFalse(isDenied(line, windows: [window(editor, 0, 500), window(terminal, 0, 500)], deny: deny))
    // Covered by two windows between them.
    XCTAssertFalse(
      isDenied(line, windows: [window(editor, 0, 200), window(editor, 200, 200), window(terminal, 0, 500)], deny: deny))
    XCTAssertFalse(isDenied(line, windows: [window(terminal, 0, 500, alpha: 0)], deny: deny))
  }

  func testAWindowOnAnotherLayerIsNotTrustedToHideADeniedOne() {
    XCTAssertTrue(isDenied(line, windows: [window(editor, 0, 500, layer: 25), window(terminal, 0, 500)], deny: deny))
  }
}
