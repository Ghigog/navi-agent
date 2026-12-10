import AppKit
import CoreGraphics
import Foundation
import ScreenCaptureKit

/// Pictures of a region of the screen, one per display it touches (NAV-159).
///
/// One per display rather than one stitched image: displays differ in scale, and each piece keeps
/// its own pixels and its own rectangle in global points. A line of text running across the bezel
/// comes back as two, which is what it looks like.

/// The part of `rect` on each display, left out where they do not meet.
func displaySegments(of rect: CGRect, displays: [CGRect]) -> [(display: Int, rect: CGRect)] {
  displays.enumerated().compactMap { index, frame in
    let part = rect.intersection(frame)
    return part.isNull || part.width < 1 || part.height < 1 ? nil : (index, part)
  }
}

/// Every on-screen window, front to back. Bounds and owners need no permission; names would, and
/// are not asked for.
func onScreenWindows() -> [ScreenWindow] {
  guard let raw = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: AnyObject]] else {
    return []
  }
  return raw.compactMap { entry in
    guard
      let boundsDict = entry[kCGWindowBounds as String] as? [String: CGFloat],
      let frame = CGRect(dictionaryRepresentation: boundsDict as CFDictionary)
    else { return nil }
    let pid = entry[kCGWindowOwnerPID as String] as? Int32
    return ScreenWindow(
      app: pid.flatMap { appInfo(forPid: $0) },
      frame: frame,
      layer: entry[kCGWindowLayer as String] as? Int ?? 0,
      alpha: entry[kCGWindowAlpha as String] as? Double ?? 1
    )
  }
}

/// Asks macOS for Screen Recording for this process, which is what puts navi-helper in the list.
/// Raises the system prompt only the first time; after that it answers without asking.
func requestCaptureAccess() -> Bool {
  CGRequestScreenCaptureAccess()
}

func captureScreen(_ rect: CGRect) throws -> [Picture] {
  // Asks without prompting. Without the grant macOS hands back wallpaper, which would read as an
  // empty screen — a wrong answer rather than a refusal.
  guard CGPreflightScreenCaptureAccess() else { throw HelperError.captureDenied }
  guard #available(macOS 14.0, *) else {
    throw HelperError.captureFailed("reading a screen region needs macOS 14 or later; send an image file instead")
  }
  // ScreenCaptureKit in a command-line process aborts unless Core Graphics has been woken first.
  _ = CGMainDisplayID()

  let content = try wait { done in
    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true, completionHandler: done)
  }
  let segments = displaySegments(of: rect, displays: content.displays.map(\.frame))
  guard !segments.isEmpty else { throw HelperError.invalidParams("\"rect\" is not on any display") }

  return try segments.map { index, part in
    let display = content.displays[index]
    let filter = SCContentFilter(display: display, excludingWindows: [])
    let scale = CGDisplayCopyDisplayMode(display.displayID).map { Double($0.pixelWidth) / Double($0.width) } ?? 1
    let config = SCStreamConfiguration()
    // `sourceRect` is in points from the display's own top-left corner.
    config.sourceRect = part.offsetBy(dx: -display.frame.minX, dy: -display.frame.minY)
    config.width = max(1, Int((part.width * scale).rounded()))
    config.height = max(1, Int((part.height * scale).rounded()))
    config.showsCursor = false
    let image = try wait { done in
      SCScreenshotManager.captureImage(contentFilter: filter, configuration: config, completionHandler: done)
    }
    return Picture(image: image, covers: part)
  }
}

/// The helper answers one request at a time on one thread, so an asynchronous capture is waited
/// for here, with a limit.
private func wait<T>(_ start: (@escaping @Sendable (T?, Error?) -> Void) -> Void) throws -> T {
  let finished = DispatchSemaphore(value: 0)
  let box = ResultBox<T>()
  start { value, error in
    box.value = value
    box.error = error
    finished.signal()
  }
  guard finished.wait(timeout: .now() + 10) == .success else { throw HelperError.captureFailed("timed out") }
  guard let value = box.value else {
    throw HelperError.captureFailed(box.error?.localizedDescription ?? "no image came back")
  }
  return value
}

private final class ResultBox<T>: @unchecked Sendable {
  var value: T?
  var error: Error?
}
