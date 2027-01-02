import CoreGraphics
import Storage
import Testing

@testable import FreeDocScanner

struct CornerDragTests {
  // A tenth of the photo's size, 24 points from the left and the top.
  private let frame = PhotoFrame(photo: CGSize(width: 3000, height: 4000), in: CGSize(width: 348, height: 448))
  private let corners = [
    Point(x: 500, y: 500), Point(x: 2500, y: 500), Point(x: 2500, y: 3500), Point(x: 500, y: 3500),
  ]

  @Test func aTouchTakesTheNearestCornerWithin60Points() throws {
    // The top right corner is drawn at (274, 74).
    #expect(CornerDrag(at: CGPoint(x: 274, y: 133), corners: corners, in: frame)?.corner == 1)
    #expect(CornerDrag(at: CGPoint(x: 274, y: 135), corners: corners, in: frame) == nil)
  }

  @Test func aCornerKeepsItsDistanceToTheFinger() throws {
    let drag = try #require(CornerDrag(at: CGPoint(x: 94, y: 94), corners: corners, in: frame))

    let once = drag.move(corners, by: CGSize(width: 10, height: 5), in: frame)
    #expect(once[0] == Point(x: 600, y: 550))
    // A drag reports the distance from its start each time, not from the last move.
    let twice = drag.move(once, by: CGSize(width: 20, height: 5), in: frame)
    #expect(twice == [Point(x: 700, y: 550)] + corners[1...])
  }

  @Test func aCornerStaysInsideThePhoto() throws {
    let drag = try #require(CornerDrag(at: CGPoint(x: 274, y: 374), corners: corners, in: frame))

    #expect(drag.move(corners, by: CGSize(width: 900, height: 900), in: frame)[2] == Point(x: 3000, y: 4000))
  }

  @Test func aCornerStopsWhereTheShapeWouldFoldOver() throws {
    let drag = try #require(CornerDrag(at: CGPoint(x: 74, y: 74), corners: corners, in: frame))

    // Past the line between its two neighbours.
    #expect(drag.move(corners, by: CGSize(width: 150, height: 200), in: frame) == corners)
  }
}
