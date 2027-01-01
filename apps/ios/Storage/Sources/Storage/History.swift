import Foundation

public struct HistoryBatch: Equatable, Sendable {
  public let scans: [Scan]
  /// A page is hidden because its interrupted turn could not be finished.
  public let hasPendingRotation: Bool
}

/// Reads history newest first, with a bounded number of folder reads per batch.
@StorageActor
public final class HistoryReader {
  private static let batchSize = 6

  private let store: ScanStore
  private var unread: ArraySlice<String>?

  init(store: ScanStore) { self.store = store }

  /// Nil after the last batch. A batch can be empty while older scans remain.
  public func nextBatch() throws -> HistoryBatch? {
    let ids = try unread ?? newestFirst()
    unread = ids.dropFirst(Self.batchSize)
    guard !ids.isEmpty else { return nil }
    // One unreadable folder must not hide the others.
    let folders = ids.prefix(Self.batchSize).compactMap { try? store.read(scan: $0) }
    return HistoryBatch(
      scans: folders.map(\.scan).filter { !$0.pages.isEmpty },
      hasPendingRotation: folders.contains(where: \.hasPendingRotation)
    )
  }

  private func newestFirst() throws -> ArraySlice<String> {
    guard store.files.folderExists(store.scansFolder) else { return [] }
    return try store.files.list(store.scansFolder)
      .filter { $0.isFolder && Scan.isID($0.name) }
      .compactMap { entry in Int(entry.name).map { (name: entry.name, created: $0) } }
      .sorted { $0.created > $1.created }
      .map(\.name)[...]
  }
}
