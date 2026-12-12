import XCTest

@testable import NaviHelperCore

/// A window waiting for an answer is named as one, so a click's result can say it is still there.
final class RoleTests: XCTestCase {
  func testAnAlertIsADialog() {
    XCTAssertEqual(neutralRole(role: "AXWindow", subrole: "AXDialog"), .dialog)
    XCTAssertEqual(neutralRole(role: "AXWindow", subrole: "AXSystemDialog"), .dialog)
  }

  func testASheetIsASheet() {
    XCTAssertEqual(neutralRole(role: "AXSheet", subrole: nil), .sheet)
  }

  func testAnOrdinaryWindowIsAWindow() {
    XCTAssertEqual(neutralRole(role: "AXWindow", subrole: "AXStandardWindow"), .window)
    XCTAssertEqual(neutralRole(role: "AXWindow", subrole: nil), .window)
  }
}
