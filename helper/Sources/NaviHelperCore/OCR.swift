import CoreGraphics
import Foundation
import ImageIO
import Vision

/// Text recognition with Apple's Vision framework, on this machine (NAV-159).
///
/// Vision answers in fractions of the image with a bottom-left origin. Everything here is turned
/// into a top-left origin as early as possible, then placed inside whatever rectangle the picture
/// covers — screen points for a screen region, pixels for a bare image file. Working in fractions
/// is what makes Retina disappear: a capture twice as dense maps to the same points.

/// A recognised line, with its box as fractions of the image, top-left origin.
public struct RecognisedLine: Equatable {
  public var text: String
  public var box: CGRect
  public var confidence: Double
}

public struct OcrLine: Equatable {
  public var text: String
  public var frame: Frame
  public var confidence: Double
}

/// A picture and the rectangle it covers, in whichever space the answer is wanted in.
public struct Picture {
  public var image: CGImage
  public var covers: CGRect
  public var orientation: CGImagePropertyOrientation

  public init(image: CGImage, covers: CGRect, orientation: CGImagePropertyOrientation = .up) {
    self.image = image; self.covers = covers; self.orientation = orientation
  }
}

public struct OcrResult: Equatable {
  public enum Space: String {
    /// Global screen points, top-left origin.
    case screen
    /// Pixels of the image file, top-left origin: the caller did not say where it was taken.
    case image
  }
  public var space: Space
  public var bounds: Frame
  public var lines: [OcrLine]
  /// Lines recognised and dropped because they lie on a denied application's window.
  public var withheld: Int

  var json: JSONValue {
    .object([
      "space": .string(space.rawValue),
      "bounds": toJSONValue(bounds),
      "lines": .array(
        lines.map { .object(["text": .string($0.text), "frame": toJSONValue($0.frame), "confidence": .number($0.confidence)]) }),
      "withheld": .number(Double(withheld)),
    ])
  }
}

public func recogniseText(in image: CGImage, orientation: CGImagePropertyOrientation = .up) throws -> [RecognisedLine] {
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = true
  // Named rather than left to default: the default follows the SDK version stamped into the binary,
  // which depends on the toolchain that built it and can be as old as the deployment target.
  if #available(macOS 13.0, *) { request.revision = VNRecognizeTextRequestRevision3 }
  do {
    try VNImageRequestHandler(cgImage: image, orientation: orientation, options: [:]).perform([request])
  } catch {
    throw HelperError.actionFailed("text recognition: \(error.localizedDescription)")
  }
  return (request.results ?? []).compactMap { observation in
    guard let best = observation.topCandidates(1).first else { return nil }
    let b = observation.boundingBox
    return RecognisedLine(
      text: best.string,
      box: CGRect(x: b.minX, y: 1 - b.maxY, width: b.width, height: b.height),
      confidence: min(max(Double(best.confidence), 0), 1)
    )
  }
}

/// A box in fractions of a picture, placed inside the rectangle the picture covers. Clamped:
/// Vision can overshoot an edge by a hair.
func place(_ box: CGRect, in covers: CGRect) -> Frame {
  let unit = box.intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
  guard !unit.isNull else { return Frame(x: covers.minX, y: covers.minY, width: 0, height: 0) }
  return Frame(
    x: covers.minX + unit.minX * covers.width,
    y: covers.minY + unit.minY * covers.height,
    width: unit.width * covers.width,
    height: unit.height * covers.height
  )
}

/// Recognises each picture, places its lines, drops those on a denied window, and returns the rest
/// in reading order. `windows` is empty when the pictures have no place on the screen.
public func readText(
  _ pictures: [Picture], space: OcrResult.Space, bounds: CGRect, windows: [ScreenWindow] = [], deny: DenyList = DenyList()
) throws -> OcrResult {
  var lines: [OcrLine] = []
  var withheld = 0
  for picture in pictures {
    for line in try recogniseText(in: picture.image, orientation: picture.orientation) {
      let frame = place(line.box, in: picture.covers)
      let rect = CGRect(x: frame.x, y: frame.y, width: frame.width, height: frame.height)
      if isDenied(rect, windows: windows, deny: deny) {
        withheld += 1
        continue
      }
      lines.append(OcrLine(text: line.text, frame: frame, confidence: line.confidence))
    }
  }
  lines.sort { ($0.frame.y, $0.frame.x) < ($1.frame.y, $1.frame.x) }
  return OcrResult(
    space: space,
    bounds: Frame(x: bounds.minX, y: bounds.minY, width: bounds.width, height: bounds.height),
    lines: lines, withheld: withheld
  )
}

/// An image file as a picture. `covers` is where on the screen it was taken, when the caller knows;
/// otherwise the picture covers its own pixels.
func loadPicture(path: String, covers: CGRect?) throws -> Picture {
  guard
    let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
    let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
  else { throw HelperError.imageUnreadable(path) }
  let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
  let raw = (properties?[kCGImagePropertyOrientation] as? NSNumber)?.uint32Value
  let orientation = raw.flatMap(CGImagePropertyOrientation.init(rawValue:)) ?? .up
  // Orientations 5–8 are quarter turns, so the upright picture's sides are swapped.
  let turned = orientation.rawValue >= 5
  let size = CGSize(width: turned ? image.height : image.width, height: turned ? image.width : image.height)
  return Picture(image: image, covers: covers ?? CGRect(origin: .zero, size: size), orientation: orientation)
}
