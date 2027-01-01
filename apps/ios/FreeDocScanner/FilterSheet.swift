import Foundation
import Observation
import Storage
import SwiftUI

/// The choice in the filter sheet. Nothing changes on disk until Done.
@MainActor @Observable
final class PageFiltering: Identifiable {
  // Sharp on every phone, and small enough to draw while a finger moves.
  private static let previewLongSide = 1600

  let pages: [URL]
  let scan: Scan
  let preview: FilterPreview
  /// Nil until the user chooses when the pages have different filters.
  var filter: Filter? {
    didSet { if let filter, filter != oldValue { preview.show(filter) } }
  }
  fileprivate(set) var defaultFilter: Filter?

  init(pages: [URL], scan: Scan, store: ScanStore) {
    self.pages = pages
    self.scan = scan
    preview = FilterPreview(page: pages[0], store: store, longSide: Self.previewLongSide)
  }
}

extension AppState {
  func readFilters(for filtering: PageFiltering) async {
    filtering.defaultFilter = await store.defaultFilter()
    let shared = await store.sharedFilter(of: filtering.pages)
    // A quick tap can choose before this.
    if filtering.filter == nil { filtering.filter = shared }
  }

  func useForNewScans(_ filter: Filter, in filtering: PageFiltering) async {
    await perform("Could not save filter") {
      try await store.setDefaultFilter(filter)
      filtering.defaultFilter = filter
    }
  }

  /// Closes the sheet when every page has the filter. Pages that have it already are left alone, so a retry is short.
  func applyFilter(of filtering: PageFiltering) async {
    guard let filter = filtering.filter else { return }
    await perform("Could not change filter") {
      await filtering.preview.analysis?.value
      let failed = await apply(filter, to: filtering.pages, onPage: reportPages())
      guard failed.isEmpty else { throw UnfilteredPagesError(pages: failed, scan: filtering.scan) }
      self.filtering = nil
    } retry: {
      Task { await self.applyFilter(of: filtering) }
    }
  }
}

extension AppState {
  /// Returns the pages that failed.
  func apply(
    _ filter: Filter, to pages: [URL], onPage: @escaping @Sendable (_ page: Int, _ total: Int) -> Void
  ) async -> [URL] {
    let (results, sender) = AsyncStream.makeStream(of: FilterResult.self)
    _ = await store.apply(filter, to: pages, onPage: onPage) { sender.yield($0) }
    sender.finish()
    var failed: [URL] = []
    for await result in results {
      if result.written { pageChanged(result.page) }
      if result.status == .failed { failed.append(result.page) }
    }
    return failed
  }
}

struct UnfilteredPagesError: LocalizedError {
  let pages: [URL]
  let scan: Scan

  var errorDescription: String? {
    let positions = pages.compactMap { scan.pages.firstIndex(of: $0) }
    return positions.map { String(localized: "Page \($0 + 1)") }.formatted(.list(type: .and))
  }
}

struct FilterSheet: View {
  @Bindable var filtering: PageFiltering
  @Environment(AppState.self) private var app

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(spacing: 20) {
          FilterThumbnails(images: filtering.preview.thumbnails, filter: $filtering.filter)
          StrengthSlider(filter: $filtering.filter)
          if let progress = app.progress {
            PageProgressView(progress: progress)
          } else if let filter = filtering.filter {
            useForNewScans(filter)
          }
        }
        .padding()
        .disabled(app.isBusy)
      }
      .navigationTitle("Filter \(filtering.pages.count) Pages")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { app.filtering = nil }.disabled(app.isBusy)
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { Task { await app.applyFilter(of: filtering) } }
            .disabled(filtering.filter == nil || app.isBusy)
        }
      }
    }
    .modifier(AppDialogs(isFront: true))
    .presentationDetents([.medium])
    .presentationDragIndicator(.visible)
    // Without this, iOS dims the live page.
    .presentationBackgroundInteraction(.enabled)
    .interactiveDismissDisabled(app.isBusy)
    .task { await app.readFilters(for: filtering) }
  }

  private func useForNewScans(_ filter: Filter) -> some View {
    NewScansButton(isUsed: filter == filtering.defaultFilter) { Task { await app.useForNewScans(filter, in: filtering) } }
      .frame(minHeight: 44)
  }
}

struct NewScansButton: View {
  let isUsed: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      if isUsed { Label("Used for New Scans", systemImage: "checkmark") } else { Text("Use for New Scans") }
    }
    .disabled(isUsed)
  }
}

/// Covers the pages behind the sheet with the first picked one.
struct FilteredPage: View {
  // A medium sheet and the gap under it take a little more than half.
  private static let shareAboveSheet = 0.44

  let filtering: PageFiltering

  var body: some View {
    GeometryReader { space in
      let insets = space.safeAreaInsets
      let screenHeight = space.size.height + insets.top + insets.bottom
      LivePage(page: filtering.pages[0], preview: filtering.preview)
        .padding(.horizontal)
        .frame(width: space.size.width, height: max(0, screenHeight * Self.shareAboveSheet - insets.top))
    }
    .background(.fill.tertiary)
    .background(.background)
  }
}
