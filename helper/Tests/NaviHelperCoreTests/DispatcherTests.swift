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
}
