import CoreGraphics
import Foundation
import Observation
import Storage
import SwiftUI

/// One page drawn with a filter while the user chooses it. Nothing is saved.
@MainActor @Observable
final class FilterPreview {
  /// Nil until the first draw is ready.
  private(set) var image: CGImage?
  /// Stays empty when the page cannot be read.
  private(set) var thumbnails: [Filter.Kind: CGImage] = [:]

  /// Holds the full-size photo until it ends.
  @ObservationIgnored private(set) var analysis: Task<Void, Never>?
  @ObservationIgnored private let draw: @Sendable (Filter) async -> CGImage?
  @ObservationIgnored private var newest: Filter?
  @ObservationIgnored private var isDrawing = false

  init(draw: @escaping @Sendable (Filter) async -> CGImage?) { self.draw = draw }

  /// Analyses the page at once. `longSide` is the size of the draws, in pixels.
  convenience init(page: URL, store: ScanStore, longSide: Int) {
    let analysed = Task { try await PreviewPage.analyse(store.heldPhoto(for: page), longSide: longSide) }
    self.init { filter in try? await analysed.value.draw(filter) }
    analysis = Task { thumbnails = await (try? analysed.value.thumbnails()) ?? [:] }
  }

  /// Values that arrive during a draw wait, and only the newest of them is drawn.
  func show(_ filter: Filter) {
    newest = filter
    guard !isDrawing else { return }
    isDrawing = true
    Task {
      while let next = newest {
        newest = nil
        image = await draw(next) ?? image
      }
      isDrawing = false
    }
  }
}

/// A small copy of a page with the analysis of the whole photo, so that a draw looks like the saved page.
private struct PreviewPage: Sendable {
  private static let thumbnailLongSide = 320

  let photo: EngineImage
  let analysis: CleanPage

  @concurrent static func analyse(_ url: URL, longSide: Int) async throws -> PreviewPage {
    let photo = try EngineImage(decoding: Data(contentsOf: url))
    return try PreviewPage(photo: photo.shrunk(toLongSide: longSide), analysis: CleanPage(analysing: photo))
  }

  @concurrent func draw(_ filter: Filter) async throws -> CGImage { try drawn(filter).cgImage() }

  @concurrent func thumbnails() async throws -> [Filter.Kind: CGImage] {
    var thumbnails: [Filter.Kind: CGImage] = [:]
    for kind in Filter.Kind.choices {
      thumbnails[kind] = try drawn(Filter(kind: kind, strength: 1)).shrunk(toLongSide: Self.thumbnailLongSide).cgImage()
    }
    return thumbnails
  }

  private func drawn(_ filter: Filter) throws -> EngineImage {
    guard filter.kind != .original else { return photo }
    return try analysis.draw(photo, strength: filter.strength, tone: filter.tone)
  }
}

extension EngineImage {
  fileprivate func shrunk(toLongSide longSide: Int) throws -> EngineImage {
    let scale = Double(longSide) / Double(max(width, height))
    guard scale < 1 else { return self }
    func scaled(_ side: Int) -> Int { max(1, Int((Double(side) * scale).rounded())) }
    return try Engine.shrink(self, width: scaled(width), height: scaled(height))
  }
}

extension Filter.Kind {
  fileprivate static let choices: [Filter.Kind] = [.original, .clean, .gray]

  fileprivate var name: LocalizedStringKey {
    switch self {
    case .original: "Original"
    case .clean: "Clean"
    case .gray: "Grayscale"
    }
  }
}

/// The page as the preview draws it, and as it is stored until then.
struct LivePage: View {
  let page: URL
  let preview: FilterPreview

  var body: some View {
    if let image = preview.image {
      PagePicture(image: image).accessibilityHidden(true)
    } else {
      Thumbnail(page: page)
    }
  }
}

struct FilterThumbnails: View {
  let images: [Filter.Kind: CGImage]
  /// Nil when nothing is chosen.
  @Binding var filter: Filter?
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    // Side by side, large names do not fit.
    let choices = typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
    choices {
      ForEach(Filter.Kind.choices, id: \.self) { kind in
        Button { choose(kind) } label: { choice(kind) }
          .buttonStyle(.plain)
          .accessibilityAddTraits(filter?.kind == kind ? .isSelected : [])
      }
    }
    .sensoryFeedback(.selection, trigger: filter?.kind)
  }

  private func choose(_ kind: Filter.Kind) {
    guard filter?.kind != kind else { return }
    filter = Filter(kind: kind, strength: 1)
  }

  private func choice(_ kind: Filter.Kind) -> some View {
    let isLarge = typeSize.isAccessibilitySize
    let pictureAndName = isLarge ? AnyLayout(HStackLayout(spacing: 12)) : AnyLayout(VStackLayout(spacing: 6))
    return pictureAndName {
      thumbnail(kind)
      Text(kind.name)
        .font(.subheadline)
        .fontWeight(filter?.kind == kind ? .semibold : .regular)
    }
    .frame(maxWidth: .infinity, alignment: isLarge ? .leading : .center)
    .contentShape(.rect)
  }

  private func thumbnail(_ kind: Filter.Kind) -> some View {
    Color.clear
      .frame(width: 66, height: 88)
      .background(.fill.tertiary)
      .overlay {
        if let image = images[kind] { Image(decorative: image, scale: 1).resizable().scaledToFill() }
      }
      .clipShape(.rect(cornerRadius: 8))
      .padding(4)
      .overlay {
        if filter?.kind == kind { RoundedRectangle(cornerRadius: 12).strokeBorder(.tint, lineWidth: 3) }
      }
  }
}

/// Invisible when the filter has no strength, so that the parts below it do not move.
struct StrengthSlider: View {
  private static let snapDistance = 0.1

  @Binding var filter: Filter?
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    Group {
      if typeSize.isAccessibilitySize {
        VStack(spacing: 0) {
          Slider(value: strength, in: 0...2) { Text("Strength") }
            .accessibilityValue(spokenStrength)
          HStack {
            Text("Light")
            Spacer()
            Text("Strong")
          }
          .accessibilityHidden(true)
        }
      } else {
        Slider(value: strength, in: 0...2) {
          Text("Strength")
        } minimumValueLabel: {
          Text("Light")
        } maximumValueLabel: {
          Text("Strong")
        }
        .accessibilityValue(spokenStrength)
      }
    }
    .font(.subheadline)
    .sensoryFeedback(.selection, trigger: isNormal) { _, isNormal in isNormal }
    .opacity(filter == nil || filter?.kind == .original ? 0 : 1)
  }

  private var spokenStrength: Text {
    isNormal ? Text("Normal") : Text(strength.wrappedValue / 2, format: .percent.precision(.fractionLength(0)))
  }

  private var isNormal: Bool { filter?.strength == 1 }

  private var strength: Binding<Double> {
    Binding { filter?.strength ?? 1 } set: { filter?.strength = abs($0 - 1) < Self.snapDistance ? 1 : $0 }
  }
}
