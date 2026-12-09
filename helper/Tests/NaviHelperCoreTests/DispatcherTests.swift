import XCTest
@testable import NaviHelperCore

final class DispatcherTests: XCTestCase {
  func testRequestTrustAnswersWithATrustedBool() throws {
    let line = #"{"id":7,"op":"request_trust"}"#
    let request = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
    let response = Dispatcher().handle(request)
    let data = try JSONEncoder().encode(response)
    let json = try JSONSerialization.jsonObject(with: data) as? [String: Any]
    let result = json?["result"] as? [String: Any]
    XCTAssertTrue(result?["trusted"] is Bool, "request_trust must answer with a trusted bool, got \(String(describing: json))")
  }

  func testANudgeFurtherThanTheCapIsRefusedBeforeAnythingMoves() throws {
    let line = #"{"id":8,"op":"nudge_cursor","params":{"dx":400,"dy":0}}"#
    let request = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
    let response = Dispatcher().handle(request)
    XCTAssertFalse(response.ok)
    XCTAssertEqual(response.code, "invalid_params")
  }

  func testANudgeOfNothingMovesNothing() throws {
    let line = #"{"id":9,"op":"nudge_cursor","params":{"dx":0,"dy":0}}"#
    let request = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
    let data = try JSONEncoder().encode(Dispatcher().handle(request))
    let json = try JSONSerialization.jsonObject(with: data) as? [String: Any]
    XCTAssertEqual((json?["result"] as? [String: Any])?["moved"] as? Bool, false)
  }
}
