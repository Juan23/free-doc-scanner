import CoreGraphics
import FDSEngine

enum EngineError: Error, Equatable {
  case invalidArgument
  case tooLarge
  case outOfMemory
  case internalError
}

/// Corners in photo pixels.
struct PageCorners: Equatable, Sendable {
  var topLeft: CGPoint
  var topRight: CGPoint
  var bottomRight: CGPoint
  var bottomLeft: CGPoint
}

enum CleanTone: Sendable {
  case colour
  case grayscale
}

/// The calls block until the work is done, so run them off the main actor.
enum Engine {
  /// Returns the whole photo's corners when no page stands out.
  static func findPage(in photo: EngineImage) throws -> PageCorners {
    var quad = fds_quad()
    try check(photo.withView { fds_find_page($0, &quad) })
    return PageCorners(quad)
  }

  /// Zero turns on whole-photo corners means that the page equals the photo.
  static func cropPage(
    _ photo: EngineImage, to corners: PageCorners
  ) throws -> (page: EngineImage, clockwiseQuarterTurns: Int) {
    var quad = fds_quad(corners)
    var turns: Int32 = 0
    let page = try makeImage { page in
      photo.withView { fds_crop_page($0, &quad, page, &turns) }
    }
    return (page, Int(turns))
  }

  static func turn(_ image: EngineImage, clockwiseQuarterTurns: Int) throws -> EngineImage {
    let turns = Int32(clockwiseQuarterTurns % 4)
    return try makeImage { turned in
      image.withView { fds_turn($0, turns, turned) }
    }
  }

  static func shrink(_ image: EngineImage, width: Int, height: Int) throws -> EngineImage {
    let width = Int32(clamping: width)
    let height = Int32(clamping: height)
    return try makeImage { small in
      image.withView { fds_shrink($0, width, height, small) }
    }
  }
}

/// A page analysed once, for any number of draws.
// Unchecked: the native analysis never changes, and engine.h allows draws on several threads.
final class CleanPage: @unchecked Sendable {
  private let handle: OpaquePointer

  init(analysing page: EngineImage) throws {
    handle = try makeHandle { prepared in
      page.withView { fds_clean_prepare($0, prepared) }
    }
  }

  deinit { fds_clean_release(handle) }

  /// `source` is the analysed page at any size. Strength runs from 0 (Light) through 1 (Normal) to 2 (Strong).
  func draw(_ source: EngineImage, strength: Double, tone: CleanTone) throws -> EngineImage {
    try withExtendedLifetime(self) {
      try makeImage { cleaned in
        source.withView { fds_clean_draw(handle, $0, strength, fds_tone(tone), cleaned) }
      }
    }
  }
}

/// Opaque sRGB pixels in the engine's layout.
// Unchecked: the pixels are complete before init returns and never change after it.
final class EngineImage: @unchecked Sendable {
  private static let channels = 4

  private let view: fds_image
  private let pixelOwner: AnyObject

  var width: Int { Int(view.width) }
  var height: Int { Int(view.height) }

  init(_ image: CGImage) throws {
    guard let width = Int32(exactly: image.width), let height = Int32(exactly: image.height) else {
      throw EngineError.tooLarge
    }
    let bytesPerRow = image.width * Self.channels
    guard
      let context = CGContext(
        data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: bytesPerRow,
        space: Self.sRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
      context.bytesPerRow == bytesPerRow, let pixels = context.data
    else { throw EngineError.outOfMemory }
    let bounds = CGRect(x: 0, y: 0, width: image.width, height: image.height)
    // White under the picture makes every pixel opaque, as the engine requires.
    context.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
    context.fill(bounds)
    context.draw(image, in: bounds)
    view = fds_image(rgba: UnsafePointer(pixels.assumingMemoryBound(to: UInt8.self)), width: width, height: height)
    pixelOwner = context
  }

  fileprivate init(_ bitmap: NativeBitmap) {
    view = fds_bitmap_view(bitmap.handle)
    pixelOwner = bitmap
  }

  /// The result shares these pixels and keeps them alive.
  func cgImage() throws -> CGImage {
    let bytesPerRow = width * Self.channels
    let retained = Unmanaged.passRetained(self)
    guard
      let provider = CGDataProvider(
        dataInfo: retained.toOpaque(), data: view.rgba, size: bytesPerRow * height,
        releaseData: { owner, _, _ in
          guard let owner else { return }
          Unmanaged<EngineImage>.fromOpaque(owner).release()
        })
    else {
      retained.release()
      throw EngineError.outOfMemory
    }
    guard
      let image = CGImage(
        width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 8 * Self.channels, bytesPerRow: bytesPerRow,
        space: Self.sRGB, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
        provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    else { throw EngineError.internalError }
    return image
  }

  fileprivate func withView<Result>(_ body: (UnsafePointer<fds_image>) -> Result) -> Result {
    withExtendedLifetime(self) { withUnsafePointer(to: view, body) }
  }

  private static var sRGB: CGColorSpace { CGColorSpace(name: CGColorSpace.sRGB)! }
}

private final class NativeBitmap {
  let handle: OpaquePointer

  init(_ handle: OpaquePointer) { self.handle = handle }

  deinit { fds_bitmap_release(handle) }
}

private func makeImage(_ call: (UnsafeMutablePointer<OpaquePointer?>) -> fds_status) throws -> EngineImage {
  EngineImage(NativeBitmap(try makeHandle(call)))
}

private func makeHandle(_ call: (UnsafeMutablePointer<OpaquePointer?>) -> fds_status) throws -> OpaquePointer {
  var handle: OpaquePointer?
  try check(call(&handle))
  guard let handle else { throw EngineError.internalError }
  return handle
}

private func check(_ status: fds_status) throws {
  switch status {
  case FDS_OK: return
  case FDS_INVALID_ARGUMENT: throw EngineError.invalidArgument
  case FDS_TOO_LARGE: throw EngineError.tooLarge
  case FDS_OUT_OF_MEMORY: throw EngineError.outOfMemory
  default: throw EngineError.internalError
  }
}

extension PageCorners {
  fileprivate init(_ quad: fds_quad) {
    let (topLeft, topRight, bottomRight, bottomLeft) = quad.corners
    self.init(
      topLeft: CGPoint(topLeft), topRight: CGPoint(topRight), bottomRight: CGPoint(bottomRight),
      bottomLeft: CGPoint(bottomLeft))
  }
}

extension fds_quad {
  fileprivate init(_ corners: PageCorners) {
    self.init(
      corners: (
        fds_point(corners.topLeft), fds_point(corners.topRight), fds_point(corners.bottomRight),
        fds_point(corners.bottomLeft)
      ))
  }
}

extension CGPoint {
  fileprivate init(_ point: fds_point) { self.init(x: point.x, y: point.y) }
}

extension fds_point {
  fileprivate init(_ point: CGPoint) { self.init(x: point.x, y: point.y) }
}

extension fds_tone {
  fileprivate init(_ tone: CleanTone) {
    switch tone {
    case .colour: self = FDS_COLOUR
    case .grayscale: self = FDS_GRAYSCALE
    }
  }
}
