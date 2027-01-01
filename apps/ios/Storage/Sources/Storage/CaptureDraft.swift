import Foundation

extension ScanStore {
  private var draftFolder: URL { documents.folder("capture-draft") }

  /// Throws when the newest draft cannot be read, because an older one can omit accepted pages.
  public func savedDraft() throws -> CaptureDraft? {
    guard files.folderExists(draftFolder) else { return nil }
    do {
      let manifests = try files.list(draftFolder).compactMap { entry -> (revision: Int, url: URL)? in
        guard let match = entry.name.wholeMatch(of: /([0-9]+)\.json/), let revision = Int(match.1) else { return nil }
        return (revision, entry.url)
      }
      for manifest in manifests.sorted(by: { $0.revision > $1.revision }) {
        var draft = try files.readJSON(Draft.self, from: manifest.url)
        guard !draft.pages.isEmpty else { continue }
        // iOS can move the app's container in an update, so saved absolute paths go stale.
        for index in draft.pages.indices {
          draft.pages[index].shot = draftFolder.file(draft.pages[index].shot.lastPathComponent)
          draft.pages[index].output = draftFolder.file(draft.pages[index].output.lastPathComponent)
        }
        prune(to: draft)
        return CaptureDraft(draft, store: self)
      }
      return nil
    } catch {
      throw StorageError("Could not read saved draft", underlying: error)
    }
  }

  public func discardDraft() throws {
    if files.folderExists(draftFolder) { try files.remove(draftFolder) }
  }

  /// Starts a capture for a new scan, or for more pages of `scan`.
  public func newDraft(addingTo scan: Scan? = nil) throws -> CaptureDraft {
    guard try savedDraft() == nil else { throw StorageError("Resume or discard the saved draft first.") }
    // An interrupted first acceptance can leave files without a manifest.
    try discardDraft()
    let draft = Draft(
      revision: 0,
      scanID: try scan?.id ?? nextScanID(),
      first: try scan.map { try nextPageNumber(in: $0.id) } ?? 1,
      firstPosition: (scan?.pages.count ?? 0) + 1,
      added: scan != nil,
      pages: [],
      filter: defaultFilter(),
      finalizing: nil
    )
    return CaptureDraft(draft, store: self)
  }

  /// Copies the photo into the draft folder and names the files of its page.
  fileprivate func stageShot(_ photo: URL, corners: [Point], for draft: Draft) throws -> DraftPage {
    try files.createFolder(draftFolder)
    let name = "\(draft.revision + 1)-\(Int(Date().timeIntervalSince1970 * 1000))"
    let shot = draftFolder.file(name + DraftPage.shotSuffix)
    try files.copyItem(photo, to: shot)
    return DraftPage(shot: shot, corners: corners, output: draftFolder.file("\(name)-p1.jpg"))
  }

  /// Publishes the draft as the next revision, then removes the files it no longer needs.
  fileprivate func publish(_ draft: Draft) throws -> Draft {
    try files.createFolder(draftFolder)
    var next = draft
    next.revision += 1
    let part = draftFolder.file("\(next.revision).part")
    try files.writeJSON(next, to: part)
    try files.move(part, draftFolder.file("\(next.revision).json"))
    prune(to: next)
    return next
  }

  fileprivate func prune(to draft: Draft) {
    let manifest = "\(draft.revision).json"
    let captureNames = draft.pages.map(\.captureName)
    for entry in (try? files.list(draftFolder)) ?? []
    where entry.name != manifest && !captureNames.contains(where: entry.name.hasPrefix) {
      try? files.remove(entry.url)
    }
  }
}

extension DraftPage {
  fileprivate static let shotSuffix = "-shot.jpg"

  /// The start of the names of the photo, the crop, its original and its filter record.
  fileprivate var captureName: String { String(shot.lastPathComponent.dropLast(Self.shotSuffix.count)) }
}

/// The open capture. Every accepted photo is saved before it is processed.
@StorageActor
public final class CaptureDraft {
  public private(set) var draft: Draft
  let store: ScanStore

  init(_ draft: Draft, store: ScanStore) {
    self.draft = draft
    self.store = store
  }

  /// Saves the photo and its corners. `index` replaces that page after a retake.
  @discardableResult
  public func accept(photo: URL, corners: [Point], replacing index: Int? = nil) throws -> DraftPage {
    guard !draft.isFinalizing else { throw StorageError("Finish saving this draft before changing pages.") }
    do {
      let page = try store.stageShot(photo, corners: corners, for: draft)
      var next = draft
      if let index { next.pages[index] = page } else { next.pages.append(page) }
      draft = try store.publish(next)
      return page
    } catch {
      store.prune(to: draft)
      throw error
    }
  }

  /// Moves the pages into the scan. Fixed page numbers and kept sources let a failed save run again.
  public func finish(progress: @Sendable (_ page: Int, _ total: Int) -> Void = { _, _ in }) async throws -> Scan {
    let files = store.files
    let folder = store.folder(ofScan: draft.scanID)
    if draft.added, !files.folderExists(folder) { throw StorageError("The scan you were adding to was deleted.") }
    if !draft.isFinalizing {
      var next = draft
      next.finalizing = true
      draft = try store.publish(next)
    }
    try files.createFolder(folder)

    var unsaved: [Int] = []
    var unfiltered: [Int] = []
    for (index, page) in draft.pages.enumerated() {
      progress(index + 1, draft.pages.count)
      let destination = folder.file("p\(draft.first + index).jpg")
      do {
        if !files.fileExists(destination) { try files.publishDraftPage(page.output, to: destination) }
      } catch {
        unsaved.append(draft.position(ofPageAt: index))
        continue
      }
      if await store.apply(draft.filter, to: [destination]) > 0 { unfiltered.append(draft.position(ofPageAt: index)) }
    }

    let failures = [failureMessage(.save, pages: unsaved), failureMessage(.filter, pages: unfiltered)].compactMap { $0 }
    guard failures.isEmpty else {
      throw StorageError("\(failures.joined(separator: " ")) Tap Finish scan to retry.")
    }
    let scan = try store.read(scan: draft.scanID).scan
    guard !scan.pages.isEmpty else { throw StorageError("Could not read saved scan. Tap Finish scan to retry.") }
    try store.discardDraft()
    return scan
  }
}

extension FileOperations {
  fileprivate func publishDraftPage(_ output: URL, to destination: URL) throws {
    if let original = destination.original {
      // A discarded save can leave its original under this page number.
      if fileExists(original) { try remove(original) }
      // The original goes first: a retry would otherwise keep the filtered page as the untouched one.
      if let source = output.original, fileExists(source) { try copyNew(source, to: original) }
    }
    try copyNew(output, to: destination)
    if let source = output.filterRecord, let record = destination.filterRecord, fileExists(source) {
      try copy(source, over: record)
    }
  }
}
