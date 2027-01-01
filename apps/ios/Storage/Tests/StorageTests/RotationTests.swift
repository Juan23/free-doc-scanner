import Foundation
import Testing
@testable import Storage

@StorageActor
struct RotationTests {
  let box: Sandbox
  let store: ScanStore
  let page: URL
  let session = RotationSession()

  init() throws {
    box = try Sandbox()
    store = box.store
    page = box.url("scans/1/p1.jpg")
  }

  private func putPair() throws {
    try box.putScan("1", "p1.jpg", "o1.jpg", "f1.json")
  }

  private var pair: [String?] { [box.text(page), box.text("scans/1/o1.jpg")] }

  @Test func turnsThePageWithItsOriginalAndKeepsTheFilterRecord() async throws {
    try putPair()
    try await store.rotate(page, in: session)
    #expect(pair == ["turn1-img-p1.jpg", "turn1-img-o1.jpg"])
    #expect(box.text("scans/1/f1.json") == "img-f1.json")
    #expect(box.names("scans/1") == ["f1.json", "o1.jpg", "p1.jpg"])
  }

  @Test func startsEveryTurnFromTheSameJPEGsAndRestoresThemAfterFour() async throws {
    try putPair()
    for turns in 1...3 {
      try await store.rotate(page, in: session)
      #expect(pair == ["turn\(turns)-img-p1.jpg", "turn\(turns)-img-o1.jpg"])
    }
    try await store.rotate(page, in: session)
    #expect(pair == ["img-p1.jpg", "img-o1.jpg"])
    try await store.rotate(page, in: session)
    #expect(pair == ["turn1-img-p1.jpg", "turn1-img-o1.jpg"])
  }

  @Test func turnsTheNewlyFilteredPageInTheSameSession() async throws {
    try putPair()
    try await store.rotate(page, in: session)
    #expect(await store.apply(Filter(kind: .gray, strength: 1), to: [page]) == 0)
    try await store.rotate(page, in: session)
    #expect(pair == ["turn1-gray1.0-turn1-img-o1.jpg", "turn1-turn1-img-o1.jpg"])
  }

  /// The changes are: write o1.tmp, p1.tmp and the marker, remove and move o1, remove and move p1, remove the marker.
  @Test(arguments: 0...7) func aStopAtAnyStepLeavesBothFilesAtTheSameAngle(changes: Int) async throws {
    try putPair()
    box.changesBeforeStop = changes
    await #expect(throws: InjectedFailure.self) { try await store.rotate(page, in: session) }
    box.changesBeforeStop = nil
    #expect(try box.pageNames() == ["p1.jpg"])
    #expect(pair == (changes < 3 ? ["img-p1.jpg", "img-o1.jpg"] : ["turn1-img-p1.jpg", "turn1-img-o1.jpg"]))
    #expect(box.names("scans/1") == ["f1.json", "o1.jpg", "p1.jpg"])
  }

  /// The changes are: write p1.tmp, remove and move p1.
  @Test(arguments: 0...2) func aStopNeverLosesAPageWithoutAnOriginal(changes: Int) async throws {
    try box.putScan("1", "p1.jpg")
    box.changesBeforeStop = changes
    await #expect(throws: InjectedFailure.self) { try await store.rotate(page, in: session) }
    box.changesBeforeStop = nil
    #expect(try box.pageNames() == ["p1.jpg"])
    #expect(box.text(page) == (changes < 2 ? "img-p1.jpg" : "turn1-img-p1.jpg"))
    #expect(box.names("scans/1") == ["p1.jpg"])
  }

  @Test func aTurnThatCannotBeMadeOrStagedChangesNothing() async throws {
    try putPair()
    box.processor.failTurn = { $0 == 2 }
    await #expect(throws: InjectedFailure.self) { try await store.rotate(page, in: session) }
    box.processor.failTurn = { _ in false }
    for staged in ["o1.jpg.tmp", "p1.jpg.tmp", "p1.jpg.rotate"] {
      box.failWriteTo = { $0 == staged }
      await #expect(throws: InjectedFailure.self) { try await store.rotate(page, in: session) }
    }
    #expect(pair == ["img-p1.jpg", "img-o1.jpg"])
    #expect(box.names("scans/1") == ["f1.json", "o1.jpg", "p1.jpg"])
  }

  @Test(arguments: ["o1.jpg", "p1.jpg"]) func finishesTheTurnWhenOneMoveFailsOnce(name: String) async throws {
    try putPair()
    var failed = false
    box.failMoveTo = {
      guard $0 == name, !failed else { return false }
      failed = true
      return true
    }
    try await store.rotate(page, in: session)
    #expect(failed)
    #expect(pair == ["turn1-img-p1.jpg", "turn1-img-o1.jpg"])
    #expect(box.names("scans/1") == ["f1.json", "o1.jpg", "p1.jpg"])
  }

  @Test func aRetryFinishesThePendingTurnAndTheNextOneStartsAgain() async throws {
    try putPair()
    try await store.rotate(page, in: session)
    box.failMoveTo = { $0 == "p1.jpg" }
    await #expect(throws: InjectedFailure.self) { try await store.rotate(page, in: session) }
    box.failMoveTo = { _ in false }
    try await store.rotate(page, in: session)
    #expect(pair == ["turn2-img-p1.jpg", "turn2-img-o1.jpg"])
    try await store.rotate(page, in: session)
    #expect(pair == ["turn1-turn2-img-p1.jpg", "turn1-turn2-img-o1.jpg"])
  }

  @Test func decodesEqualFilesOnlyOnce() async throws {
    try box.putScan("1", "p1.jpg")
    #expect(await store.apply(.original, to: [page]) == 0)
    try await store.rotate(page, in: session)
    #expect(box.processor.turns == 1)
    #expect(pair == ["turn1-img-p1.jpg", "turn1-img-p1.jpg"])
  }
}
