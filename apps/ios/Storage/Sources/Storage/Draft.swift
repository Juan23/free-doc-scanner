import Foundation

public struct DraftPage: Codable, Equatable, Sendable {
  /// The accepted photo.
  public internal(set) var shot: URL
  /// Clockwise from the top left, in photo pixels.
  public let corners: [Point]
  /// Where the cropped page goes.
  public internal(set) var output: URL
}

/// The new photo in corner review, which is not a page until the user accepts it.
public struct DraftReview: Codable, Equatable, Sendable {
  public internal(set) var shot: URL
  /// The index of the accepted page that this photo retakes.
  public let replacing: Int?
}

/// The capture that is saved after each new and each accepted photo.
public struct Draft: Codable, Equatable, Sendable {
  public internal(set) var revision: Int
  public let scanID: String
  /// The file number of the first new page.
  let first: Int
  /// The shown position of the first new page. Drafts from older app versions omit it.
  let firstPosition: Int?
  /// Whether the pages go to a scan that existed before.
  public let added: Bool
  public internal(set) var pages: [DraftPage]
  public let filter: Filter
  var finalizing: Bool?
  public internal(set) var review: DraftReview?

  /// Whether saving has started, after which pages cannot change.
  public var isFinalizing: Bool { finalizing ?? false }

  /// Counts the photo in review too, unless it retakes a page.
  public var pageCount: Int { pages.count + (review != nil && review?.replacing == nil ? 1 : 0) }

  public func position(ofPageAt index: Int) -> Int { (firstPosition ?? first) + index }

  private enum CodingKeys: String, CodingKey {
    case revision, scanID = "scanId", first, firstPosition, added, pages, filter, finalizing, review
  }
}

public enum PageAction: String, Sendable { case prepare, save, filter }

/// Nil when no page failed.
public func failureMessage(_ action: PageAction, pages: [Int]) -> String? {
  guard !pages.isEmpty else { return nil }
  return "Could not \(action.rawValue) \(pages.count == 1 ? "page" : "pages") \(pages.map(String.init).joined(separator: ", "))."
}
