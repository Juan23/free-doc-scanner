import Foundation
import Storage
import Testing

@testable import FreeDocScanner

@MainActor
final class AppStateTests {
  private let documents = URL.temporaryDirectory.appending(path: UUID().uuidString)
  private let app: AppState

  init() throws {
    app = AppState(store: ScanStore(documents: documents, processor: EnginePageProcessor()))
    try FileManager.default.createDirectory(at: documents.appending(path: "scans"), withIntermediateDirectories: true)
  }

  deinit { try? FileManager.default.removeItem(at: documents) }

  @Test func anUnreadableHistoryIsNotAnEmptyOneAndCanBeRetried() async throws {
    try put("scans/1000/p1.jpg")
    try setPermissions(0o000, of: "scans")
    await app.load()
    #expect(app.history == .failed)

    try setPermissions(0o755, of: "scans")
    await app.load()
    #expect(app.history == .loaded)
    #expect(app.scans.map(\.id) == ["1000"])
  }

  @Test func aPageDraggedDownLandsWhereItWasDropped() async throws {
    for page in 1...4 { try put("scans/1000/p\(page).jpg") }
    await app.load()

    // A list reports the gap below the third row as offset 3.
    await app.movePages(from: [0], to: 3, in: app.scans[0])
    #expect(app.scans[0].pages.map(\.lastPathComponent) == ["p2.jpg", "p3.jpg", "p1.jpg", "p4.jpg"])

    await app.load()
    #expect(app.scans[0].pages.map(\.lastPathComponent) == ["p2.jpg", "p3.jpg", "p1.jpg", "p4.jpg"])
  }

  @Test func aScanThatCouldNotBeDeletedStaysInTheHistory() async throws {
    try put("scans/1000/p1.jpg")
    try put("scans/2000/p1.jpg")
    await app.load()

    try setPermissions(0o555, of: "scans/1000")
    await app.delete(app.scans[1])
    #expect(app.failure != nil)
    #expect(app.scans.map(\.id) == ["2000", "1000"])

    try setPermissions(0o755, of: "scans/1000")
    await app.delete(app.scans[1])
    #expect(app.scans.map(\.id) == ["2000"])
  }

  @Test func pagesCannotChangeWhileAnUnfinishedCaptureAddsToTheirScan() async throws {
    for page in 1...2 { try put("scans/1000/p\(page).jpg") }
    try put(
      "capture-draft/1.json",
      """
      {"revision":1,"scanId":"1000","first":3,"added":true,"filter":{"kind":"clean","strength":1},
       "pages":[{"shot":"file:///1-1-shot.jpg","corners":[],"output":"file:///1-1-p1.jpg"}]}
      """)
    await app.load()
    let page = app.scans[0].pages[0]

    await app.delete(page, in: app.scans[0])
    #expect(app.failure != nil)
    #expect(app.scans[0].pages.count == 2)

    await app.discardUnfinishedScan()
    await app.delete(page, in: app.scans[0])
    #expect(app.scans[0].pages.map(\.lastPathComponent) == ["p2.jpg"])
  }

  @Test func deletingTheLastPageInViewKeepsAPageWhoseRotationDidNotFinish() async throws {
    for file in ["p1.jpg", "p2.jpg.rotate", "o2.jpg"] { try put("scans/1000/\(file)") }
    await app.load()
    let page = app.scans[0].pages[0]
    #expect(app.scans[0].pages.count == 1)

    await app.delete(page, in: app.scans[0])
    #expect(app.failure != nil)
    #expect(app.scans.first?.pages == [page])
    #expect(try files(in: "scans/1000") == ["o2.jpg", "p1.jpg", "p2.jpg.rotate"])

    // Now the rotation can finish, so the page comes back into view during the delete.
    try put("scans/1000/p2.jpg.tmp")
    await app.delete(page, in: app.scans[0])
    #expect(app.scans.first?.pages.map(\.lastPathComponent) == ["p2.jpg"])

    await app.delete(app.scans[0].pages[0], in: app.scans[0])
    #expect(app.scans.isEmpty)
    #expect(try files(in: "scans") == [])
  }

  @Test func pickedPagesKeepThePageOrder() {
    let pages = [3, 1, 4, 2, 5].map { URL(filePath: "/scans/1000/p\($0).jpg") }
    let scan = Scan(id: "1000", name: "", pages: pages)

    #expect(scan.pages(in: [pages[4], pages[2], pages[0], pages[1]]) == [pages[0], pages[1], pages[2], pages[4]])
  }

  private func put(_ path: String, _ text: String = "x") throws {
    let url = documents.appending(path: path)
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data(text.utf8).write(to: url)
  }

  private func files(in folder: String) throws -> [String] {
    try FileManager.default.contentsOfDirectory(atPath: documents.appending(path: folder).path).sorted()
  }

  private func setPermissions(_ permissions: Int, of path: String) throws {
    try FileManager.default.setAttributes(
      [.posixPermissions: permissions], ofItemAtPath: documents.appending(path: path).path)
  }
}
