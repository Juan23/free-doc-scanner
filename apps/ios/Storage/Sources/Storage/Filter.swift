import Foundation

public struct Filter: Codable, Equatable, Sendable {
  public enum Kind: String, Codable, Sendable { case original, clean, gray }

  public static let original = Filter(kind: .original, strength: 1)
  public static let normal = Filter(kind: .clean, strength: 1)

  public var kind: Kind
  /// 0 (Light) through 1 (Normal) to 2 (Strong).
  public var strength: Double

  public init(kind: Kind, strength: Double) {
    self.kind = kind
    self.strength = strength
  }
}

/// The image work that storage needs. Each function returns a complete JPEG.
public protocol PageProcessor: Sendable {
  /// `corners` run clockwise from the top left, in photo pixels.
  func crop(photo: URL, corners: [Point]) async throws -> Data
  /// Called for Clean and Grayscale only. Original is a file copy.
  func render(original: URL, filter: Filter) async throws -> Data
  /// `clockwiseQuarterTurns` is 1 to 3.
  func turn(jpeg: Data, clockwiseQuarterTurns: Int) async throws -> Data
  /// Encodes at JPEG quality 90.
  func shrink(jpeg: Data, width: Int, height: Int) async throws -> Data
}

public struct Point: Codable, Equatable, Sendable {
  public var x, y: Double

  public init(x: Double, y: Double) {
    self.x = x
    self.y = y
  }
}

public struct FilterResult: Equatable, Sendable {
  public enum Status: Sendable { case changed, unchanged, failed }

  public let page: URL
  public let status: Status
  /// A failed page can still have been written.
  public let written: Bool
}
