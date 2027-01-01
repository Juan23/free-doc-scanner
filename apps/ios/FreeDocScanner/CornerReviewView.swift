import Storage
import SwiftUI

/// The photo with its page outline and a handle on each corner.
struct CornerReviewView: View {
  let review: CornerReview
  let setCorners: ([Point]) -> Void
  @State private var drag: CornerDrag?
  @State private var finger = CGPoint.zero
  // Resets also when the system cancels the gesture, which calls no end handler.
  @GestureState private var isTouching = false

  var body: some View {
    GeometryReader { space in
      let frame = PhotoFrame(photo: CGSize(width: review.image.width, height: review.image.height), in: space.size)
      ZStack {
        photo(scale: frame.scale).position(x: space.size.width / 2, y: space.size.height / 2)
        outline(in: frame)
        ForEach(review.corners.indices, id: \.self) { handle($0, in: frame) }
        if let drag { magnifier(on: drag.corner, in: frame, space: space.size) }
      }
      .contentShape(.rect)
      .gesture(
        DragGesture(minimumDistance: 0)
          .updating($isTouching) { _, isTouching, _ in isTouching = true }
          .onChanged { touch in
            finger = touch.location
            drag = drag ?? CornerDrag(at: touch.startLocation, corners: review.corners, in: frame)
            if let drag { setCorners(drag.move(review.corners, by: touch.translation, in: frame)) }
          })
    }
    .onChange(of: isTouching) { if !isTouching { drag = nil } }
    .defersSystemGestures(on: .all)
    .sensoryFeedback(.impact(weight: .light), trigger: drag?.corner) { $1 != nil }
  }

  private func photo(scale: Double) -> some View {
    Image(decorative: review.image, scale: 1)
      .resizable()
      .frame(width: Double(review.image.width) * scale, height: Double(review.image.height) * scale)
  }

  /// One drawing, because separate views moved a frame apart during a drag.
  private func outline(in frame: PhotoFrame) -> some View {
    Canvas { context, _ in
      let corners = review.corners.map(frame.position)
      let page = Path {
        $0.addLines(corners)
        $0.closeSubpath()
      }
      context.fill(page, with: .style(.tint.opacity(0.1)))
      context.stroke(page, with: .style(.tint), lineWidth: 2)
      for corner in corners {
        let circle = CGRect(origin: corner, size: .zero)
        context.fill(Path(ellipseIn: circle.insetBy(dx: -15, dy: -15)), with: .color(.white))
        context.fill(Path(ellipseIn: circle.insetBy(dx: -12, dy: -12)), with: .style(.tint))
      }
    }
  }

  private func handle(_ corner: Int, in frame: PhotoFrame) -> some View {
    Color.clear
      .frame(width: 44, height: 44)
      .contentShape(.rect)
      .position(frame.position(of: review.corners[corner]))
      .accessibilityElement()
      .accessibilityLabel(Self.names[corner])
      .accessibilityAction(named: "Move Up") { nudge(corner, x: 0, y: -1, in: frame) }
      .accessibilityAction(named: "Move Down") { nudge(corner, x: 0, y: 1, in: frame) }
      .accessibilityAction(named: "Move Left") { nudge(corner, x: -1, y: 0, in: frame) }
      .accessibilityAction(named: "Move Right") { nudge(corner, x: 1, y: 0, in: frame) }
  }

  private static let names: [LocalizedStringKey] = [
    "Top left corner", "Top right corner", "Bottom right corner", "Bottom left corner",
  ]

  private func nudge(_ corner: Int, x: Double, y: Double, in frame: PhotoFrame) {
    let step = 4.0
    let distance = CGSize(width: x * step, height: y * step)
    setCorners(CornerDrag(corner: corner, of: review.corners).move(review.corners, by: distance, in: frame))
  }

  /// The photo around the corner at three times its size, above the finger or beside it.
  private func magnifier(on corner: Int, in frame: PhotoFrame, space: CGSize) -> some View {
    let diameter = 120.0
    let scale = 3 * frame.scale
    let offset = diameter / 2 + 28
    let hasRoomAbove = finger.y - offset >= diameter / 2
    let side = finger.x < space.width / 2 ? offset : -offset
    let x = hasRoomAbove ? finger.x : finger.x + side
    let y = hasRoomAbove ? finger.y - offset : finger.y
    let point = review.corners[corner]
    return Color.black
      .frame(width: diameter, height: diameter)
      .overlay(alignment: .topLeading) {
        photo(scale: scale).offset(x: diameter / 2 - point.x * scale, y: diameter / 2 - point.y * scale)
      }
      .overlay {
        Image(systemName: "plus").font(.title3.weight(.black)).foregroundStyle(.black)
        Image(systemName: "plus").font(.title3.weight(.light)).foregroundStyle(.white)
      }
      .clipShape(.circle)
      .overlay { Circle().strokeBorder(.white, lineWidth: 2) }
      .position(
        x: min(max(x, diameter / 2), space.width - diameter / 2),
        y: min(max(y, diameter / 2), space.height - diameter / 2)
      )
      .allowsHitTesting(false)
      .accessibilityHidden(true)
  }
}
