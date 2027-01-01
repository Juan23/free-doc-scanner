import CoreGraphics
import Testing

@testable import FreeDocScanner

private struct Colour: Equatable {
  var red: UInt8
  var green: UInt8
  var blue: UInt8
}

private let brick = Colour(red: 200, green: 40, blue: 10)
private let leaf = Colour(red: 20, green: 180, blue: 60)
private let ink = Colour(red: 30, green: 50, blue: 220)
private let straw = Colour(red: 240, green: 210, blue: 90)

struct EngineTests {
  @Test func turnsAPhotoClockwise() throws {
    let photo = try paddedBGRAImage([
      [brick, brick, brick, leaf, leaf, leaf],
      [brick, brick, brick, leaf, leaf, leaf],
      [ink, ink, ink, straw, straw, straw],
      [ink, ink, ink, straw, straw, straw],
    ])

    let turned = try Engine.turn(EngineImage(photo), clockwiseQuarterTurns: 1)

    #expect(
      try colours(of: turned.cgImage()) == [
        [ink, ink, brick, brick],
        [ink, ink, brick, brick],
        [ink, ink, brick, brick],
        [straw, straw, leaf, leaf],
        [straw, straw, leaf, leaf],
        [straw, straw, leaf, leaf],
      ])
  }

  @Test func reportsWhyTheEngineRefusedASize() throws {
    let photo = try EngineImage(paddedBGRAImage([[brick, leaf]]))

    #expect(throws: EngineError.invalidArgument) { try Engine.shrink(photo, width: 0, height: 1) }
    #expect(throws: EngineError.tooLarge) { try Engine.shrink(photo, width: .max, height: 1) }
  }
}

private let bgra = CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
private let rowPadding = 24

private func paddedBGRAImage(_ rows: [[Colour]]) throws -> CGImage {
  let context = try paddedBGRAContext(width: rows[0].count, height: rows.count)
  let bytes = try #require(context.data).assumingMemoryBound(to: UInt8.self)
  for (y, row) in rows.enumerated() {
    for (x, colour) in row.enumerated() {
      let pixel = bytes + y * context.bytesPerRow + x * 4
      (pixel[0], pixel[1], pixel[2]) = (colour.blue, colour.green, colour.red)
    }
  }
  return try #require(context.makeImage())
}

private func colours(of image: CGImage) throws -> [[Colour]] {
  let context = try paddedBGRAContext(width: image.width, height: image.height)
  context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
  let bytes = try #require(context.data).assumingMemoryBound(to: UInt8.self)
  return (0..<image.height).map { y in
    (0..<image.width).map { x in
      let pixel = bytes + y * context.bytesPerRow + x * 4
      return Colour(red: pixel[2], green: pixel[1], blue: pixel[0])
    }
  }
}

private func paddedBGRAContext(width: Int, height: Int) throws -> CGContext {
  let sRGB = try #require(CGColorSpace(name: CGColorSpace.sRGB))
  return try #require(
    CGContext(
      data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4 + rowPadding,
      space: sRGB, bitmapInfo: bgra))
}
