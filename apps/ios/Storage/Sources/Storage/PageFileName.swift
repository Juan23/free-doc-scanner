import Foundation

enum WriteStage: String {
  /// A first copy, possibly incomplete.
  case part
  /// A replacement, complete once its target is gone or a rotation marker exists.
  case tmp
  /// The marker that both replacements of a turned page and its original are complete.
  case rotate
}

/// A file that belongs to one page of a scan: `p3.jpg`, `o3.jpg`, `f3.json`, or a staged `p3.jpg.tmp`.
struct PageFileName {
  enum Kind { case page, original, filterRecord }

  let kind: Kind
  let number: Int
  let stage: WriteStage?

  init?(_ name: String) {
    if let match = name.wholeMatch(of: /([po])([0-9]+)\.jpg(?:\.(part|tmp|rotate))?/), let number = Int(match.2) {
      kind = match.1 == "p" ? .page : .original
      self.number = number
      stage = match.3.flatMap { WriteStage(rawValue: String($0)) }
    } else if let match = name.wholeMatch(of: /f([0-9]+)\.json/), let number = Int(match.1) {
      kind = .filterRecord
      self.number = number
      stage = nil
    } else {
      return nil
    }
  }
}

extension URL {
  /// The untouched photo of this page, after upright turning and before any filter. Nil when this is not a stored page.
  var original: URL? { pageSibling { "o\($0).jpg" } }

  /// Where the filter last given to this page is recorded. Nil when this is not a stored page.
  var filterRecord: URL? { pageSibling { "f\($0).json" } }

  func staged(_ stage: WriteStage) -> URL { appendingPathExtension(stage.rawValue) }

  // Draft crops put a capture name before the page part, as in `2-1700000000000-p1.jpg`.
  private func pageSibling(_ sibling: (Substring) -> String) -> URL? {
    guard let match = lastPathComponent.wholeMatch(of: /(.*)p([0-9]+)\.jpg/) else { return nil }
    return deletingLastPathComponent().file(match.1 + sibling(match.2))
  }
}
