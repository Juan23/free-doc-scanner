import Foundation
import Observation
import Storage
import SwiftUI

enum Route: Hashable {
  case scan(Scan.ID)
  case managePages(Scan.ID)
}

enum UnfinishedScan {
  case ready(Draft)
  /// The scan that the pages were for is gone, so they can only be discarded.
  case targetDeleted
  case unreadable
}

@MainActor @Observable
final class AppState {
  enum History { case loading, loaded, failed }

  struct Failure {
    let title: LocalizedStringResource
    let message: String
    var retry: (() -> Void)?
  }

  enum Notice { case pdfSaved, jpegsSaved, photosDenied }

  var path: [Route] = [] {
    didSet {
      if path.isEmpty { hasSavedSound = false }
      if path.first != oldValue.first { picked = nil }
    }
  }
  /// The open scan comes from a capture with Sound on.
  var hasSavedSound = false
  /// The picked pages of the open scan. Nil outside Select mode.
  var picked: Set<URL>? {
    didSet { if picked != oldValue { notice = nil } }
  }
  var failure: Failure?
  var notice: Notice?
  /// The system file exporter is open while this is set.
  var pdf: PDFFile?
  /// The filter sheet is open while this is set.
  var filtering: PageFiltering?
  /// The open camera screen.
  var capture: Capture?
  /// The open page editor.
  var editing: PageEditing?
  var onCoverClosed: (() -> Void)?
  private(set) var unfinishedScan: UnfinishedScan?
  private(set) var isBusy = false
  private(set) var progress: PageProgress?

  private(set) var scans: [Scan] = []
  private(set) var history = History.loading
  private(set) var hasPendingRotation = false

  private var versions: [URL: Int] = [:]
  let store: ScanStore
  let exporter: Exporter
  let newCamera: @MainActor () -> any Camera
  private let playSavedSound: @MainActor () -> Void

  init(
    store: ScanStore, exporter: Exporter = Exporter(processor: EnginePageProcessor()),
    newCamera: @escaping @MainActor () -> any Camera = makeCamera,
    playSavedSound: @escaping @MainActor () -> Void = playSaveClick
  ) {
    self.store = store
    self.exporter = exporter
    self.newCamera = newCamera
    self.playSavedSound = playSavedSound
  }

  func load() async {
    history = .loading
    hasPendingRotation = false
    scans = []
    await readUnfinishedScan()
    do {
      let reader = await store.history()
      while let batch = try await reader.nextBatch() {
        // A capture can add a scan while older ones load.
        scans += batch.scans.filter { scan(id: $0.id) == nil }
        hasPendingRotation = hasPendingRotation || batch.hasPendingRotation
      }
      history = .loaded
    } catch {
      history = .failed
    }
  }

  func scan(id: Scan.ID) -> Scan? { scans.first { $0.id == id } }

  func movePages(from source: IndexSet, to destination: Int, in scan: Scan) async {
    guard let index = source.first, !isBusy else { return }
    let page = scan.pages[index]
    var moved = scan
    moved.pages.move(fromOffsets: source, toOffset: destination)
    guard let position = moved.pages.firstIndex(of: page) else { return }
    await perform("Could not move page") {
      // The list drops the row at once, so the new order cannot wait for the disk.
      update(scan.id, to: moved)
      do {
        update(scan.id, to: try await edit(page, in: scan, .move(to: position)))
      } catch {
        update(scan.id, to: await store.scan(id: scan.id))
        throw error
      }
    }
  }

  func delete(_ scan: Scan) async {
    await perform("Could not delete scan") { try await remove(scan) }
  }

  /// The last page takes its scan with it.
  func delete(_ page: URL, in scan: Scan) async {
    await perform("Could not delete page") {
      // The store also knows the hidden pages, which must not go with the last page in view.
      let left = try await edit(page, in: scan, .delete)
      if left.pages.isEmpty { try await remove(scan) } else { update(scan.id, to: left) }
    }
  }

  func rename(_ scan: Scan, to name: String) async {
    // Saving the unchanged date would turn it into a fixed name.
    guard name != scan.name else { return }
    await perform("Could not rename") {
      var renamed = scan
      renamed.name = try await store.rename(scan, to: name)
      update(scan.id, to: renamed)
    }
  }

  func readUnfinishedScan() async {
    do {
      guard let draft = try await store.savedDraft()?.draft else { return unfinishedScan = nil }
      let canResume = if draft.added { await store.scanExists(id: draft.scanID) } else { true }
      unfinishedScan = canResume ? .ready(draft) : .targetDeleted
    } catch {
      unfinishedScan = .unreadable
    }
  }

  func discardUnfinishedScan() async {
    await perform("Could not discard scan") {
      try await store.discardDraft()
      // A save that failed partway can have added pages already.
      if case .ready(let draft) = unfinishedScan, let scan = await store.scan(id: draft.scanID) {
        update(scan.id, to: scan)
      }
    }
    await readUnfinishedScan()
  }

  /// Grows when the page's file changes, so that its pictures load again.
  func version(of page: URL) -> Int { versions[page] ?? 0 }

  func pageChanged(_ page: URL) { versions[page, default: 0] += 1 }

  private func edit(_ page: URL, in scan: Scan, _ edit: PageEdit) async throws -> Scan {
    try await checkNoCaptureAdds(to: scan)
    return try await store.edit(page: page, in: scan.id, edit)
  }

  /// A resumed capture writes to page numbers that it reserved, so the scan must keep them.
  private func checkNoCaptureAdds(to scan: Scan) async throws {
    if try await store.savedDraft()?.draft.scanID == scan.id { throw UnfinishedCaptureError() }
  }

  private func remove(_ scan: Scan) async throws {
    do {
      try await store.delete(scan)
      path = []
      update(scan.id, to: nil)
      await readUnfinishedScan()
    } catch {
      // A delete that stops partway can leave pages.
      let remaining = await store.scan(id: scan.id)
      if remaining == nil { path = [] }
      update(scan.id, to: remaining)
      throw error
    }
  }

  /// Does nothing while other work runs, so a double tap acts once.
  func perform(
    _ failureTitle: LocalizedStringResource, _ work: () async throws -> Void, retry: (() -> Void)? = nil
  ) async {
    guard !isBusy else { return }
    isBusy = true
    notice = nil
    defer {
      isBusy = false
      progress = nil
    }
    do {
      try await work()
    } catch {
      failure = Failure(title: failureTitle, message: error.localizedDescription, retry: retry)
    }
  }

  func confirmSave(_ notice: Notice) {
    self.notice = notice
    if hasSavedSound { playSavedSound() }
  }

  /// Shows the progress of the work that `perform` runs.
  func reportPages() -> @Sendable (_ page: Int, _ total: Int) -> Void {
    let progress = PageProgress()
    self.progress = progress
    return { page, total in
      Task { @MainActor in (progress.page, progress.total) = (page, total) }
    }
  }

  func update(_ id: Scan.ID, to scan: Scan?) {
    scans.removeAll { $0.id == id }
    guard let scan else { return }
    let created = Int(id) ?? 0
    scans.insert(scan, at: scans.firstIndex { Int($0.id) ?? 0 < created } ?? scans.endIndex)
  }
}

private struct UnfinishedCaptureError: LocalizedError {
  var errorDescription: String? { String(localized: "Resume or discard the unfinished scan first.") }
}

extension Scan {
  func pages(in picked: Set<URL>) -> [URL] { pages.filter(picked.contains) }
}
