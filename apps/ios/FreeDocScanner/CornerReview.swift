import CoreGraphics
import Foundation
import Storage
import os

/// A photo decoded once, for the corner review screen and for the crop.
struct CornerReview: Sendable {
  /// Upright. It shares the photo's pixels, so they stay in memory until the screen lets go of it.
  let image: CGImage
  /// Clockwise from the top left, in `image` pixels. The whole photo's corners when no page stands out.
  var corners: [Point]
  let photo: ReviewedPhoto
}

@concurrent func reviewPhoto(at url: URL) async throws -> CornerReview {
  let file = try Data(contentsOf: url)
  let photo = try EngineImage(decoding: file)
  let held = OSAllocatedUnfairLock<EngineImage?>(initialState: photo)
  let found = try Engine.findPage(in: photo)
  return CornerReview(
    image: try photo.cgImage(),
    corners: [found.topLeft, found.topRight, found.bottomRight, found.bottomLeft].map { Point(x: $0.x, y: $0.y) },
    photo: ReviewedPhoto { corners in
      try await crop(held, file: file, corners: corners)
    } dispose: {
      held.withLock { $0 = nil }
    })
}

@concurrent private func crop(
  _ held: OSAllocatedUnfairLock<EngineImage?>, file: Data, corners: [Point]
) async throws -> Data {
  // Taking the photo out lets its pixels go before the page is encoded.
  guard let photo = held.withLock({ $0.take() }) else { throw PhotoError.alreadyUsed }
  return try croppedJPEG(of: consume photo, file: file, corners: corners)
}

extension PhotoError: LocalizedError {
  var errorDescription: String? {
    self == .unreadable ? String(localized: "The photo cannot be read.") : EngineError.internalError.errorDescription
  }
}

extension EngineError: LocalizedError {
  var errorDescription: String? {
    self == .outOfMemory
      ? String(localized: "The phone is low on memory.") : String(localized: "The photo cannot be processed.")
  }
}
