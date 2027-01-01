import Foundation

/// The decoded photo from corner review, which saves a second decode.
public struct ReviewedPhoto: Sendable {
  let crop: @Sendable ([Point]) async throws -> Data
  let dispose: @Sendable () -> Void

  /// `crop` returns a complete JPEG. `dispose` runs exactly once, also when the crop fails or never starts.
  public init(crop: @escaping @Sendable ([Point]) async throws -> Data, dispose: @escaping @Sendable () -> Void) {
    self.crop = crop
    self.dispose = dispose
  }
}

/// Crops and filters accepted pages, one at a time.
@StorageActor
public final class DraftQueue {
  public struct Status: Equatable, Sendable {
    public let pending: Int
    /// The shown positions of the pages whose crop failed.
    public let failedPages: [Int]
  }

  private let capture: CaptureDraft
  private let changed: @Sendable (Status) -> Void
  private var pending: [DraftPage]
  private var failed: [DraftPage] = []
  private var reviewed: (page: DraftPage, photo: ReviewedPhoto)?
  private var running: Task<Void, Never>?
  private var isPaused = false

  public init(_ capture: CaptureDraft, changed: @escaping @Sendable (Status) -> Void = { _ in }) {
    self.capture = capture
    self.changed = changed
    pending = capture.draft.pages.filter { !capture.store.files.fileExists($0.output) }
  }

  public var status: Status {
    let pages = capture.draft.pages
    return Status(
      pending: pending.count,
      failedPages: pages.indices.filter { failed.contains(pages[$0]) }.map(capture.draft.position)
    )
  }

  /// Starts processing, or joins the run in progress. The task ends when nothing is left or `pause` stops it.
  @discardableResult
  public func start() -> Task<Void, Never> {
    isPaused = false
    if let running { return running }
    let run = Task { await processPending() }
    running = run
    return run
  }

  @discardableResult
  public func retry() -> Task<Void, Never> {
    pending += failed
    failed = []
    return start()
  }

  /// Returns after the page in progress is done. The other pages stay pending.
  public func pause() async {
    isPaused = true
    discardReviewed()
    await running?.value
  }

  /// Puts `page` first, because its reviewed photo is the only full-size one in memory.
  public func enqueue(_ page: DraftPage, reviewed photo: ReviewedPhoto) {
    let current = capture.draft.pages
    failed.removeAll { !current.contains($0) }
    pending = [page] + pending.filter { $0 != page && current.contains($0) }
    discardReviewed()
    reviewed = (page, photo)
  }

  private func processPending() async {
    while !isPaused, let page = pending.first {
      do {
        try await process(page)
      } catch {
        failed.append(page)
      }
      pending.removeAll { $0 == page }
      changed(status)
    }
    running = nil
  }

  private func process(_ page: DraftPage) async throws {
    let photo = takeReviewedPhoto(of: page)
    defer { photo?.dispose() }
    let jpeg = if let photo {
      try await photo.crop(page.corners)
    } else {
      try await capture.store.processor.crop(photo: page.shot, corners: page.corners)
    }
    try capture.store.files.writeNew(jpeg, to: page.output)
    // Finish scan filters any page this misses.
    if !isPaused { _ = await capture.store.apply(capture.draft.filter, to: [page.output]) }
  }

  private func takeReviewedPhoto(of page: DraftPage) -> ReviewedPhoto? {
    guard let reviewed, reviewed.page == page else { return nil }
    self.reviewed = nil
    return reviewed.photo
  }

  private func discardReviewed() {
    reviewed?.photo.dispose()
    reviewed = nil
  }
}
