import Foundation
import ImageIO
import Storage
import Testing
import UniformTypeIdentifiers

@testable import FreeDocScanner

final class PageProcessorTests {
  private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
  private let processor: any PageProcessor = EnginePageProcessor()

  init() throws { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }

  deinit { try? FileManager.default.removeItem(at: folder) }

  @Test func cropsASidewaysPhotoUpright() async throws {
    // The camera stores the sensor's pixels and this tag, which says to show them a quarter turn clockwise.
    let photo = try save(jpeg(fourColours(width: 120, height: 80), orientation: .right))

    let page = try await processor.crop(photo: photo, corners: rectangle(x: 8, y: 8, width: 64, height: 48))

    let pixels = try pixels(of: page)
    #expect(pixels.count == 48)
    #expect(pixels[0].count == 64)
    #expect(pixels[24][16].isClose(to: ink))
    #expect(pixels[24][48].isClose(to: brick))
  }

  @Test func keepsTheBytesOfAnUntouchedPlainPhoto() async throws {
    let plain = try withoutExif(jpeg(fourColours(width: 120, height: 80)))

    let page = try await processor.crop(photo: save(plain), corners: rectangle(x: 0, y: 0, width: 120, height: 80))

    #expect(page == plain)
  }

  @Test func redrawsAnUntouchedPhotoThatHasAnOrientationTag() async throws {
    let photo = try save(jpeg(fourColours(width: 120, height: 80), orientation: .right))

    let page = try await processor.crop(photo: photo, corners: rectangle(x: 0, y: 0, width: 80, height: 120))

    let pixels = try pixels(of: page)
    #expect(pixels.count == 120)
    #expect(pixels[30][20].isClose(to: ink))
  }

  @Test func turnsAPageClockwise() async throws {
    let page = try jpeg(fourColours(width: 120, height: 80))

    let turned = try await processor.turn(jpeg: page, clockwiseQuarterTurns: 1)

    let pixels = try pixels(of: turned)
    #expect(pixels.count == 120)
    #expect(pixels[30][20].isClose(to: ink))
    #expect(pixels[30][60].isClose(to: brick))
  }

  @Test func cleanWhitensThePaperAndKeepsTheInkColour() async throws {
    let original = try save(jpeg(stampOnCreamPaper()))

    let light = try await processor.render(original: original, filter: Filter(kind: .clean, strength: 0))
    let strong = try await processor.render(original: original, filter: Filter(kind: .clean, strength: 2))

    let pixels = try pixels(of: strong)
    #expect(pixels[40][100].isClose(to: Colour(red: 255, green: 255, blue: 255)))
    #expect(pixels[stampRow][100].colourfulness > 80)
    #expect(light != strong)
  }

  @Test func grayscaleHasNoColour() async throws {
    let original = try save(jpeg(stampOnCreamPaper()))

    let page = try await processor.render(original: original, filter: Filter(kind: .gray, strength: 1))

    #expect(try pixels(of: page).joined().allSatisfy { $0.colourfulness <= 2 })
  }

  @Test @StorageActor func savesAnAcceptedPhotoAsAPage() async throws {
    let photo = try save(jpeg(stampOnCreamPaper(), orientation: .right))
    let store = ScanStore(documents: folder, processor: processor)
    let review = try await reviewPhoto(at: photo)
    #expect(review.image.width == 260)
    #expect(review.image.height == 200)

    let capture = try store.newDraft()
    let page = try capture.accept(photo: photo, corners: rectangle(x: 10, y: 10, width: 240, height: 180))
    let queue = DraftQueue(capture)
    queue.enqueue(page, reviewed: review.photo)
    await queue.start().value
    #expect(queue.status.failedPages.isEmpty)
    let scan = try await capture.finish()

    let files = folder.appending(path: "scans/\(scan.id)")
    let original = try pixels(of: Data(contentsOf: files.appending(path: "o1.jpg")))
    #expect(original.count == 180)
    #expect(original[0].count == 240)
    #expect(original[90][40].isClose(to: cream))
    let saved = try pixels(of: Data(contentsOf: files.appending(path: "p1.jpg")))
    #expect(saved[90][40].isClose(to: Colour(red: 255, green: 255, blue: 255)))
    let filter = try Data(contentsOf: files.appending(path: "f1.json"))
    #expect(try JSONDecoder().decode(Filter.self, from: filter) == .normal)
  }

  private func save(_ jpeg: Data) throws -> URL {
    let url = folder.appending(path: "photo.jpg")
    try jpeg.write(to: url)
    return url
  }
}

/// Brick and leaf above ink and straw.
private func fourColours(width: Int, height: Int) throws -> CGImage {
  try paddedBGRAImage(
    (0..<height).map { y in
      (0..<width).map { x in
        if y < height / 2 { x < width / 2 ? brick : leaf } else { x < width / 2 ? ink : straw }
      }
    })
}

private let stampRow = 130
private let cream = Colour(red: 215, green: 200, blue: 170)

private func stampOnCreamPaper() throws -> CGImage {
  return try paddedBGRAImage(
    (0..<260).map { y in
      (0..<200).map { x in abs(y - stampRow) < 6 && (40..<160).contains(x) ? brick : cream }
    })
}

private func jpeg(_ image: CGImage, orientation: CGImagePropertyOrientation = .up) throws -> Data {
  let data = NSMutableData()
  let destination = try #require(CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil))
  CGImageDestinationAddImage(destination, image, [kCGImagePropertyOrientation: orientation.rawValue] as CFDictionary)
  try #require(CGImageDestinationFinalize(destination))
  return data as Data
}

/// ImageIO writes an EXIF block into every JPEG.
private func withoutExif(_ jpeg: Data) throws -> Data {
  let marker = try #require(jpeg.firstRange(of: Data([0xff, 0xe1])))
  let length = Int(jpeg[marker.upperBound]) << 8 | Int(jpeg[marker.upperBound + 1])
  return jpeg[..<marker.lowerBound] + jpeg[(marker.upperBound + length)...]
}

/// The stored pixels, whatever the orientation tag says.
private func pixels(of jpeg: Data) throws -> [[Colour]] {
  let source = try #require(CGImageSourceCreateWithData(jpeg as CFData, nil))
  return try colours(of: #require(CGImageSourceCreateImageAtIndex(source, 0, nil)))
}

private func rectangle(x: Double, y: Double, width: Double, height: Double) -> [Point] {
  [
    Point(x: x, y: y), Point(x: x + width, y: y), Point(x: x + width, y: y + height), Point(x: x, y: y + height),
  ]
}

extension Colour {
  fileprivate var colourfulness: UInt8 { max(red, green, blue) - min(red, green, blue) }

  /// JPEG changes colours a little.
  fileprivate func isClose(to other: Colour) -> Bool {
    zip([red, green, blue], [other.red, other.green, other.blue]).allSatisfy { abs(Int($0) - Int($1)) <= 12 }
  }
}
