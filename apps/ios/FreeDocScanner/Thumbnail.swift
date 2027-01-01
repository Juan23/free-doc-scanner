import ImageIO
import SwiftUI

/// A page picture, decoded at the size it is shown.
struct Thumbnail: View {
  let page: URL
  @Environment(AppState.self) private var app
  @Environment(\.displayScale) private var displayScale

  var body: some View {
    GeometryReader { space in
      let pixels = Int((max(space.size.width, space.size.height) * displayScale).rounded(.up))
      DecodedThumbnail(source: ThumbnailSource(page: page, version: app.version(of: page), pixels: pixels))
        .frame(width: space.size.width, height: space.size.height)
    }
    .accessibilityHidden(true)
  }
}

private struct ThumbnailSource: Hashable {
  let page: URL
  let version: Int
  let pixels: Int

  @concurrent func decode() async -> CGImage? {
    // Fast scrolling cancels many decodes before they start.
    guard pixels > 0, !Task.isCancelled else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: pixels,
    ]
    guard let file = CGImageSourceCreateWithURL(page as CFURL, nil) else { return nil }
    return CGImageSourceCreateThumbnailAtIndex(file, 0, options as CFDictionary)
  }
}

private struct DecodedThumbnail: View {
  private static let cache = {
    let cache = NSCache<NSString, CGImage>()
    cache.totalCostLimit = 64 << 20
    return cache
  }()

  let source: ThumbnailSource
  @State private var image: CGImage?
  @State private var isUnreadable = false

  init(source: ThumbnailSource) {
    self.source = source
    _image = State(initialValue: Self.cache.object(forKey: Self.key(source)))
  }

  var body: some View {
    ZStack {
      if let image {
        PagePicture(image: image)
      } else if isUnreadable {
        Image(systemName: "exclamationmark.triangle").foregroundStyle(.secondary)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .task(id: source) { await load() }
  }

  private func load() async {
    let key = Self.key(source)
    if let cached = Self.cache.object(forKey: key) { return image = cached }
    let decoded = await source.decode()
    guard !Task.isCancelled else { return }
    image = decoded
    isUnreadable = decoded == nil
    if let decoded { Self.cache.setObject(decoded, forKey: key, cost: decoded.bytesPerRow * decoded.height) }
  }

  private static func key(_ source: ThumbnailSource) -> NSString {
    "\(source.pixels) \(source.version) \(source.page.path)" as NSString
  }
}

struct PagePicture: View {
  let image: CGImage

  var body: some View {
    Image(decorative: image, scale: 1)
      .resizable()
      .scaledToFit()
      .clipShape(.rect(cornerRadius: 4))
      .shadow(radius: 2, y: 1)
  }
}

/// A page picture on the tile that both grids use.
struct PageTile: View {
  let page: URL

  var body: some View {
    Thumbnail(page: page)
      .padding(12)
      .aspectRatio(0.8, contentMode: .fit)
      .background(.fill.tertiary, in: .rect(cornerRadius: 12))
  }
}

/// The columns that both grids use.
struct PageGrid<Content: View>: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  @ViewBuilder let content: Content

  var body: some View {
    LazyVGrid(
      columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 260 : 150), spacing: 16, alignment: .top)],
      spacing: 20
    ) { content }
  }
}
