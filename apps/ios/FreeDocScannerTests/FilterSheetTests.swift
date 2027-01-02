import Foundation
import Storage
import Testing

@testable import FreeDocScanner

@MainActor
final class FilterSheetTests {
  private let documents = URL.temporaryDirectory.appending(path: UUID().uuidString)

  deinit { try? FileManager.default.removeItem(at: documents) }

  @Test func aFailedPageKeepsTheSheetOpenAndARetryFinishesTheRest() async throws {
    let folder = documents.appending(path: "scans/1000")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    for page in 1...3 { try Data("photo \(page)".utf8).write(to: folder.appending(path: "p\(page).jpg")) }
    let brokenOriginal = folder.appending(path: "o3.jpg")
    try FileManager.default.createDirectory(at: brokenOriginal, withIntermediateDirectories: true)
    let app = AppState(store: ScanStore(documents: documents, processor: LabelProcessor()))
    await app.load()
    let scan = app.scans[0]

    app.openFilters(for: [scan.pages[0], scan.pages[2]], in: scan)
    let filtering = try #require(app.filtering)
    filtering.filter = Filter(kind: .gray, strength: 1)
    await app.applyFilter(of: filtering)

    #expect(app.filtering === filtering)
    #expect(!app.isBusy)
    #expect(app.failure?.message == "Page 3")
    #expect(scan.pages.map(app.version) == [1, 0, 0])
    let retry = try #require(app.failure?.retry)

    try FileManager.default.removeItem(at: brokenOriginal)
    retry()
    while app.filtering != nil { await Task.yield() }
    #expect(scan.pages.map(app.version) == [1, 0, 1])
    #expect(try scan.pages.map { try String(contentsOf: $0, encoding: .utf8) } == ["gray photo 1", "photo 2", "gray photo 3"])
  }
}

private struct LabelProcessor: PageProcessor {
  func crop(photo: URL, corners: [Point]) async throws -> Data { try Data(contentsOf: photo) }
  func render(original: URL, filter: Filter) async throws -> Data {
    try Data("\(filter.kind.rawValue) ".utf8) + Data(contentsOf: original)
  }
  func turn(jpeg: Data, clockwiseQuarterTurns: Int) async throws -> Data { jpeg }
  func shrink(jpeg: Data, width: Int, height: Int) async throws -> Data { jpeg }
}
