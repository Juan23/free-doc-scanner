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
      guard let newest = manifests.max(by: { $0.revision < $1.revision }) else { return nil }
      var draft = try files.readJSON(Draft.self, from: newest.url)
      // iOS can move the app's container in an update, so saved absolute paths go stale.
      for index in draft.pages.indices {
        draft.pages[index].shot = draftFolder.file(draft.pages[index].shot.lastPathComponent)
        draft.pages[index].output = draftFolder.file(draft.pages[index].output.lastPathComponent)
      }
      if let shot = draft.review?.shot {
        let kept = draftFolder.file(shot.lastPathComponent)
        draft.review?.shot = kept
        // The manifest can still name a rejected photo, which is deleted.
        if !files.fileExists(kept) { draft.review = nil }
      }
      guard !draft.pages.isEmpty || draft.review != nil else { return nil }
      prune(to: draft)
      return CaptureDraft(draft, store: self)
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

  /// Names the file of a new photo, in a draft folder that exists.
  fileprivate func newShot(for draft: Draft) throws -> URL {
    try files.createFolder(draftFolder)
    return draftFolder.file("\(draft.revision + 1)-\(Int(Date().timeIntervalSince1970 * 1000))\(shotSuffix)")
  }

  /// Names the files of the photo's page. Copies the photo, unless the draft has it in review.
  fileprivate func stageShot(_ photo: URL, corners: [Point], for draft: Draft) throws -> DraftPage {
    var shot = photo
    if photo != draft.review?.shot {
      shot = try newShot(for: draft)
      try files.copyItem(photo, to: shot)
    }
    return DraftPage(shot: shot, corners: corners, output: draftFolder.file("\(captureName(of: shot))-p1.jpg"))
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
    let captureNames = (draft.pages.map(\.shot) + [draft.review?.shot].compactMap { $0 }).map(captureName)
    for entry in (try? files.list(draftFolder)) ?? []
    where entry.name != manifest && !captureNames.contains(where: entry.name.hasPrefix) {
      try? files.remove(entry.url)
    }
  }
}

private let shotSuffix = "-shot.jpg"

/// The start of the names of the photo, the crop, its original and its filter record.
private func captureName(of shot: URL) -> String { String(shot.lastPathComponent.dropLast(shotSuffix.count)) }

/// The open capture. Every accepted photo is saved before it is processed.
@StorageActor
public final class CaptureDraft {
  public private(set) var draft: Draft
  let store: ScanStore

  init(_ draft: Draft, store: ScanStore) {
    self.draft = draft
    self.store = store
  }

  /// Saves a new photo for corner review, in place of an earlier one. `index` is the page that it retakes.
  @discardableResult
  public func keepForReview(photo: Data, replacing index: Int? = nil) throws -> URL {
    try change { next in
      let shot = try store.newShot(for: draft)
      try store.files.writeNew(photo, to: shot)
      next.review = DraftReview(shot: shot, replacing: index)
      return shot
    }
  }

  /// Removes the photo in review and leaves the accepted pages.
  public func rejectReview() throws {
    guard let shot = draft.review?.shot else { return }
    do {
      // Needs no space, so a full phone cannot bring the photo back.
      try store.files.remove(shot)
      draft.review = nil
    } catch {
      try change { $0.review = nil }
    }
  }

  /// Saves the photo and its corners. `index` replaces that page after a retake.
  @discardableResult
  public func accept(photo: URL, corners: [Point], replacing index: Int? = nil) throws -> DraftPage {
    try change { next in
      let page = try store.stageShot(photo, corners: corners, for: draft)
      if let index { next.pages[index] = page } else { next.pages.append(page) }
      if photo == draft.review?.shot { next.review = nil }
      return page
    }
  }

  /// Publishes the changed draft. A failure leaves the draft and its files as they were.
  private func change<Result>(_ edit: (inout Draft) throws -> Result) throws -> Result {
    guard !draft.isFinalizing else { throw StorageError("Finish saving this draft before changing pages.") }
    do {
      var next = draft
      let result = try edit(&next)
      draft = try store.publish(next)
      return result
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
      next.review = nil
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
      throw StorageError(failures.joined(separator: " "))
    }
    let scan = try store.read(scan: draft.scanID).scan
    guard !scan.pages.isEmpty else { throw StorageError("Could not read saved scan.") }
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
