import CoreGraphics
import Storage
import Testing

@testable import FreeDocScanner

@MainActor
final class FilterPreviewTests {
  private var drawn: [Double] = []
  private var firstDraw: CheckedContinuation<Void, Never>?

  @Test func aSlowDrawIsFollowedByTheNewestSliderValueOnly() async throws {
    let preview = FilterPreview { await self.draw($0) }
    preview.show(Filter(kind: .clean, strength: 0.2))
    while firstDraw == nil { await Task.yield() }

    for strength in [0.5, 0.8, 1.5] { preview.show(Filter(kind: .clean, strength: strength)) }
    for _ in 0..<100 { await Task.yield() }
    firstDraw?.resume()
    while preview.image?.width != 15 { await Task.yield() }

    #expect(drawn == [0.2, 1.5])
  }

  /// The width tells the strengths apart.
  private func draw(_ filter: Filter) async -> CGImage? {
    drawn.append(filter.strength)
    if drawn.count == 1 { await withCheckedContinuation { firstDraw = $0 } }
    let row = [Colour](repeating: brick, count: Int(filter.strength * 10))
    return try? paddedBGRAImage([row])
  }
}
