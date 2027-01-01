import Foundation
import Testing
@testable import Storage

private final class Recorder<Value>: @unchecked Sendable {
  var values: [Value] = []
}

@StorageActor
struct FilterTests {
  let box: Sandbox
  let store: ScanStore
  let page: URL
  let grayStrong = Filter(kind: .gray, strength: 2)

  init() throws {
    box = try Sandbox()
    store = box.store
    page = box.url("scans/1/p1.jpg")
  }

  // MARK: Saved default

  @Test func defaultsToCleanNormalAndKeepsAChosenFilter() throws {
    #expect(store.defaultFilter() == Filter(kind: .clean, strength: 1))
    try store.setDefaultFilter(Filter(kind: .gray, strength: 1.5))
    #expect(box.store.defaultFilter() == Filter(kind: .gray, strength: 1.5))
  }

  @Test func turnsTheOldOffMarkerIntoOriginalOnce() throws {
    try box.put("clean-up-off", "")
    #expect(store.defaultFilter() == .original)
    #expect(box.names("") == ["filter"])
    #expect(store.defaultFilter() == .original)
  }

  @Test func keepsTheOffMarkerUntilOriginalIsSaved() throws {
    try box.put("clean-up-off", "")
    box.failWriteTo = { $0 == "filter" }
    #expect(store.defaultFilter() == .original)
    #expect(box.names("") == ["clean-up-off"])
  }

  @Test(arguments: [
    (#"{"kind":"clean","strength":0}"#, Filter(kind: .clean, strength: 0)),
    (#"{"kind":"gray","strength":1.0}"#, Filter(kind: .gray, strength: 1)),
    (#"{"strength":0.5,"kind":"clean"}"#, Filter(kind: .clean, strength: 0.5)),
    (#"{"kind":"clean","strength":2.5}"#, nil),
    (#"{"kind":"clean","strength":-0.5}"#, nil),
    (#"{"kind":"clean","strength":"1"}"#, nil),
    (#"{"kind":"sepia","strength":1}"#, nil),
    ("garbage", nil),
  ] as [(String, Filter?)])
  func acceptsOnlyAKnownKindAndAStrengthInRange(text: String, expected: Filter?) throws {
    try box.putScan("1", "p1.jpg")
    #expect(store.filter(of: page) == nil)
    try box.put("scans/1/f1.json", text)
    try box.put("filter", text)
    #expect(store.filter(of: page) == expected)
    #expect(store.defaultFilter() == expected ?? .normal)
  }

  @Test func sharesAFilterOnlyWhenEveryPageHasIt() throws {
    let pages = [1, 2, 3].map { box.url("scans/1/p\($0).jpg") }
    try box.put("scans/1/f1.json", #"{"kind":"gray","strength":2}"#)
    try box.put("scans/1/f2.json", #"{"kind":"gray","strength":2}"#)
    #expect(store.sharedFilter(of: Array(pages.prefix(2))) == grayStrong)
    #expect(store.sharedFilter(of: pages) == nil)
    try box.put("scans/1/f3.json", #"{"kind":"gray","strength":1}"#)
    #expect(store.sharedFilter(of: pages) == nil)
    #expect(store.sharedFilter(of: []) == nil)
  }

  // MARK: Applying

  @Test func filtersEachPageFromItsUntouchedOriginal() async throws {
    try box.putScan("1", "p1.jpg")
    #expect(await store.apply(.normal, to: [page]) == 0)
    #expect(await store.apply(grayStrong, to: [page]) == 0)
    #expect(box.text(page) == "gray2.0-img-p1.jpg")
    #expect(box.text("scans/1/o1.jpg") == "img-p1.jpg")
    #expect(store.filter(of: page) == grayStrong)
    #expect(box.names("scans/1") == ["f1.json", "o1.jpg", "p1.jpg"])

    #expect(await store.apply(.original, to: [page]) == 0)
    #expect(box.text(page) == "img-p1.jpg")
    #expect(store.filter(of: page) == .original)
  }

  @Test func originalOnANewPageOnlyKeepsItsOriginal() async throws {
    try box.putScan("1", "p1.jpg")
    let results = Recorder<FilterResult>()
    #expect(await store.apply(.original, to: [page], onResult: { results.values.append($0) }) == 0)
    #expect(results.values == [FilterResult(page: page, status: .changed, written: false)])
    #expect(box.text("scans/1/o1.jpg") == "img-p1.jpg")
    #expect(box.processor.renders == [])
  }

  @Test func skipsAPageAlreadyAtTheFilterUnlessItsOriginalIsMissing() async throws {
    try box.putScan("1", "p1.jpg")
    _ = await store.apply(.normal, to: [page])
    _ = await store.apply(.normal, to: [page])
    #expect(box.processor.renders.count == 1)
    try FileManager.default.removeItem(at: box.url("scans/1/o1.jpg"))
    _ = await store.apply(.normal, to: [page])
    #expect(box.processor.renders.count == 2)
    #expect(box.text("scans/1/o1.jpg") != nil)
  }

  @Test func countsAFailedPageAndFiltersTheOthers() async throws {
    try box.putScan("1", "p1.jpg", "p2.jpg", "p3.jpg")
    let pages = [1, 2, 3].map { box.url("scans/1/p\($0).jpg") }
    _ = await store.apply(grayStrong, to: [pages[2]])
    box.processor.failRender = { $0 == 3 }
    let progress = Recorder<[Int]>()
    let results = Recorder<FilterResult>()
    let failures = await store.apply(
      grayStrong, to: pages,
      onPage: { progress.values.append([$0, $1]) },
      onResult: { results.values.append($0) }
    )
    #expect(failures == 1)
    #expect(progress.values == [[1, 3], [2, 3], [3, 3]])
    #expect(results.values == [
      FilterResult(page: pages[0], status: .changed, written: true),
      FilterResult(page: pages[1], status: .failed, written: false),
      FilterResult(page: pages[2], status: .unchanged, written: false),
    ])
    #expect(box.text(pages[1]) == "img-p2.jpg")
    #expect(store.filter(of: pages[1]) == nil)
  }

  @Test(arguments: [Filter.normal, .original])
  func dropsTheOldRecordOnlyOncePublicationStarts(next: Filter) async throws {
    try box.putScan("1", "p1.jpg", "o1.jpg")
    _ = await store.apply(grayStrong, to: [page])

    if next == .normal {
      box.failWriteTo = { $0 == "p1.jpg.tmp" }
      #expect(await store.apply(next, to: [page]) == 1)
      box.failWriteTo = { _ in false }
      #expect(store.filter(of: page) == grayStrong)
      #expect(box.text(page) == "gray2.0-img-o1.jpg")
    }

    box.failMoveTo = { $0 == "p1.jpg" }
    #expect(await store.apply(next, to: [page]) == 1)
    box.failMoveTo = { _ in false }
    #expect(store.filter(of: page) == nil)
    #expect(try box.pageNames() == ["p1.jpg"])
    #expect(await store.apply(grayStrong, to: [page]) == 0)
    #expect(box.text(page) == "gray2.0-img-o1.jpg")
  }

  @Test func retriesFromTheOriginalWhenOnlyTheRecordFailed() async throws {
    try box.putScan("1", "p1.jpg")
    box.failWriteTo = { $0 == "f1.json" }
    let results = Recorder<FilterResult>()
    #expect(await store.apply(.normal, to: [page], onResult: { results.values.append($0) }) == 1)
    #expect(results.values == [FilterResult(page: page, status: .failed, written: true)])
    #expect(store.filter(of: page) == nil)
    box.failWriteTo = { _ in false }
    #expect(await store.apply(.normal, to: [page]) == 0)
    #expect(box.text(page) == "clean1.0-img-p1.jpg")
  }

  @Test func finishesAPendingTurnBeforeReadingTheOriginal() async throws {
    try box.putScan("1", "p1.jpg", "p1.jpg.tmp", "p1.jpg.rotate", "o1.jpg", "o1.jpg.tmp")
    #expect(await store.apply(.normal, to: [page]) == 0)
    #expect(box.text(page) == "clean1.0-img-o1.jpg.tmp")
  }

  @Test func leavesAFileThatIsNotAStoredPageAlone() async throws {
    try box.put("scans/1/page.jpg", "photo")
    #expect(await store.apply(.normal, to: [box.url("scans/1/page.jpg")]) == 1)
    #expect(box.names("scans/1") == ["page.jpg"])
    #expect(box.text("scans/1/page.jpg") == "photo")
  }
}
