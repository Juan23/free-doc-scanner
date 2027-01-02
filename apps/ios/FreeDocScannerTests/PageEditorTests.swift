import Foundation
import Storage
import Testing
import UIKit

@testable import FreeDocScanner

@MainActor
final class PageEditorTests {
  private let documents = URL.temporaryDirectory.appending(path: UUID().uuidString)
  private let app: AppState
  private let renders = Renders()

  init() throws {
    app = AppState(store: ScanStore(documents: documents, processor: LabelProcessor(renders: renders)))
    try FileManager.default.createDirectory(at: documents.appending(path: "scans/1000"), withIntermediateDirectories: true)
    for page in 1...3 { try Data("photo \(page)".utf8).write(to: file("p\(page).jpg")) }
  }

  deinit { try? FileManager.default.removeItem(at: documents) }

  @Test func aPageChangeSavesTheFilterOnThePageItWasChosenFor() async throws {
    let editing = try await openEditor(atPage: 1)
    editing.filter = Filter(kind: .gray, strength: 1)
    editing.turn(to: editing.scan.pages[1])

    try await waitUntil { self.app.version(of: editing.scan.pages[0]) == 1 }
    #expect(try pages() == ["gray photo 1", "photo 2", "photo 3"])
    try await waitUntil { editing.filter == .original }
  }

  @Test func beforeShowsThePageUntilItsFirstFilterIsSaved() async throws {
    let editing = try await openEditor(atPage: 1)
    try await waitUntil { editing.filter == .original }
    editing.filter = .original
    #expect(editing.original == nil)
    editing.filter = Filter(kind: .gray, strength: 1)
    #expect(editing.original == editing.page)

    await editing.saveFilters()
    #expect(editing.original == file("o1.jpg"))
  }

  @Test func aFailedSaveKeepsTheEditorOpenAndRetryClosesIt() async throws {
    let editing = try await openEditor(atPage: 2)
    try breakOriginal(ofPage: 2)
    editing.filter = Filter(kind: .gray, strength: 2)
    await editing.close()
    #expect(app.editing === editing)
    #expect(editing.failure?.message == "Page 2")
    #expect(editing.filter == .original)
    #expect(!editing.isBusy)

    try repairOriginal(ofPage: 2)
    try #require(editing.failure).retry()
    try await waitUntil { self.app.editing == nil }
    #expect(try pages() == ["photo 1", "gray photo 2", "photo 3"])
  }

  @Test func theFilterOfThePageIsUsedForNewScans() async throws {
    let editing = try await openEditor(atPage: 1)
    let filter = Filter(kind: .gray, strength: 1.5)
    editing.filter = filter
    await editing.useForNewScans()
    #expect(editing.defaultFilter == filter)
    #expect(await app.store.defaultFilter() == filter)
  }

  @Test(arguments: [Filter.Kind.clean, .original])
  func aFilterChosenDuringTheCloseIsSaved(kind: Filter.Kind) async throws {
    let editing = try await openEditor(atPage: 1)
    try await waitUntil { editing.filter == .original }
    editing.filter = Filter(kind: .gray, strength: 1)
    let close = Task { await editing.close() }
    try await waitUntil { editing.isBusy }
    editing.filter = Filter(kind: kind, strength: 1)
    await close.value
    #expect(app.editing == nil)
    #expect(try pages()[0] == (kind == .original ? "photo 1" : "clean photo 1"))
  }

  @Test func aFilterChosenDuringATurnIsSavedOnTheTurnedPage() async throws {
    let editing = try await openEditor(atPage: 1)
    let turn = Task { await editing.rotate() }
    try await waitUntil { editing.isBusy }
    // A second tap while the page turns does nothing.
    await editing.rotate()
    editing.filter = Filter(kind: .gray, strength: 1)
    await turn.value
    #expect(try pages()[0] == "turned 1 photo 1")
    #expect(editing.filter?.kind == .gray)

    await editing.close()
    #expect(try pages()[0] == "gray turned 1 photo 1")
  }

  @Test func aSaveAskedForDuringATurnRunsAfterIt() async throws {
    let editing = try await openEditor(atPage: 1)
    let turn = Task { await editing.rotate() }
    try await waitUntil { editing.isBusy }
    editing.filter = Filter(kind: .gray, strength: 1)
    await editing.saveFilters()
    await turn.value
    #expect(app.editing === editing)
    #expect(try pages()[0] == "gray turned 1 photo 1")
  }

  @Test func applyToAllNamesTheFailedPageAndRetryFinishesIt() async throws {
    let editing = try await openEditor(atPage: 1)
    try breakOriginal(ofPage: 3)
    editing.filter = Filter(kind: .gray, strength: 1)
    await editing.applyToAll()
    #expect(editing.failure?.message == "Page 3")
    #expect(try pages() == ["gray photo 1", "gray photo 2", "photo 3"])
    #expect(editing.scan.pages.map(app.version) == [1, 1, 0])
    #expect(editing.canApplyToAll)

    try repairOriginal(ofPage: 3)
    try #require(editing.failure).retry()
    try await waitUntil { !editing.canApplyToAll }
    #expect(try pages() == ["gray photo 1", "gray photo 2", "gray photo 3"])
    #expect(editing.scan.pages.map(app.version) == [1, 1, 1])
  }

  @Test func anUnreadablePageDoesNotStopThePreviewOfTheNext() async throws {
    try writePhoto(toPage: 2)
    let editing = try await openEditor(atPage: 1)

    editing.turn(to: editing.scan.pages[1])
    try await waitUntil { !editing.thumbnails.isEmpty }
  }

  @Test func aSaveWaitsForTheAnalysisOfThePage() async throws {
    for page in 1...2 { try writePhoto(toPage: page) }
    let editing = try await openEditor(atPage: 1)
    var wasAnalysing: [Bool] = []
    renders.onStart = { wasAnalysing.append(editing.isAnalysing) }

    editing.filter = Filter(kind: .gray, strength: 1)
    await editing.saveFilters()
    editing.filter = Filter(kind: .clean, strength: 1)
    editing.turn(to: editing.scan.pages[1])
    try await waitUntil { !editing.isBusy && wasAnalysing.count == 2 && !editing.thumbnails.isEmpty }
    #expect(wasAnalysing == [false, false])
  }

  private func writePhoto(toPage number: Int) throws {
    let photo = UIGraphicsImageRenderer(size: CGSize(width: 300, height: 400)).jpegData(withCompressionQuality: 0.9) {
      $0.fill(CGRect(x: 50, y: 50, width: 200, height: 300))
    }
    try photo.write(to: file("p\(number).jpg"))
  }

  private func openEditor(atPage number: Int) async throws -> PageEditing {
    await app.load()
    app.openEditor(at: app.scans[0].pages[number - 1], in: app.scans[0])
    return try #require(app.editing)
  }

  /// Nothing can be copied over a folder.
  private func breakOriginal(ofPage number: Int) throws {
    try FileManager.default.createDirectory(at: file("o\(number).jpg"), withIntermediateDirectories: true)
  }

  private func repairOriginal(ofPage number: Int) throws { try FileManager.default.removeItem(at: file("o\(number).jpg")) }

  private func file(_ name: String) -> URL { documents.appending(path: "scans/1000/\(name)") }

  private func pages() throws -> [String] {
    try (1...3).map { try String(contentsOf: file("p\($0).jpg"), encoding: .utf8) }
  }

  private func waitUntil(_ condition: () -> Bool) async throws {
    let deadline = ContinuousClock.now + .seconds(5)
    while !condition() {
      try #require(ContinuousClock.now < deadline)
      await Task.yield()
    }
  }
}

@MainActor private final class Renders {
  var onStart: @MainActor () -> Void = {}
}

/// Writes what was done to a page in front of its text.
private struct LabelProcessor: PageProcessor {
  let renders: Renders

  func crop(photo: URL, corners: [Point]) async throws -> Data { try Data(contentsOf: photo) }
  func render(original: URL, filter: Filter) async throws -> Data {
    await renders.onStart()
    return try Data("\(filter.kind.rawValue) ".utf8) + Data(contentsOf: original)
  }
  func turn(jpeg: Data, clockwiseQuarterTurns: Int) async throws -> Data {
    Data("turned \(clockwiseQuarterTurns) ".utf8) + jpeg
  }
  func shrink(jpeg: Data, width: Int, height: Int) async throws -> Data { jpeg }
}
