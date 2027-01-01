import Foundation

/// The visible order, and the page numbers whose files may still wait for removal.
private struct PageLayout: Codable {
  var order: [Int] = []
  var removed: [Int] = []
}

/// One scan's folder. Reading it finishes or discards the writes that an interruption left behind.
struct ScanFolder {
  private struct Page {
    let number: Int
    let url: URL
  }

  private let url: URL
  private let files: FileOperations
  private let entries: [FolderEntry]
  private let revisions: [(number: Int, url: URL)]
  private var pages: [Page]
  private var removed: Set<Int>
  private let pendingRotations: Set<Int>

  var hasPendingRotation: Bool { !pendingRotations.isEmpty }
  var nextPageNumber: Int { (removed.union(pendingRotations).union(pages.map(\.number)).max() ?? 0) + 1 }

  init(reading url: URL, files: FileOperations) throws {
    var entries = try files.list(url).filter { !$0.isFolder }
    let revisions = Self.layoutRevisions(in: entries)
    let layout = try Self.newestCompleteLayout(revisions, files: files)
    let removed = Set(layout.removed)
    Self.removeFiles(ofPages: removed, in: entries, files: files)

    var pending: Set<Int> = []
    var recoveredRotation = false
    for entry in entries {
      guard let name = PageFileName(entry.name), name.kind == .page, name.stage == .rotate,
            !removed.contains(name.number) else { continue }
      do {
        try files.recoverRotation(of: entry.url.deletingPathExtension())
        recoveredRotation = true
      } catch {
        // The marker and the remaining replacements stay for another recovery attempt.
        pending.insert(name.number)
      }
    }
    if recoveredRotation { entries = try files.list(url).filter { !$0.isFolder } }

    let ranks = Dictionary(layout.order.enumerated().map { ($1, $0) }, uniquingKeysWith: { $1 })
    // New captures append by their reserved file numbers, including after a partial save.
    func position(_ page: Page) -> (Int, Int) { (ranks[page.number] ?? layout.order.count, page.number) }

    self.url = url
    self.files = files
    self.entries = entries
    self.revisions = revisions
    self.removed = removed
    pendingRotations = pending
    pages = Self.recoverPages(in: entries, except: removed.union(pending), files: files)
      .sorted { position($0) < position($1) }
  }

  var scan: Scan {
    Scan(id: url.lastPathComponent, name: storedName ?? Scan.defaultName(id: url.lastPathComponent), pages: pages.map(\.url))
  }

  /// Changes the visible order while each surviving page keeps its file.
  mutating func apply(_ edit: PageEdit, to page: URL) throws {
    guard !hasPendingRotation else { throw StorageError("could not recover rotation") }
    guard let index = pages.firstIndex(where: { $0.url == page }) else {
      throw StorageError("This page is no longer in the scan.")
    }
    switch edit {
    case .delete:
      guard pages.count > 1 else { throw StorageError("Use Delete scan to remove the last page.") }
      removed.insert(pages.remove(at: index).number)
    case .move(let requested):
      let target = min(pages.count - 1, max(0, requested))
      guard target != index else { return }
      pages.insert(pages.remove(at: index), at: target)
    }
    try publishLayout()
  }

  // The complete layout is published before any file that the previous revision still needs is removed.
  private func publishLayout() throws {
    let part = url.file("pages.part")
    try files.writeJSON(PageLayout(order: pages.map(\.number), removed: removed.sorted()), to: part)
    try files.move(part, url.file("pages-\((revisions.first?.number ?? 0) + 1).json"))
    for revision in revisions { try? files.remove(revision.url) }
    Self.removeFiles(ofPages: removed, in: entries, files: files)
  }

  private var storedName: String? {
    let current = url.file("name.json")
    // An interrupted rename can leave the last published name in the backup.
    let source = files.fileExists(current) ? current : url.file("name.previous.json")
    guard let name = try? files.readJSON(String.self, from: source) else { return nil }
    return name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : name
  }

  private static func layoutRevisions(in entries: [FolderEntry]) -> [(number: Int, url: URL)] {
    entries.compactMap { entry in
      guard let match = entry.name.wholeMatch(of: /pages-([0-9]+)\.json/), let number = Int(match.1) else { return nil }
      return (number, entry.url)
    }.sorted { $0.number > $1.number }
  }

  private static func newestCompleteLayout(_ revisions: [(number: Int, url: URL)], files: FileOperations) throws -> PageLayout {
    for revision in revisions {
      do {
        return try files.readJSON(PageLayout.self, from: revision.url)
      } catch DecodingError.dataCorrupted {
        // A stopped copy can leave an incomplete revision beside the previous one.
        continue
      }
    }
    return PageLayout()
  }

  private static func removeFiles(ofPages removed: Set<Int>, in entries: [FolderEntry], files: FileOperations) {
    guard !removed.isEmpty else { return }
    for entry in entries {
      if let name = PageFileName(entry.name), removed.contains(name.number) { try? files.remove(entry.url) }
    }
  }

  private static func recoverPages(in entries: [FolderEntry], except hidden: Set<Int>, files: FileOperations) -> [Page] {
    let names = Set(entries.map(\.name))
    return entries.compactMap { entry in
      guard let name = PageFileName(entry.name), !hidden.contains(name.number) else { return nil }
      switch name.stage {
      case nil:
        return name.kind == .page ? Page(number: name.number, url: entry.url) : nil
      case .part:
        try? files.remove(entry.url)
        return nil
      case .tmp:
        let target = entry.url.deletingPathExtension()
        if names.contains(target.lastPathComponent) {
          try? files.remove(entry.url)
          return nil
        }
        // The old file is deleted only after its replacement is complete, so this one is whole.
        guard (try? files.move(entry.url, target)) != nil else { return nil }
        return name.kind == .page ? Page(number: name.number, url: target) : nil
      case .rotate:
        return nil
      }
    }
  }
}
