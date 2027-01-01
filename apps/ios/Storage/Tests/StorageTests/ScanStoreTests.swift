import Foundation
import Testing
@testable import Storage

@StorageActor
struct ScanStoreTests {
  let box: Sandbox
  let store: ScanStore

  init() throws {
    box = try Sandbox()
    store = box.store
  }

  private func localDate(_ year: Int, _ month: Int, _ day: Int, _ hour: Int, _ minute: Int) throws -> Date {
    let parts = DateComponents(year: year, month: month, day: day, hour: hour, minute: minute)
    return try #require(Calendar(identifier: .gregorian).date(from: parts))
  }

  // MARK: Names

  @Test func namesAndTitlesUseLocalTime() throws {
    let now = try localDate(2026, 12, 22, 18, 0)
    func title(_ date: Date, name: String? = nil) -> String {
      let id = String(Int(date.timeIntervalSince1970 * 1000))
      return Scan(id: id, name: name ?? Scan.defaultName(for: date), pages: []).title(now: now)
    }
    #expect(try Scan.defaultName(for: localDate(2026, 11, 3, 9, 5)) == "Scan 2026-11-03 09.05")
    #expect(try title(localDate(2026, 12, 2, 9, 5)) == "2 Dec, 09:05")
    #expect(try title(localDate(2025, 1, 31, 23, 40)) == "31 Jan 2025, 23:40")
    #expect(try title(localDate(2026, 12, 2, 9, 5), name: "Tax receipts") == "Tax receipts")
  }

  // MARK: History

  @Test func listsNewestFirstWithPagesInNumberOrder() throws {
    #expect(try box.allScans() == [])
    try box.putScan("9", "p10.jpg", "p2.jpg", "p1.jpg", "f1.json", "o1.cleaned")
    try box.putScan("100", "p1.jpg")
    try box.putScan("101")
    try box.putScan("abc", "p1.jpg")
    try box.put("scans/stray.txt")
    #expect(try box.allScans() == [
      Scan(id: "100", name: Scan.defaultName(id: "100"), pages: [box.url("scans/100/p1.jpg")]),
      Scan(id: "9", name: Scan.defaultName(id: "9"), pages: ["p1.jpg", "p2.jpg", "p10.jpg"].map { box.url("scans/9/\($0)") }),
    ])
  }

  @Test func readsSixFoldersPerBatchAndSkipsAnUnreadableOne() throws {
    for id in 1...20 { try box.putScan("\(id)", "p1.jpg") }
    let unreadable = box.url("scans/20").path
    try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: unreadable)
    defer { try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: unreadable) }

    let reader = store.history()
    let first = try #require(try reader.nextBatch())
    #expect(box.listed == ["scans", "20", "19", "18", "17", "16", "15"])
    #expect(first.scans.map(\.id) == ["19", "18", "17", "16", "15"])

    var rest: [String] = []
    while let batch = try reader.nextBatch() { rest += batch.scans.map(\.id) }
    #expect(rest == (1...14).reversed().map(String.init))
    #expect(box.listed.count == 21)
  }

  // MARK: Rename

  @Test func renameKeepsPagesAndBlankRestoresTheDate() throws {
    try box.putScan("100", "p1.jpg", "o1.jpg", "p2.jpg")
    let before = try #require(try box.allScans().first)
    #expect(try store.rename(before, to: "  Tax receipts  ") == "Tax receipts")
    #expect(box.text("scans/100/name.json") == "\"Tax receipts\"")
    var renamed = before
    renamed.name = "Tax receipts"
    #expect(try box.allScans() == [renamed])

    #expect(try store.rename(renamed, to: "   ") == before.name)
    #expect(try box.allScans() == [before])
  }

  @Test func renameCutsAtFiftySixUTF16UnitsWithoutSplittingACharacter() throws {
    try box.putScan("100", "p1.jpg")
    let scan = try #require(try box.allScans().first)
    #expect(try store.rename(scan, to: String(repeating: "📄", count: 100)) == String(repeating: "📄", count: 28))
    #expect(try store.rename(scan, to: "a" + String(repeating: "📄", count: 100)) == "a" + String(repeating: "📄", count: 27))
    #expect(try store.rename(scan, to: String(repeating: "a", count: 55) + " b") == String(repeating: "a", count: 55))
  }

  @Test func interruptedRenameKeepsThePreviousName() throws {
    try box.putScan("100", "p1.jpg")
    let scan = try #require(try box.allScans().first)
    _ = try store.rename(scan, to: "First")
    box.failMoveTo = { $0 == "name.json" }
    #expect(throws: InjectedFailure.self) { try store.rename(scan, to: "Second") }
    #expect(try box.allScans().first?.name == "First")
    box.failMoveTo = { _ in false }
    _ = try store.rename(scan, to: "Third")
    #expect(try box.allScans().first?.name == "Third")
  }

  // MARK: Edit

  @Test func movesAndDeletionsSurviveReloadEvenWhenDeletedFilesRemain() throws {
    try box.putScan("5", "p1.jpg", "o1.jpg", "f1.json", "p2.jpg", "p3.jpg", "o3.jpg", "f3.json")
    let pages = try #require(try box.allScans().first?.pages)
    #expect(try store.edit(page: pages[2], in: "5", .move(to: 1)).pages == [pages[0], pages[2], pages[1]])
    #expect(try box.allScans().first?.pages == [pages[0], pages[2], pages[1]])
    box.failRemove = true
    #expect(try store.edit(page: pages[0], in: "5", .delete).pages == [pages[2], pages[1]])
    #expect(try box.allScans().first?.pages == [pages[2], pages[1]])
    box.failRemove = false
    #expect(try box.allScans().first?.pages == [pages[2], pages[1]])
    #expect(box.names("scans/5").filter { $0.contains("1.j") && !$0.hasPrefix("pages") } == [])
    #expect(box.text("scans/5/f3.json") == "img-f3.json")
    #expect(store.heldPhoto(for: pages[2]) == box.url("scans/5/o3.jpg"))
  }

  @Test func movesAPageSeveralPlacesAndClampsTheTarget() throws {
    try box.putScan("5", "p1.jpg", "p2.jpg", "p3.jpg", "p4.jpg")
    func move(_ name: String, to target: Int) throws { _ = try store.edit(page: box.url("scans/5/\(name)"), in: "5", .move(to: target)) }
    try move("p1.jpg", to: 2)
    #expect(try box.pageNames() == ["p2.jpg", "p3.jpg", "p1.jpg", "p4.jpg"])
    try move("p4.jpg", to: -3)
    try move("p2.jpg", to: 99)
    #expect(try box.pageNames() == ["p4.jpg", "p3.jpg", "p1.jpg", "p2.jpg"])
  }

  @Test func failedDeletionKeepsOrderAndFiles() throws {
    try box.putScan("5", "p1.jpg", "p2.jpg", "o2.jpg", "f2.json")
    let second = box.url("scans/5/p2.jpg")
    _ = try store.edit(page: second, in: "5", .move(to: 0))
    box.failMoveTo = { _ in true }
    #expect(throws: InjectedFailure.self) { try store.edit(page: second, in: "5", .delete) }
    #expect(try box.pageNames() == ["p2.jpg", "p1.jpg"])
    #expect(box.text("scans/5/o2.jpg") == "img-o2.jpg")
    box.failMoveTo = { _ in false }
    #expect(try store.edit(page: second, in: "5", .delete).pages.map(\.lastPathComponent) == ["p1.jpg"])
    // A deleted number is never used again.
    #expect(try store.nextPageNumber(in: "5") == 3)
  }

  @Test func refusesToDeleteTheLastPageOrAMissingPage() throws {
    try box.putScan("5", "p1.jpg")
    #expect { try store.edit(page: box.url("scans/5/p1.jpg"), in: "5", .delete) } throws: {
      $0.localizedDescription == "Use Delete scan to remove the last page."
    }
    #expect { try store.edit(page: box.url("scans/5/p7.jpg"), in: "5", .delete) } throws: {
      $0.localizedDescription == "This page is no longer in the scan."
    }
  }

  @Test func skipsAnIncompleteLayoutRevision() throws {
    try box.putScan("5", "p1.jpg", "p2.jpg")
    try box.put("scans/5/pages-9.json", "{\"order\":[2,1],\"removed\":[]}")
    try box.put("scans/5/pages-10.json", "{\"order\":[1")
    try box.put("scans/5/pages-11.json", "")
    #expect(try box.pageNames() == ["p2.jpg", "p1.jpg"])
  }

  // MARK: Recovery

  @Test func restoresReplacementsWhoseTargetIsGoneAndDropsTheRest() throws {
    try box.putScan("5", "p1.jpg", "p1.jpg.tmp", "p2.jpg.tmp", "o1.jpg.tmp", "o2.jpg", "o2.jpg.tmp", "p3.jpg.part", "o3.jpg.part")
    #expect(try box.pageNames() == ["p1.jpg", "p2.jpg"])
    #expect(box.names("scans/5") == ["o1.jpg", "o2.jpg", "p1.jpg", "p2.jpg"])
    #expect(box.text("scans/5/p1.jpg") == "img-p1.jpg")
    #expect(box.text("scans/5/p2.jpg") == "img-p2.jpg.tmp")
    #expect(box.text("scans/5/o1.jpg") == "img-o1.jpg.tmp")
    #expect(box.text("scans/5/o2.jpg") == "img-o2.jpg")
  }

  @Test func listsAScanWhoseLeftoverCannotBeRemoved() throws {
    try box.putScan("5", "p1.jpg", "p1.jpg.tmp", "p2.jpg.part")
    box.failRemove = true
    #expect(try box.pageNames() == ["p1.jpg"])
  }

  @Test func hidesAHalfTurnedPageUntilItsRotationIsRecovered() throws {
    try box.putScan("5", "p3.jpg", "p3.jpg.tmp", "p3.jpg.rotate", "o3.jpg", "p1.jpg", "p2.jpg")
    box.failMoveTo = { _ in true }
    let blocked = try #require(try store.history().nextBatch())
    #expect(blocked.hasPendingRotation)
    #expect(blocked.scans.first?.pages.map(\.lastPathComponent) == ["p1.jpg", "p2.jpg"])
    #expect(try store.nextPageNumber(in: "5") == 4)
    #expect { try store.edit(page: box.url("scans/5/p1.jpg"), in: "5", .move(to: 1)) } throws: {
      $0.localizedDescription == "could not recover rotation"
    }

    box.failMoveTo = { _ in false }
    let recovered = try #require(try store.history().nextBatch())
    #expect(!recovered.hasPendingRotation)
    #expect(recovered.scans.first?.pages.map(\.lastPathComponent) == ["p1.jpg", "p2.jpg", "p3.jpg"])
    #expect(box.text("scans/5/p3.jpg") == "img-p3.jpg.tmp")
    #expect(box.names("scans/5") == ["o3.jpg", "p1.jpg", "p2.jpg", "p3.jpg"])
  }

  @Test func neverRestoresADeletedPageFromItsPendingRotation() throws {
    try box.putScan("5", "p1.jpg", "p1.jpg.tmp", "p1.jpg.rotate", "o1.jpg.tmp", "p2.jpg")
    try box.put("scans/5/pages-1.json", "{\"order\":[2],\"removed\":[1]}")
    box.failRemove = true
    #expect(try box.pageNames() == ["p2.jpg"])
    #expect(box.text("scans/5/o1.jpg") == nil)
    box.failRemove = false
    #expect(try box.pageNames() == ["p2.jpg"])
    #expect(box.names("scans/5") == ["p2.jpg", "pages-1.json"])
  }

  // MARK: Page writes

  @Test func keepsTheFirstOriginalAndNeverOverwritesIt() throws {
    try box.putScan("5", "p1.jpg")
    let page = box.url("scans/5/p1.jpg")
    box.failMoveTo = { _ in true }
    #expect(throws: InjectedFailure.self) { try box.files.keepOriginal(of: page) }
    #expect(box.text("scans/5/o1.jpg") == nil)
    box.failMoveTo = { _ in false }
    #expect(try box.files.keepOriginal(of: page))
    try box.put("scans/5/p1.jpg", "cleaned")
    #expect(try !box.files.keepOriginal(of: page))
    #expect(box.text("scans/5/o1.jpg") == "img-p1.jpg")
    #expect(box.names("scans/5") == ["o1.jpg", "p1.jpg"])
  }

  @Test func aFirstCopyNeverReplacesAnExistingPage() throws {
    try box.putScan("5", "p1.jpg", "p2.jpg")
    #expect(throws: StorageError.self) { try box.files.copyNew(box.url("scans/5/p1.jpg"), to: box.url("scans/5/p2.jpg")) }
    #expect(box.text("scans/5/p2.jpg") == "img-p2.jpg")
  }

  @Test(arguments: [true, false]) func anInterruptedReplacementIsRecoveredWhole(copied: Bool) throws {
    try box.putScan("5", "p1.jpg", "o1.jpg", "p1.jpg.tmp")
    let page = box.url("scans/5/p1.jpg")
    box.failMoveTo = { _ in true }
    #expect(throws: InjectedFailure.self) {
      if copied {
        try box.files.replace(page, withCopyOf: box.url("scans/5/o1.jpg"))
      } else {
        try box.files.replace(page, with: Data("img-o1.jpg".utf8))
      }
    }
    box.failMoveTo = { _ in false }
    #expect(try box.pageNames() == ["p1.jpg"])
    #expect(box.text("scans/5/p1.jpg") == "img-o1.jpg")
    #expect(box.names("scans/5") == ["o1.jpg", "p1.jpg"])
  }

  @Test func showsTheUntouchedPhotoOnlyWhenOneIsStored() throws {
    try box.putScan("5", "p1.jpg", "p2.jpg", "o2.jpg")
    #expect(store.heldPhoto(for: box.url("scans/5/p1.jpg")) == box.url("scans/5/p1.jpg"))
    #expect(store.heldPhoto(for: box.url("scans/5/p2.jpg")) == box.url("scans/5/o2.jpg"))
    #expect(store.heldPhoto(for: box.url("photo.jpg")) == box.url("photo.jpg"))
  }

  // MARK: Delete

  @Test func deleteRemovesTheFolderAndReportsFailure() throws {
    try box.putScan("5", "p1.jpg")
    let scan = Scan(id: "5", name: "S", pages: [])
    #expect(store.scanExists(id: "5"))
    box.failRemove = true
    #expect(throws: InjectedFailure.self) { try store.delete(scan) }
    #expect(store.scan(id: "5")?.pages.count == 1)
    box.failRemove = false
    try store.delete(scan)
    #expect(!store.scanExists(id: "5"))
    #expect(store.scan(id: "5") == nil)
    try store.delete(scan)
  }
}
