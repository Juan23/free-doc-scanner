import Foundation
@testable import Storage

struct InjectedFailure: Error {}

/// A temporary Documents folder, with switches for failures that a real folder cannot cause on demand.
final class Sandbox: @unchecked Sendable {
  let documents = FileManager.default.temporaryDirectory.appending(path: "storage-\(UUID().uuidString)", directoryHint: .isDirectory)
  var failMoveTo: (String) -> Bool = { _ in false }
  var failWriteTo: (String) -> Bool = { _ in false }
  var failRemove = false
  /// The writes, moves and removals that still work before the app stops. Nil when it keeps running.
  var changesBeforeStop: Int?
  var listed: [String] = []
  let processor = FakeProcessor()

  init() throws { try FileManager.default.createDirectory(at: documents, withIntermediateDirectories: true) }

  deinit { try? FileManager.default.removeItem(at: documents) }

  var store: ScanStore { ScanStore(documents: documents, processor: processor, files: files) }

  var files: FileOperations {
    let live = FileOperations()
    var files = live
    files.list = { [unowned self] in
      listed.append($0.lastPathComponent)
      return try live.list($0)
    }
    files.move = { [unowned self] in
      try countChange()
      if failMoveTo($1.lastPathComponent) { throw InjectedFailure() }
      try live.move($0, $1)
    }
    files.write = { [unowned self] in
      // A stopped write leaves part of its file.
      if changesBeforeStop == 0, !$0.isEmpty { try live.write($0.prefix(3), $1) }
      try countChange()
      if failWriteTo($1.lastPathComponent) { throw InjectedFailure() }
      try live.write($0, $1)
    }
    files.remove = { [unowned self] in
      try countChange()
      if failRemove { throw InjectedFailure() }
      try live.remove($0)
    }
    return files
  }

  private func countChange() throws {
    guard let left = changesBeforeStop else { return }
    guard left > 0 else { throw InjectedFailure() }
    changesBeforeStop = left - 1
  }

  func url(_ path: String) -> URL { documents.appending(path: path, directoryHint: .notDirectory) }

  func put(_ path: String, _ text: String = "x") throws {
    let url = url(path)
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data(text.utf8).write(to: url)
  }

  /// Each file holds `img-<name>`.
  func putScan(_ id: String, _ names: String...) throws {
    try FileManager.default.createDirectory(at: documents.appending(path: "scans/\(id)"), withIntermediateDirectories: true)
    for name in names { try put("scans/\(id)/\(name)", "img-\(name)") }
  }

  func text(_ path: String) -> String? { text(url(path)) }
  func text(_ url: URL) -> String? { (try? Data(contentsOf: url)).map { String(decoding: $0, as: UTF8.self) } }

  func names(_ path: String) -> [String] {
    ((try? FileManager.default.contentsOfDirectory(atPath: url(path).path)) ?? []).sorted()
  }

  @StorageActor
  func allScans() throws -> [Scan] {
    let reader = store.history()
    var scans: [Scan] = []
    while let batch = try reader.nextBatch() { scans += batch.scans }
    return scans
  }

  @StorageActor
  func pageNames() throws -> [String] { try allScans().first?.pages.map(\.lastPathComponent) ?? [] }
}

/// Marks its output with the work done, so a test can read what each file was made from.
final class FakeProcessor: PageProcessor, @unchecked Sendable {
  var crops: [URL] = []
  var renders: [URL] = []
  var turns = 0
  var failTurn: (Int) -> Bool = { _ in false }
  var failCrop: (Int) -> Bool = { _ in false }
  var failRender: (Int) -> Bool = { _ in false }
  var active = 0
  var peak = 0

  func crop(photo: URL, corners: [Point]) async throws -> Data {
    crops.append(photo)
    active += 1
    peak = max(peak, active)
    defer { active -= 1 }
    let call = crops.count
    try await Task.sleep(for: .milliseconds(1))
    if failCrop(call) { throw InjectedFailure() }
    return try Data("crop-".utf8) + Data(contentsOf: photo)
  }

  func render(original: URL, filter: Filter) async throws -> Data {
    renders.append(original)
    if failRender(renders.count) { throw InjectedFailure() }
    return try Data("\(filter.kind)\(filter.strength)-".utf8) + Data(contentsOf: original)
  }

  func turn(jpeg: Data, clockwiseQuarterTurns: Int) async throws -> Data {
    turns += 1
    if failTurn(turns) { throw InjectedFailure() }
    return Data("turn\(clockwiseQuarterTurns)-".utf8) + jpeg
  }

  func shrink(jpeg: Data, width: Int, height: Int) async throws -> Data { try blankJPEG(width, height) }
}

final class Recorder<Value>: @unchecked Sendable {
  var values: [Value] = []
}
