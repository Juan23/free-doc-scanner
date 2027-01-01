import Foundation

extension ScanStore {
  private var defaultFilterFile: URL { documents.file("filter") }

  /// The filter for new scans. The old clean-up-off marker counts when no valid filter is saved.
  public func defaultFilter() -> Filter {
    if let saved = readFilter(at: defaultFilterFile) { return saved }
    let offMarker = documents.file("clean-up-off")
    guard files.fileExists(offMarker) else { return .normal }
    do {
      try setDefaultFilter(.original)
      try files.remove(offMarker)
    } catch {
      // The marker still gives Original on the next read.
    }
    return .original
  }

  public func setDefaultFilter(_ filter: Filter) throws { try files.writeJSON(filter, to: defaultFilterFile) }

  /// Nil when the page's filter record is missing or unreadable.
  public func filter(of page: URL) -> Filter? { page.filterRecord.flatMap(readFilter) }

  /// The filter every page was last given. Nil when they differ, any has none, or `pages` is empty.
  public func sharedFilter(of pages: [URL]) -> Filter? {
    guard let first = pages.first.flatMap(filter(of:)) else { return nil }
    return pages.dropFirst().allSatisfy { filter(of: $0) == first } ? first : nil
  }

  /// Filters each page from its untouched photo and returns the failure count.
  public func apply(
    _ filter: Filter,
    to pages: [URL],
    onPage: @Sendable (_ page: Int, _ total: Int) -> Void = { _, _ in },
    onResult: @Sendable (FilterResult) -> Void = { _ in }
  ) async -> Int {
    var failures = 0
    // One page at a time: each holds full-size bitmaps in memory.
    for (index, page) in pages.enumerated() {
      onPage(index + 1, pages.count)
      var written = false
      var status = FilterResult.Status.unchanged
      do {
        if try await apply(filter, to: page, written: &written) { status = .changed }
      } catch {
        failures += 1
        status = .failed
      }
      onResult(FilterResult(page: page, status: status, written: written))
    }
    return failures
  }

  /// Returns false when the page already has the filter.
  private func apply(_ filter: Filter, to page: URL, written: inout Bool) async throws -> Bool {
    guard let record = page.filterRecord, let original = page.original else { throw StorageError("not a stored page") }
    if self.filter(of: page) == filter, filter.kind == .original || files.fileExists(original) { return false }

    // The old record goes right before the page changes, so a crash cannot leave a stale one behind.
    func removeRecord() throws {
      if files.fileExists(record) { try files.remove(record) }
    }
    let createdOriginal = try files.keepOriginal(of: page)
    if filter.kind != .original {
      let jpeg = try await processor.render(original: original, filter: filter)
      try files.replace(page, with: jpeg, beforePublishing: removeRecord)
      written = true
    } else if !createdOriginal {
      try files.replace(page, withCopyOf: original, beforePublishing: removeRecord)
      written = true
    }
    try files.writeJSON(filter, to: record)
    return true
  }

  private func readFilter(at url: URL) -> Filter? {
    guard let filter = try? files.readJSON(Filter.self, from: url), (0...2).contains(filter.strength) else { return nil }
    return filter
  }
}
