import ApplicationServices
import Foundation

/// One piece of a web page, in the order the page has it. A paragraph with a link in the middle is
/// three runs with the same `block`, so the caller can join them back into the sentence it was.
public struct PageRun: Codable, Equatable {
  /// "text", "heading", "link", "button", "text field", "password field", "checkbox", "image".
  public var kind: String
  public var text: String
  /// A heading's level, when the browser says.
  public var level: Int?
  public var frame: Frame
  /// The same number for runs that sit directly in the same container.
  public var block: Int
}

public struct PageRead: Codable, Equatable {
  /// The page's own title, when the browser gives one.
  public var title: String?
  /// True when the page marks its main part and only that was read.
  public var main: Bool
  /// Where the page shows on screen: what of it is visible lies inside this.
  public var frame: Frame
  public var runs: [PageRun]
  /// True when the page went on past `maxRuns`.
  public var more: Bool
}

/// Reading a web page as a page (12 December 2026).
///
/// `AXTree` reads a window as a set of controls, which is what a click needs. A page in a browser
/// is 1,000 to 3,300 of those, and the forty nearest the pointer are rarely its content: measured on
/// Safari and Chrome, a GitHub file list never made the forty and a Wikipedia article's first
/// paragraph only with the pointer on it. This walks the browser's web area in document order
/// instead and, where the page marks a main part, only that.
public final class Page {
  /// Elements looked at while finding the web area or its main part. A window is a few hundred
  /// outside its page; a page is a few thousand.
  private static let searchCap = 6000
  private static let depthCap = 60

  public init() {}

  public func read(window: AXUIElement, maxRuns: Int) -> PageRead? {
    guard let area = find(in: window, where: { role, _ in role == "AXWebArea" }) else { return nil }
    let marked = find(in: area, where: { _, subrole in subrole == "AXLandmarkMain" })
    var runs: [PageRun] = []
    var nextBlock = 0
    var more = false
    walk(marked ?? area, block: 0, depth: 0, cap: max(1, maxRuns), runs: &runs, nextBlock: &nextBlock, more: &more)
    let title = [kAXTitleAttribute, kAXDescriptionAttribute].lazy
      .compactMap { axString(area, $0) }
      .first { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    let view = shown(area)
    // Chrome pins what is scrolled out of sight to the view's top or bottom edge, a point or none
    // tall; such a run is off screen, so it gets no height and does not count as showing.
    for i in runs.indices where runs[i].frame.height <= 1
      && (runs[i].frame.y <= view.y || runs[i].frame.y >= view.y + view.height - 1) {
      runs[i].frame.height = 0
    }
    return PageRead(title: title, main: marked != nil, frame: view, runs: runs, more: more)
  }

  /// Where the page shows. Safari gives its web area the whole document's size, scrolled with it;
  /// the scroll area around it is the part on screen. Chrome's web area is already that part.
  private func shown(_ area: AXUIElement) -> Frame {
    let page = axFrame(area)
    guard let parent = axElement(area, kAXParentAttribute), axString(parent, kAXRoleAttribute) == "AXScrollArea" else { return page }
    let view = axFrame(parent)
    let x = max(page.x, view.x), y = max(page.y, view.y)
    let width = min(page.x + page.width, view.x + view.width) - x
    let height = min(page.y + page.height, view.y + view.height) - y
    return width > 0 && height > 0 ? Frame(x: x, y: y, width: width, height: height) : page
  }

  /// Breadth first, so the page of the tab in front is found before anything nested in it.
  private func find(in root: AXUIElement, where matches: (String?, String?) -> Bool) -> AXUIElement? {
    var queue: [(AXUIElement, Int)] = [(root, 0)]
    var seen = 0
    var at = 0
    while at < queue.count && seen < Self.searchCap {
      let (element, depth) = queue[at]
      at += 1
      seen += 1
      if depth > 0 && matches(axString(element, kAXRoleAttribute), axString(element, kAXSubroleAttribute)) { return element }
      if depth >= Self.depthCap { continue }
      for child in axElements(element, kAXChildrenAttribute) ?? [] { queue.append((child, depth + 1)) }
    }
    return nil
  }

  private func named(_ element: AXUIElement) -> String? {
    [kAXTitleAttribute, kAXDescriptionAttribute].lazy
      .compactMap { axString(element, $0) }
      .first { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  }

  /// The text under an element, in order: what a link or a heading says.
  private func pieces(_ element: AXUIElement, depth: Int, into out: inout [(String, Frame)]) {
    if depth > 8 { return }
    if axString(element, kAXRoleAttribute) == "AXStaticText" {
      let text = axString(element, kAXValueAttribute) ?? axString(element, kAXTitleAttribute) ?? ""
      if !text.isEmpty { out.append((text, axFrame(element))) }
      return
    }
    for child in axElements(element, kAXChildrenAttribute) ?? [] { pieces(child, depth: depth + 1, into: &out) }
  }

  /// The text inside a link or heading. Its spans are joined with the space the page showed
  /// between them: a count and its label two points apart, or on two rows, read "535 Branches".
  private func textUnder(_ element: AXUIElement, depth: Int = 0) -> String {
    var parts: [(String, Frame)] = []
    pieces(element, depth: depth, into: &parts)
    var out = ""
    var last: Frame? = nil
    for (text, frame) in parts {
      if let prev = last, let end = out.unicodeScalars.last, let start = text.unicodeScalars.first,
        !CharacterSet.whitespacesAndNewlines.contains(end), !CharacterSet.whitespacesAndNewlines.contains(start),
        prev.height > 0, frame.height > 0
      {
        let sameRow = prev.y < frame.y + frame.height && frame.y < prev.y + prev.height
        if !sameRow || frame.x - (prev.x + prev.width) >= 2 { out += " " }
      }
      out += text
      last = frame
    }
    return out
  }

  private func walk(
    _ element: AXUIElement, block: Int, depth: Int, cap: Int,
    runs: inout [PageRun], nextBlock: inout Int, more: inout Bool
  ) {
    if more { return }
    if runs.count >= cap { more = true; return }
    let role = axString(element, kAXRoleAttribute)
    let subrole = axString(element, kAXSubroleAttribute)

    func emit(_ kind: String, _ text: String?, level: Int? = nil) {
      let flat = (text ?? "").trimmingCharacters(in: .newlines)
      guard !flat.trimmingCharacters(in: .whitespaces).isEmpty else { return }
      runs.append(PageRun(kind: kind, text: flat, level: level, frame: axFrame(element), block: block))
    }

    // A password field's name, never what is in it; and nothing typed into any field.
    if role == "AXSecureTextField" || subrole == "AXSecureTextField" {
      emit("password field", named(element))
      return
    }
    switch role {
    case "AXStaticText":
      emit("text", axString(element, kAXValueAttribute) ?? axString(element, kAXTitleAttribute))
    case "AXHeading":
      let under = textUnder(element)
      emit("heading", under.isEmpty ? named(element) : under, level: (axCopy(element, kAXValueAttribute) as? NSNumber)?.intValue)
    case "AXLink":
      let under = textUnder(element)
      emit("link", under.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? named(element) : under)
    case "AXButton", "AXPopUpButton", "AXMenuButton":
      let name = named(element)
      emit("button", name ?? textUnder(element))
    case "AXTextField", "AXTextArea", "AXComboBox":
      emit("text field", named(element) ?? axString(element, kAXPlaceholderValueAttribute))
    case "AXCheckBox", "AXRadioButton":
      emit("checkbox", named(element) ?? textUnder(element))
    case "AXImage":
      emit("image", named(element))
    default:
      if depth >= Self.depthCap { return }
      nextBlock += 1
      let mine = nextBlock
      for child in axElements(element, kAXChildrenAttribute) ?? [] {
        walk(child, block: mine, depth: depth + 1, cap: cap, runs: &runs, nextBlock: &nextBlock, more: &more)
        if more { return }
      }
    }
  }
}
