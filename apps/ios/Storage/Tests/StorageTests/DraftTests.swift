import Foundation
import Testing
@testable import Storage

private final class Counter: @unchecked Sendable {
  var count = 0
}

@StorageActor
struct DraftTests {
  let box: Sandbox
  let store: ScanStore
  let corners = [Point(x: 0, y: 0), Point(x: 20, y: 0), Point(x: 20, y: 30.5), Point(x: 0, y: 30)]

  init() throws {
    box = try Sandbox()
    store = box.store
  }

  private func shoot(_ text: String) throws -> URL {
    try box.put("camera.jpg", text)
    return box.url("camera.jpg")
  }

  private func accept(_ names: String..., in capture: CaptureDraft) throws {
    for name in names { try capture.accept(photo: shoot(name), corners: corners) }
  }

  private func process(_ capture: CaptureDraft) async { await DraftQueue(capture).start().value }

  private func resume() throws -> CaptureDraft { try #require(try store.savedDraft()) }

  private func texts(_ scan: Scan) -> [String?] { scan.pages.map { box.text($0) } }

  // MARK: Saved draft

  @Test func anAcceptedPageSurvivesARestartWithItsCornersAndFilter() async throws {
    try store.setDefaultFilter(Filter(kind: .gray, strength: 1))
    try accept("photo", in: store.newDraft())
    try FileManager.default.removeItem(at: box.url("camera.jpg"))
    try store.setDefaultFilter(.normal)

    let resumed = try resume()
    #expect(resumed.draft.pages.first?.corners == corners)
    await process(resumed)
    let scan = try await resumed.finish()
    #expect(texts(scan) == ["gray1.0-crop-photo"])
    #expect(box.text("scans/\(scan.id)/o1.jpg") == "crop-photo")
    #expect(store.filter(of: scan.pages[0]) == Filter(kind: .gray, strength: 1))
    #expect(!store.files.folderExists(box.url("capture-draft")))
    #expect(try store.newDraft().draft.filter == .normal)
  }

  @Test func anUnreadableManifestBlocksANewScanAndChangesNothing() throws {
    let capture = try store.newDraft()
    try accept("first", in: capture)
    let older = try #require(box.text("capture-draft/1.json"))
    try accept("second", in: capture)
    let newest = try #require(box.text("capture-draft/2.json"))
    try box.put("capture-draft/1.json", older)
    try box.put("capture-draft/2.json", String(newest.prefix(40)))
    let before = box.names("capture-draft")

    #expect { try store.savedDraft() } throws: { $0.localizedDescription == "Could not read saved draft" }
    #expect { try store.newDraft() } throws: { $0.localizedDescription == "Could not read saved draft" }
    #expect(box.names("capture-draft") == before)

    try box.put("capture-draft/2.json", newest)
    #expect(try resume().draft == capture.draft)
    #expect { try store.newDraft() } throws: { $0.localizedDescription == "Resume or discard the saved draft first." }
  }

  @Test func aNewDraftClearsFilesOfAnInterruptedFirstAcceptance() throws {
    try box.put("capture-draft/1-5-shot.jpg")
    try box.put("capture-draft/1.part")
    #expect(try store.savedDraft() == nil)
    _ = try store.newDraft()
    #expect(box.names("capture-draft") == [])
  }

  @Test func aFailedAcceptanceKeepsThePreviousDraft() throws {
    let capture = try store.newDraft()
    try accept("first", in: capture)
    let before = capture.draft
    let files = box.names("capture-draft")
    box.failMoveTo = { $0 == "2.json" }
    #expect(throws: InjectedFailure.self) { try accept("second", in: capture) }
    #expect(capture.draft == before)
    #expect(box.names("capture-draft") == files)
    box.failMoveTo = { _ in false }
    try accept("second", in: capture)
    #expect(try resume().draft.pages.count == 2)
  }

  @Test func aRetakeReplacesOnlyItsPageAndRemovesTheOldPhoto() async throws {
    let capture = try store.newDraft()
    try accept("first", "bad", "last", in: capture)
    let old = capture.draft.pages[1].shot
    try capture.accept(photo: shoot("retake"), corners: corners, replacing: 1)
    #expect(box.text(old) == nil)
    await process(capture)
    #expect(try await texts(capture.finish()) == ["first", "retake", "last"].map { "clean1.0-crop-\($0)" })
  }

  // MARK: Photo in review

  @Test func theFirstPhotoInReviewSurvivesARestartAndIsNotAPage() throws {
    try store.newDraft().keepForReview(photo: Data("photo".utf8))
    let draft = try resume().draft
    #expect(draft.pages.isEmpty)
    #expect(draft.pageCount == 1)
    #expect(draft.review.flatMap { box.text($0.shot) } == "photo")
  }

  @Test func acceptingTheRetakeInReviewReplacesItsPageOnceWithoutACopy() async throws {
    try box.putScan("100", "p1.jpg")
    let capture = try store.newDraft(addingTo: store.scan(id: "100"))
    try accept("first", "last", in: capture)
    try capture.keepForReview(photo: Data("retake".utf8), replacing: 0)

    let resumed = try resume()
    let review = try #require(resumed.draft.review)
    #expect(review.replacing == 0)
    #expect(resumed.draft.pageCount == 2)
    let page = try resumed.accept(photo: review.shot, corners: corners, replacing: review.replacing)
    #expect(page.shot == review.shot)
    #expect(try resume().draft.review == nil)
    #expect(box.names("capture-draft").filter { $0.hasSuffix("-shot.jpg") }.count == 2)
    await process(resumed)
    #expect(try await texts(resumed.finish()) == ["img-p1.jpg", "clean1.0-crop-retake", "clean1.0-crop-last"])
  }

  @Test func aRejectedPhotoDoesNotComeBack() throws {
    let capture = try store.newDraft()
    let shot = try capture.keepForReview(photo: Data("photo".utf8))
    // The manifest that names the photo stays behind.
    box.failRemove = true
    try capture.rejectReview()
    box.failRemove = false
    #expect(try store.savedDraft() == nil)
    _ = try store.newDraft()
    #expect(box.text(shot) == nil)
  }

  @Test func aPhotoRejectedOnAFullPhoneDoesNotComeBack() throws {
    let capture = try store.newDraft()
    try accept("accepted", in: capture)
    try capture.keepForReview(photo: Data("rejected".utf8))
    box.failWriteTo = { _ in true }
    try capture.rejectReview()
    #expect(capture.draft.review == nil)
    #expect(try resume().draft.review == nil)
    box.failWriteTo = { _ in false }
    try accept("next", in: capture)
    #expect(try resume().draft.pages.map { box.text($0.shot) } == ["accepted", "next"])
  }

  @Test func finishSavesOnlyAcceptedPagesAndAFailedOneResumesWithoutAReview() async throws {
    let capture = try store.newDraft()
    try accept("accepted", in: capture)
    try capture.keepForReview(photo: Data("not accepted".utf8))
    await process(capture)
    box.failMoveTo = { $0 == "p1.jpg" }
    await #expect(throws: StorageError.self) { try await capture.finish() }
    box.failMoveTo = { _ in false }
    let resumed = try resume()
    #expect(resumed.draft.review == nil)
    #expect(try await texts(resumed.finish()) == ["clean1.0-crop-accepted"])
  }

  @Test func aPhotoInReviewStaysAfterAFailedAcceptance() throws {
    let capture = try store.newDraft()
    let shot = try capture.keepForReview(photo: Data("photo".utf8))
    box.failWriteTo = { $0 == "2.part" }
    #expect(throws: InjectedFailure.self) { try capture.accept(photo: shot, corners: corners) }
    #expect(try resume().draft.review?.shot == shot)
    box.failWriteTo = { _ in false }
    try capture.accept(photo: shot, corners: corners)
    #expect(try resume().draft.pages.map { box.text($0.shot) } == ["photo"])
  }

  // MARK: Queue

  @Test func cropsOnePageAtATimeAndRetriesOnlyTheFailedPage() async throws {
    let capture = try store.newDraft()
    try accept("first", "second", in: capture)
    box.processor.failCrop = { $0 == 1 }
    let queue = DraftQueue(capture)
    #expect(queue.status == .init(pending: 2, failedPages: []))
    let run = queue.start()
    await queue.start().value
    await run.value
    #expect(queue.status == .init(pending: 0, failedPages: [1]))
    await queue.retry().value
    #expect(queue.status == .init(pending: 0, failedPages: []))
    #expect(box.processor.peak == 1)
    #expect(box.processor.crops.map(\.lastPathComponent) == [0, 1, 0].map { capture.draft.pages[$0].shot.lastPathComponent })
  }

  @Test func cropsAgainAfterPublishingTheCropWasInterrupted() async throws {
    let capture = try store.newDraft()
    try accept("photo", in: capture)
    box.failMoveTo = { $0 == capture.draft.pages[0].output.lastPathComponent }
    await process(capture)
    box.failMoveTo = { _ in false }
    let resumed = try resume()
    await process(resumed)
    #expect(try await texts(resumed.finish()) == ["clean1.0-crop-photo"])
  }

  @Test func processesTheReviewedPhotoFirstAndDisposesOfItOnce() async throws {
    let capture = try store.newDraft()
    try accept("backlog", in: capture)
    let queue = DraftQueue(capture)
    let disposed = Counter()
    let page = try capture.accept(photo: shoot("reviewed"), corners: corners)
    queue.enqueue(page, reviewed: ReviewedPhoto { [box] _ in
      #expect(box.processor.crops == [])
      return Data("from-memory".utf8)
    } dispose: { disposed.count += 1 })
    await queue.start().value
    #expect(disposed.count == 1)
    #expect(box.processor.crops == [capture.draft.pages[0].shot])
    #expect(box.text(page.output) == "clean1.0-from-memory")
  }

  @Test func disposesOfAReviewedPhotoThatFailsOrIsReplacedOrPaused() async throws {
    let capture = try store.newDraft()
    let queue = DraftQueue(capture)
    let disposed = Counter()
    let photo = ReviewedPhoto { _ in throw InjectedFailure() } dispose: { disposed.count += 1 }
    queue.enqueue(try capture.accept(photo: shoot("fails"), corners: corners), reviewed: photo)
    await queue.start().value
    #expect(disposed.count == 1)
    #expect(queue.status.failedPages == [1])

    queue.enqueue(try capture.accept(photo: shoot("retake"), corners: corners, replacing: 0), reviewed: photo)
    #expect(queue.status == .init(pending: 1, failedPages: []))
    queue.enqueue(try capture.accept(photo: shoot("retake again"), corners: corners, replacing: 0), reviewed: photo)
    #expect(disposed.count == 2)
    #expect(queue.status.pending == 1)
    await queue.pause()
    #expect(disposed.count == 3)
    await queue.start().value
    #expect(box.processor.crops == [capture.draft.pages[0].shot])
  }

  @Test func pauseFinishesTheCurrentCropAndKeepsTheRestPending() async throws {
    let capture = try store.newDraft()
    try accept("first", "second", in: capture)
    let queue = DraftQueue(capture)
    queue.start()
    while box.processor.crops.isEmpty { await Task.yield() }
    await queue.pause()
    #expect(queue.status == .init(pending: 1, failedPages: []))
    #expect(box.processor.renders == [])
    await queue.start().value
    #expect(queue.status.pending == 0)
    #expect(box.processor.crops.count == 2)
  }

  // MARK: Finish

  @Test func finishFiltersOnlyPagesThatCaptureDidNot() async throws {
    let capture = try store.newDraft()
    try accept("first", "second", in: capture)
    box.processor.failRender = { $0 == 2 }
    await process(capture)
    #expect(box.processor.renders.count == 2)
    let scan = try await resume().finish()
    #expect(box.processor.renders.count == 3)
    #expect(texts(scan) == ["clean1.0-crop-first", "clean1.0-crop-second"])
    #expect(["o1.jpg", "o2.jpg"].map { box.text("scans/\(scan.id)/\($0)") } == ["crop-first", "crop-second"])
  }

  @Test func aFailedFinishKeepsOtherPagesAndRetriesTheSameNumbers() async throws {
    try box.putScan("100", "p1.jpg", "p2.jpg", "p3.jpg", "o1.jpg", "o2.jpg")
    _ = try store.edit(page: box.url("scans/100/p2.jpg"), in: "100", .move(to: 0))
    _ = try store.edit(page: box.url("scans/100/p3.jpg"), in: "100", .delete)
    let capture = try store.newDraft(addingTo: store.scan(id: "100"))
    try accept("third", "fourth", "fifth", in: capture)
    await process(capture)
    // The fourth page has no filter record, so Finish scan must filter it.
    let record = try #require(capture.draft.pages[1].output.filterRecord)
    try FileManager.default.removeItem(at: record)
    box.processor.failRender = { _ in true }
    box.failMoveTo = { $0 == "p4.jpg" }
    await #expect { try await capture.finish() } throws: {
      $0.localizedDescription == "Could not save page 3. Could not filter page 4."
    }
    #expect(try box.pageNames() == ["p2.jpg", "p1.jpg", "p5.jpg", "p6.jpg"])
    #expect { try accept("late", in: capture) } throws: {
      $0.localizedDescription == "Finish saving this draft before changing pages."
    }

    box.processor.failRender = { _ in false }
    box.failMoveTo = { _ in false }
    #expect(try resume().draft == capture.draft)
    let scan = try await capture.finish()
    #expect(scan.pages.map(\.lastPathComponent) == ["p2.jpg", "p1.jpg", "p4.jpg", "p5.jpg", "p6.jpg"])
    #expect(texts(scan) == ["img-p2.jpg", "img-p1.jpg", "clean1.0-crop-third", "clean1.0-crop-fourth", "clean1.0-crop-fifth"])
    #expect(box.text("scans/100/o1.jpg") == "img-o1.jpg")
    #expect(box.text("scans/100/o4.jpg") == "crop-third")
    #expect(try store.savedDraft() == nil)
  }

  @Test func aFailedSaveManifestLeavesTheDraftUsable() async throws {
    let capture = try store.newDraft()
    try accept("photo", in: capture)
    await process(capture)
    box.failMoveTo = { $0 == "2.json" }
    await #expect(throws: InjectedFailure.self) { try await capture.finish() }
    box.failMoveTo = { _ in false }
    #expect(try await texts(resume().finish()) == ["clean1.0-crop-photo"])
  }

  @Test func replacesTheOriginalLeftByADiscardedSave() async throws {
    try box.putScan("100", "p1.jpg")
    let old = try store.newDraft(addingTo: store.scan(id: "100"))
    try accept("old", in: old)
    await process(old)
    box.failMoveTo = { $0 == "p2.jpg" }
    await #expect(throws: StorageError.self) { try await old.finish() }
    box.failMoveTo = { _ in false }
    #expect(box.text("scans/100/o2.jpg") == "crop-old")
    try store.discardDraft()

    let new = try store.newDraft(addingTo: store.scan(id: "100"))
    try accept("new", in: new)
    await process(new)
    _ = try await new.finish()
    #expect(box.text("scans/100/p2.jpg") == "clean1.0-crop-new")
    #expect(box.text("scans/100/o2.jpg") == "crop-new")
  }

  @Test func doesNotRecreateADeletedTarget() async throws {
    try box.putScan("100", "p1.jpg")
    let scan = try #require(store.scan(id: "100"))
    let capture = try store.newDraft(addingTo: scan)
    try accept("photo", in: capture)
    try store.delete(scan)
    await #expect { try await capture.finish() } throws: {
      $0.localizedDescription == "The scan you were adding to was deleted."
    }
    #expect(!store.scanExists(id: "100"))
  }

  @Test func finishReadsOnlyItsOwnScanFolder() async throws {
    try box.putScan("100", "p1.jpg", "p1.jpg.tmp")
    let capture = try store.newDraft()
    try accept("photo", in: capture)
    await process(capture)
    box.listed = []
    let scan = try await capture.finish()
    #expect(Set(box.listed) == [scan.id, "capture-draft"])
    #expect(box.text("scans/100/p1.jpg.tmp") != nil)
  }
}
