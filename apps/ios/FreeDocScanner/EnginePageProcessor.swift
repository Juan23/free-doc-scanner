import Foundation
import ImageIO
import Storage
import UniformTypeIdentifiers

enum PhotoError: Error, Equatable {
  case unreadable
  case cannotEncode
  case alreadyUsed
}

struct EnginePageProcessor: PageProcessor {
  @concurrent func crop(photo: URL, corners: [Point]) async throws -> Data {
    let file = try Data(contentsOf: photo)
    return try croppedJPEG(of: EngineImage(decoding: file), file: file, corners: corners)
  }

  @concurrent func render(original: URL, filter: Filter) async throws -> Data {
    try cleaned(Data(contentsOf: original), with: filter).jpeg()
  }

  @concurrent func turn(jpeg: Data, clockwiseQuarterTurns: Int) async throws -> Data {
    try Engine.turn(EngineImage(decoding: jpeg), clockwiseQuarterTurns: clockwiseQuarterTurns).jpeg()
  }

  @concurrent func shrink(jpeg: Data, width: Int, height: Int) async throws -> Data {
    try Engine.shrink(EngineImage(decoding: jpeg), width: width, height: height).jpeg()
  }

  // A separate function, so that the photo and its analysis go before the page is encoded.
  private func cleaned(_ file: Data, with filter: Filter) throws -> EngineImage {
    let photo = try EngineImage(decoding: file)
    return try CleanPage(analysing: photo)
      .draw(photo, strength: filter.strength, tone: filter.tone)
  }
}

extension Filter {
  var tone: CleanTone { kind == .gray ? .grayscale : .colour }
}

/// `file` holds the bytes that `photo` was decoded from.
func croppedJPEG(of photo: consuming EngineImage, file: Data, corners: [Point]) throws -> Data {
  let isWhole = corners == photo.corners
  let (page, turns) = try Engine.cropPage(photo, to: PageCorners(corners))
  if isWhole, turns == 0, isPlainJPEG(file) { return file }
  // The encoder needs memory too, so the photo goes first.
  _ = consume photo
  return try page.jpeg()
}

/// Refuses APP1 before the frame header, because it may carry an EXIF orientation that PDF viewers ignore.
private func isPlainJPEG(_ file: Data) -> Bool {
  guard file.starts(with: [0xff, 0xd8]) else { return false }
  var index = 2
  while index + 9 < file.count, file[index] == 0xff {
    switch file[index + 1] {
    case 0xe1: return false
    // DHT, JPG and DAC sit among the start-of-frame markers.
    case 0xc4, 0xc8, 0xcc: break
    case 0xc0...0xcf: return true
    default: break
    }
    index += 2 + (Int(file[index + 2]) << 8 | Int(file[index + 3]))
  }
  return false
}

extension EngineImage {
  convenience init(decoding file: Data) throws {
    // ImageIO applies the orientation tag to thumbnails only. Without a size limit, a thumbnail has every pixel.
    let options = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true]
    guard let source = CGImageSourceCreateWithData(file as CFData, nil),
      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    else { throw PhotoError.unreadable }
    try self.init(image)
  }

  /// Clockwise from the top left.
  fileprivate var corners: [Point] {
    let (right, bottom) = (Double(width), Double(height))
    return [Point(x: 0, y: 0), Point(x: right, y: 0), Point(x: right, y: bottom), Point(x: 0, y: bottom)]
  }

  func jpeg() throws -> Data {
    let data = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else {
      throw PhotoError.cannotEncode
    }
    let quality = [kCGImageDestinationLossyCompressionQuality: 0.9]
    CGImageDestinationAddImage(destination, try cgImage(), quality as CFDictionary)
    guard CGImageDestinationFinalize(destination) else { throw PhotoError.cannotEncode }
    return data as Data
  }
}

extension PageCorners {
  /// `corners` run clockwise from the top left.
  init(_ corners: [Point]) throws {
    guard corners.count == 4 else { throw EngineError.invalidArgument }
    let points = corners.map { CGPoint(x: $0.x, y: $0.y) }
    self.init(topLeft: points[0], topRight: points[1], bottomRight: points[2], bottomLeft: points[3])
  }
}
