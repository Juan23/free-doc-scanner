import CoreGraphics
import Storage

/// Where corner review draws the photo, in view points.
struct PhotoFrame: Equatable {
  /// Keeps a handle on the photo's edge whole and away from the screen's edge.
  private static let margin = 24.0

  let photo: CGSize
  let scale: Double
  let origin: CGPoint

  init(photo: CGSize, in space: CGSize) {
    self.photo = photo
    scale = max(0, min((space.width - 2 * Self.margin) / photo.width, (space.height - 2 * Self.margin) / photo.height))
    origin = CGPoint(x: (space.width - photo.width * scale) / 2, y: (space.height - photo.height * scale) / 2)
  }

  func position(of corner: Point) -> CGPoint {
    CGPoint(x: origin.x + corner.x * scale, y: origin.y + corner.y * scale)
  }
}

/// One corner that follows a finger. Corners run clockwise from the top left, in photo pixels.
struct CornerDrag: Equatable {
  private static let reach = 60.0

  let corner: Int
  private let start: Point

  /// Nil when no corner is close enough to the touch.
  init?(at touch: CGPoint, corners: [Point], in frame: PhotoFrame) {
    let distances = corners.map {
      let position = frame.position(of: $0)
      return hypot(position.x - touch.x, position.y - touch.y)
    }
    guard let nearest = distances.indices.min(by: { distances[$0] < distances[$1] }), distances[nearest] < Self.reach
    else { return nil }
    self.init(corner: nearest, of: corners)
  }

  init(corner: Int, of corners: [Point]) {
    self.corner = corner
    start = corners[corner]
  }

  /// `distance` counts from the start of the drag. A move that folds the shape over changes nothing.
  func move(_ corners: [Point], by distance: CGSize, in frame: PhotoFrame) -> [Point] {
    guard frame.scale > 0 else { return corners }
    var moved = corners
    moved[corner] = Point(
      x: min(max(start.x + distance.width / frame.scale, 0), frame.photo.width),
      y: min(max(start.y + distance.height / frame.scale, 0), frame.photo.height))
    return isConvex(moved) ? moved : corners
  }
}

private func isConvex(_ corners: [Point]) -> Bool {
  corners.indices.allSatisfy { index in
    let (from, turn, to) = (corners[index], corners[(index + 1) % 4], corners[(index + 2) % 4])
    return (turn.x - from.x) * (to.y - turn.y) - (turn.y - from.y) * (to.x - turn.x) > 0
  }
}
