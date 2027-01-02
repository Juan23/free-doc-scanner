import ImageIO
import Storage
import SwiftUI

struct PageEditorScreen: View {
  // Like the system bars, which stop growing so that the page keeps its space.
  private static let typeSizes = ...DynamicTypeSize.xxxLarge

  @Bindable var editing: PageEditing
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var isZoomed = false

  var body: some View {
    NavigationStack {
      VStack(spacing: 12) {
        pages
        if showsSlider { slider }
        controls
      }
      .animation(reduceMotion ? nil : .snappy, value: showsSlider)
      .background(.black)
      .navigationTitle("\(number(of: editing.page)) of \(editing.scan.pages.count)")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close", systemImage: "xmark") { Task { await editing.close() } }.disabled(editing.isBusy)
        }
        toolbar
      }
    }
    .overlay { if editing.isBusy { progress } }
    .preferredColorScheme(.dark)
    .alert(
      editing.failure.map { Text($0.title) } ?? Text(verbatim: ""),
      isPresented: Binding { editing.failure != nil } set: { if !$0 { editing.failure = nil } },
      presenting: editing.failure
    ) { failure in
      Button("Retry", action: failure.retry)
      Button("Cancel", role: .cancel) {}
    } message: {
      Text($0.message)
    }
    .sensoryFeedback(.error, trigger: editing.failure != nil) { $1 }
    .sensoryFeedback(.success, trigger: editing.successes)
    .onChange(of: scenePhase) {
      // From the app switcher, iOS can stop the app without a move to the background.
      if scenePhase != .active { Task { await editing.saveFilters() } }
    }
  }

  private var pages: some View {
    ScrollView(.horizontal) {
      LazyHStack(spacing: 0) {
        ForEach(editing.scan.pages, id: \.self) { page in
          EditorPage(page: page, editing: editing, isZoomed: $isZoomed)
            .containerRelativeFrame([.horizontal, .vertical])
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Page \(number(of: page)) of \(editing.scan.pages.count)")
            .accessibilityAddTraits(.isImage)
        }
      }
      .scrollTargetLayout()
    }
    .scrollTargetBehavior(.paging)
    .scrollPosition(id: Binding { editing.page } set: { if let page = $0 { editing.turn(to: page) } })
    .scrollIndicators(.hidden)
    .scrollDisabled(isZoomed)
  }

  private var showsSlider: Bool { editing.showsStrength && editing.hasStrength }

  private var slider: some View {
    StrengthSlider(filter: $editing.filter)
      .frame(maxWidth: 480)
      .padding(.horizontal)
      .dynamicTypeSize(Self.typeSizes)
  }

  private var controls: some View {
    VStack(spacing: 12) {
      Picker("Version", selection: $editing.showsOriginal) {
        Text("Before").tag(true)
        Text("After").tag(false)
      }
      .pickerStyle(.segmented)
      .disabled(editing.original == nil)
      FilterThumbnails(images: editing.thumbnails, filter: $editing.filter)
        .disabled(editing.pageProgress != nil)
    }
    .frame(maxWidth: 480)
    .padding(.horizontal)
    .padding(.bottom, 8)
    .dynamicTypeSize(Self.typeSizes)
  }

  @ToolbarContentBuilder private var toolbar: some ToolbarContent {
    if editing.isNewScan {
      // With the two save buttons, the bottom bar has no room for these.
      ToolbarItemGroup(placement: .topBarTrailing) { pageTools }
      ToolbarItemGroup(placement: .bottomBar) {
        Button("Save JPEG") { close { app, scan in Task { await app.saveJPEGs(of: scan.pages, in: scan) } } }.disabled(editing.isBusy)
        Spacer()
        Button("Save PDF") { close { app, scan in Task { await app.savePDF(of: scan.pages, in: scan) } } }
          .buttonStyle(.borderedProminent)
          .disabled(editing.isBusy)
      }
    } else {
      ToolbarItem(placement: .confirmationAction) {
        Button("Done") { Task { await editing.close() } }
          .buttonStyle(.borderedProminent)
          .disabled(editing.isBusy)
      }
      ToolbarItemGroup(placement: .bottomBar) {
        pageTools
        if editing.scan.pages.count > 1 {
          Spacer()
          Button("Apply to All") { Task { await editing.applyToAll() } }.disabled(editing.isBusy || !editing.canApplyToAll)
        }
      }
    }
  }

  @ViewBuilder private var pageTools: some View {
    Button("Rotate", systemImage: "rotate.right") { Task { await editing.rotate() } }.disabled(editing.isBusy)
    Toggle("Strength", systemImage: "slider.horizontal.3", isOn: $editing.showsStrength)
      .disabled(!editing.hasStrength)
    Menu("More", systemImage: "ellipsis") {
      NewScansButton(isUsed: editing.filter == editing.defaultFilter) { Task { await editing.useForNewScans() } }
        .disabled(editing.isBusy)
    }
    .disabled(editing.filter == nil)
  }

  private func close(then export: @escaping (AppState, Scan) -> Void) { Task { await editing.close(then: export) } }

  private var progress: some View {
    ProgressView {
      if let progress = editing.pageProgress { Text("Page \(progress.page) of \(progress.total)").monospacedDigit() }
    }
    .padding()
    .background(.regularMaterial, in: .rect(cornerRadius: 16))
    .modifier(ShownAfterOneSecond())
  }

  private func number(of page: URL) -> Int { (editing.scan.pages.firstIndex(of: page) ?? 0) + 1 }
}

private struct EditorPage: View {
  let page: URL
  let editing: PageEditing
  @Binding var isZoomed: Bool
  @Environment(AppState.self) private var app
  @State private var isHeld = false
  @State private var size = CGSize(width: 3, height: 4)
  /// Every pixel of the shown picture, only while the page is zoomed in.
  @State private var detail: CGImage?

  var body: some View {
    ZoomView(pageSize: size, isZoomed: $isZoomed, isHeld: $isHeld) {
      ZStack {
        Thumbnail(page: page)
        if isOpen, let image = editing.preview?.image { PagePicture(image: image) }
        if let original { Thumbnail(page: original) }
        if let detail { PagePicture(image: detail) }
      }
      .environment(app)
    }
    .task(id: app.version(of: page)) { size = await pageSize(of: page) ?? size }
    .task(id: detailFile) {
      detail = nil
      guard let detailFile else { return }
      let decoded = await FullSizeDecoder.shared.decode(detailFile)
      if !Task.isCancelled { detail = decoded }
    }
  }

  private var isOpen: Bool { page == editing.page }

  private var original: URL? { isOpen && (editing.showsOriginal || isHeld) ? editing.original : nil }

  /// Nil while other work holds a full-size page in memory, and for a filter that is not in the file yet.
  private var detailFile: URL? {
    guard isOpen, isZoomed, !editing.isBusy, !editing.isAnalysing else { return nil }
    return original ?? (editing.hasUnsavedFilter ? nil : page)
  }
}

@concurrent private func pageSize(of page: URL) async -> CGSize? {
  guard let file = CGImageSourceCreateWithURL(page as CFURL, nil),
    let properties = CGImageSourceCopyPropertiesAtIndex(file, 0, nil) as? [CFString: Any],
    let width = properties[kCGImagePropertyPixelWidth] as? Double, let height = properties[kCGImagePropertyPixelHeight] as? Double
  else { return nil }
  // Orientations 5 to 8 lie on their side.
  let isSideways = properties[kCGImagePropertyOrientation] as? Int ?? 1 > 4
  return isSideways ? CGSize(width: height, height: width) : CGSize(width: width, height: height)
}

/// An actor, so that two full-size pages are never decoded at once.
private actor FullSizeDecoder {
  static let shared = FullSizeDecoder()

  func decode(_ page: URL) -> CGImage? {
    guard !Task.isCancelled, let file = CGImageSourceCreateWithURL(page as CFURL, nil) else { return nil }
    let options = [
      kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
    ]
    return CGImageSourceCreateThumbnailAtIndex(file, 0, options as CFDictionary)
  }
}
