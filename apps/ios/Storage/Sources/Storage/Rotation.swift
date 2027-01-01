import Foundation

/// The JPEGs that repeated turns of one page start from, so that quality drops only once and four turns restore the bytes.
@StorageActor
public final class RotationSession {
  fileprivate struct Progress {
    let page: Data
    /// Nil when the page has no untouched original.
    let original: Data?
    var clockwiseQuarterTurns = 0
    /// The files as the last turn left them. A filter or another page makes them differ.
    var saved: [FileVersion] = []
  }

  fileprivate var last: Progress?

  public nonisolated init() {}
}

extension ScanStore {
  /// Turns the page and its untouched original a quarter clockwise, or only finishes a turn that was interrupted.
  /// Use one session until the user leaves the page.
  public func rotate(_ page: URL, in session: RotationSession) async throws {
    let last = session.last
    session.last = nil
    if files.fileExists(page.staged(.rotate)) { return try files.recoverRotation(of: page) }

    let original = page.original.flatMap { files.fileExists($0) ? $0 : nil }
    let targets = [page, original].compactMap { $0 }
    var progress: RotationSession.Progress
    if let last, last.saved == (try? targets.map(files.version)) {
      progress = last
    } else {
      progress = try .init(page: Data(contentsOf: page), original: original.map { try Data(contentsOf: $0) })
    }
    progress.clockwiseQuarterTurns = (progress.clockwiseQuarterTurns + 1) % 4

    if let original = progress.original {
      let turnedOriginal = try await turn(original, by: progress.clockwiseQuarterTurns)
      // An unfiltered page equals its original, so one turn serves both.
      let turnedPage = progress.page == original ? turnedOriginal : try await turn(progress.page, by: progress.clockwiseQuarterTurns)
      try files.replaceTurned(page, with: turnedPage, original: turnedOriginal)
    } else {
      try files.replace(page, with: try await turn(progress.page, by: progress.clockwiseQuarterTurns))
    }
    // The turn is saved, so an unreadable date must only end the sequence.
    progress.saved = (try? targets.map(files.version)) ?? []
    session.last = progress
  }

  private func turn(_ jpeg: Data, by clockwiseQuarterTurns: Int) async throws -> Data {
    guard clockwiseQuarterTurns > 0 else { return jpeg }
    return try await processor.turn(jpeg: jpeg, clockwiseQuarterTurns: clockwiseQuarterTurns)
  }
}
