import Foundation
import Observation
import Storage
import SwiftUI
import UIKit

/// The open page editor. A chosen filter is drawn at once, and saved when the user leaves the page.
@MainActor @Observable
final class PageEditing: Identifiable {
  struct Failure {
    let title: LocalizedStringResource
    let message: String
    let retry: () -> Void
  }

  // Keeps small print readable when zoomed in, and is still fast enough to follow the slider.
  private static let previewLongSide = 2048

  let scan: Scan
  /// A scan that was just made goes on to an export from here.
  let isNewScan: Bool
  private(set) var page: URL
  var showsOriginal = false
  var showsStrength = false
  /// Nil until the page's photo is ready to draw with a filter.
  private(set) var preview: FilterPreview?
  /// The last page's pictures stay until the next page's are ready.
  private(set) var thumbnails: [Filter.Kind: CGImage] = [:]
  private var analysis: Task<Void, Never>?
  private(set) var isBusy = false
  private(set) var pageProgress: (page: Int, total: Int)?
  private(set) var defaultFilter: Filter?
  /// Counts the work whose result can be off the screen.
  private(set) var successes = 0
  var failure: Failure?

  private var saved: [URL: Filter] = [:]
  private var unsaved: [URL: Filter] = [:]
  /// A save was asked for during other work, and runs after it.
  private var savesAgain = false
  private var originals: [URL: URL] = [:]
  private var rotation = RotationSession()
  private let app: AppState

  init(at page: URL, in scan: Scan, isNewScan: Bool, app: AppState) {
    self.page = page
    self.scan = scan
    self.isNewScan = isNewScan
    self.app = app
    startPreview()
    Task {
      defaultFilter = await app.store.defaultFilter()
      for page in scan.pages { await read(page) }
    }
  }

  /// The filter of the open page. Nil when it is not read yet or not known.
  var filter: Filter? {
    get { unsaved[page] ?? saved[page] }
    set {
      guard let newValue, newValue != filter else { return }
      // A save that runs now can still replace the saved filter.
      unsaved[page] = newValue == saved[page] && !isBusy ? nil : newValue
      showsOriginal = false
      preview?.show(newValue)
    }
  }

  var isAnalysing: Bool { analysis != nil }

  var hasUnsavedFilter: Bool { unsaved[page] != nil }

  var hasStrength: Bool { filter.map { $0.kind != .original } ?? false }

  var canApplyToAll: Bool { filter != nil && scan.pages.contains { (unsaved[$0] ?? saved[$0]) != filter } }

  /// The untouched photo of the open page. Nil when nothing was changed. Until its first filter is saved, the page is untouched.
  var original: URL? { originals[page] ?? (hasUnsavedFilter ? page : nil) }

  func turn(to page: URL) {
    guard page != self.page else { return }
    self.page = page
    showsOriginal = false
    showsStrength = false
    rotation = RotationSession()
    startPreview()
    if !unsaved.isEmpty { Task { await saveFilters() } }
  }

  func saveFilters() async {
    guard !isBusy else { return savesAgain = true }
    await perform("Could not change filter") {}
  }

  func rotate() async {
    await perform("Could not rotate page") { [self, page, rotation] in
      // A turn that fails partway can have replaced a file.
      defer {
        for file in [page, originals[page]].compactMap({ $0 }) { app.pageChanged(file) }
        if page == self.page { startPreview() }
      }
      await analysis?.value
      try await app.store.rotate(page, in: rotation)
    }
  }

  func applyToAll() async {
    guard let filter else { return }
    await perform("Could not change filter") { [self] in
      pageProgress = (1, scan.pages.count)
      defer { pageProgress = nil }
      let failed = await apply(filter, to: scan.pages) { page, total in
        Task { @MainActor in
          if self.pageProgress != nil { self.pageProgress = (page, total) }
        }
      }
      guard failed.isEmpty else { throw UnfilteredPagesError(pages: failed, scan: scan) }
      successes += 1
    }
  }

  func useForNewScans() async {
    guard let filter else { return }
    await perform("Could not save filter") { [self] in
      try await app.store.setDefaultFilter(filter)
      defaultFilter = filter
      successes += 1
    }
  }

  /// `export` runs when the editor is off the screen, so that its dialogs can open.
  func close(then export: ((AppState, Scan) -> Void)? = nil) async {
    await perform("Could not change filter") { [app, scan] in
      app.onCoverClosed = export.map { export in { export(app, scan) } }
      app.editing = nil
    }
  }

  /// Saves the chosen filters first. Does nothing while other work runs, so a double tap acts once.
  private func perform(_ failureTitle: LocalizedStringResource, _ work: @escaping () async throws -> Void) async {
    guard !isBusy else { return }
    isBusy = true
    let time = BackgroundTime()
    defer { time.end() }
    await saveAndRun(failureTitle, work)
    isBusy = false
    if savesAgain {
      savesAgain = false
      await saveFilters()
    } else if preview == nil, app.editing === self {
      startPreview()
    }
  }

  private func saveAndRun(_ failureTitle: LocalizedStringResource, _ work: @escaping () async throws -> Void) async {
    // A filter chosen during a save is saved too.
    while let (page, filter) = unsaved.first {
      if await save(filter, to: page) { continue }
      let error = UnfilteredPagesError(pages: [page], scan: scan)
      failure = Failure(title: "Could not change filter", message: error.localizedDescription) {
        self.restore(filter, to: page)
        Task { await self.perform(failureTitle, work) }
      }
      return
    }
    do {
      try await work()
    } catch {
      failure = Failure(title: failureTitle, message: error.localizedDescription) {
        Task { await self.perform(failureTitle, work) }
      }
    }
  }

  /// A filter that cannot be saved is given up, so that it never keeps the editor open.
  private func save(_ filter: Filter, to page: URL) async -> Bool {
    let isSaved = await apply(filter, to: [page]).isEmpty
    // A newer choice can arrive during the save.
    if unsaved[page] == filter {
      unsaved[page] = nil
      if !isSaved, page == self.page { startPreview() }
    }
    return isSaved
  }

  private func restore(_ filter: Filter, to page: URL) {
    guard unsaved[page] == nil else { return }
    unsaved[page] = filter
    if page == self.page { preview?.show(filter) }
  }

  /// Returns the pages that failed.
  private func apply(
    _ filter: Filter, to pages: [URL], onPage: @escaping @Sendable (_ page: Int, _ total: Int) -> Void = { _, _ in }
  ) async -> [URL] {
    await analysis?.value
    let failed = await app.apply(filter, to: pages, onPage: onPage)
    for page in pages { await read(page) }
    return failed
  }

  private func read(_ page: URL) async {
    let filter = await app.store.filter(of: page)
    let held = await app.store.heldPhoto(for: page)
    originals[page] = held == page ? nil : held
    // Without a stored photo, no filter ever changed the page.
    saved[page] = filter ?? (held == page ? .original : nil)
  }

  /// An analysis holds a full-size photo, so it waits for the last one and for a save. Both start it when they end.
  private func startPreview() {
    preview = nil
    guard !isAnalysing, !isBusy else { return }
    let preview = FilterPreview(page: page, store: app.store, longSide: Self.previewLongSide)
    self.preview = preview
    if let filter = unsaved[page] { preview.show(filter) }
    analysis = Task {
      await preview.analysis?.value
      analysis = nil
      if preview === self.preview { thumbnails = preview.thumbnails } else { startPreview() }
    }
  }
}

/// Asks iOS for time to end a save after the user leaves the app.
@MainActor
private final class BackgroundTime {
  private var id = UIBackgroundTaskIdentifier.invalid

  init() {
    // iOS stops an app that keeps the time too long.
    id = UIApplication.shared.beginBackgroundTask { [weak self] in self?.end() }
  }

  func end() {
    UIApplication.shared.endBackgroundTask(id)
    id = .invalid
  }
}
