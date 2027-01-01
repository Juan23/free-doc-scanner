import Foundation
import Testing
@testable import Storage

/// The exact file names and JSON text that the Expo app leaves on a phone.
@StorageActor
struct ExpoDataTests {
  let box: Sandbox
  let store: ScanStore
  let oldDraftFolder = "file:///var/mobile/Containers/Data/Application/0A1B2C3D-0000-4000-8000-000000000001/Documents/capture-draft"

  init() throws {
    box = try Sandbox()
    store = box.store
  }

  private func putEditedScan() throws {
    try box.putScan("1795000000000", "p1.jpg", "o1.jpg", "p2.jpg", "o2.jpg", "p4.jpg", "o5.jpg", "p5.jpg")
    try box.put("scans/1795000000000/f1.json", #"{"kind":"clean","strength":1}"#)
    try box.put("scans/1795000000000/f2.json", #"{"kind":"gray","strength":1.35}"#)
    try box.put("scans/1795000000000/f5.json", #"{"kind":"original","strength":1}"#)
    try box.put("scans/1795000000000/name.json", #""Café \"receipts\" 📄 / May""#)
    try box.put("scans/1795000000000/name.previous.json", #""Old name""#)
    try box.put("scans/1795000000000/pages-4.json", #"{"order":[4,1,2],"removed":[3]}"#)
  }

  private func putUnfinishedDraft() throws {
    try box.put("capture-draft/1-1795000100000-shot.jpg", "first")
    try box.put("capture-draft/1-1795000100000-p1.jpg", "clean-first")
    try box.put("capture-draft/1-1795000100000-o1.jpg", "crop-first")
    try box.put("capture-draft/1-1795000100000-f1.json", #"{"kind":"clean","strength":1}"#)
    try box.put("capture-draft/2-1795000200000-shot.jpg", "second")
    try box.put("capture-draft/2-1795000200000-p1.jpg.part", "cro")
    try box.put("capture-draft/3.part", #"{"revision":3"#)
    try box.put("capture-draft/2.json", """
      {"revision":2,"scanId":"1795000000000","first":6,"firstPosition":5,"added":true,"pages":[\
      {"shot":"\(oldDraftFolder)/1-1795000100000-shot.jpg","corners":[{"x":0,"y":0},{"x":3024,"y":0},{"x":3024,"y":4032},{"x":0,"y":4032}],"output":"\(oldDraftFolder)/1-1795000100000-p1.jpg"},\
      {"shot":"\(oldDraftFolder)/2-1795000200000-shot.jpg","corners":[{"x":101.25,"y":88},{"x":2900.5,"y":90},{"x":2890,"y":3900},{"x":95,"y":3895.75}],"output":"\(oldDraftFolder)/2-1795000200000-p1.jpg"}\
      ],"filter":{"kind":"clean","strength":1}}
      """)
  }

  @Test func opensAnEditedScanAndFinishesADraftFromTheOldContainer() async throws {
    try putEditedScan()
    try putUnfinishedDraft()
    try box.put("filter", #"{"kind":"gray","strength":0}"#)

    let scan = try #require(try box.allScans().first)
    #expect(scan.name == "Café \"receipts\" 📄 / May")
    #expect(scan.pages.map(\.lastPathComponent) == ["p4.jpg", "p1.jpg", "p2.jpg", "p5.jpg"])
    #expect(scan.pages.map { store.filter(of: $0) } == [nil, .normal, Filter(kind: .gray, strength: 1.35), .original])
    #expect(scan.pages.map { store.heldPhoto(for: $0).lastPathComponent } == ["p4.jpg", "o1.jpg", "o2.jpg", "o5.jpg"])
    #expect(store.defaultFilter() == Filter(kind: .gray, strength: 0))

    let capture = try #require(try store.savedDraft())
    #expect(capture.draft.pages.map(\.shot) == ["1-1795000100000-shot.jpg", "2-1795000200000-shot.jpg"].map { box.url("capture-draft/\($0)") })
    #expect(capture.draft.pages[1].corners[0] == Point(x: 101.25, y: 88))
    #expect(capture.draft.position(ofPageAt: 1) == 6)
    let queue = DraftQueue(capture)
    #expect(queue.status.pending == 1)
    await queue.start().value
    let finished = try await capture.finish()
    #expect(finished.pages.map(\.lastPathComponent) == ["p4.jpg", "p1.jpg", "p2.jpg", "p5.jpg", "p6.jpg", "p7.jpg"])
    #expect(finished.pages.suffix(2).map { box.text($0) } == ["clean-first", "clean1.0-crop-second"])
    #expect(box.text("scans/1795000000000/o6.jpg") == "crop-first")
  }

  @Test func opensADraftFromAVersionWithoutFirstPosition() throws {
    try box.put("capture-draft/1-5-shot.jpg")
    try box.put("capture-draft/1.json", """
      {"revision":1.0,"scanId":"5","first":3,"added":true,"pages":[{"shot":"\(oldDraftFolder)/1-5-shot.jpg","corners":[],\
      "output":"\(oldDraftFolder)/1-5-p1.jpg"}],"filter":{"kind":"gray","strength":2.0},"finalizing":true}
      """)
    let draft = try #require(try store.savedDraft()).draft
    #expect(draft.isFinalizing)
    #expect(draft.position(ofPageAt: 0) == 3)
    #expect(draft.filter == Filter(kind: .gray, strength: 2))
  }

  @Test func writesTheSameJSONThatExpoReads() throws {
    try box.putScan("5", "p1.jpg", "p2.jpg", "p3.jpg")
    _ = try store.edit(page: box.url("scans/5/p2.jpg"), in: "5", .delete)
    #expect(box.text("scans/5/pages-1.json") == #"{"order":[1,3],"removed":[2]}"#)
    try store.setDefaultFilter(.normal)
    #expect(box.text("filter") == #"{"kind":"clean","strength":1}"#)

    try box.put("camera.jpg")
    let capture = try store.newDraft(addingTo: store.scan(id: "5"))
    let page = try capture.accept(photo: box.url("camera.jpg"), corners: [Point(x: 1, y: 2.5)])
    #expect(box.text("capture-draft/1.json") == """
      {"added":true,"filter":{"kind":"clean","strength":1},"first":4,"firstPosition":3,"pages":[{"corners":[{"x":1,"y":2.5}],\
      "output":"\(page.output.absoluteString)","shot":"\(page.shot.absoluteString)"}],"revision":1,"scanId":"5"}
      """)
    #expect(page.shot.absoluteString.hasPrefix("file:///"))
    #expect(page.shot.lastPathComponent.wholeMatch(of: /1-[0-9]{13}-shot\.jpg/) != nil)
    #expect(page.output.lastPathComponent == page.shot.lastPathComponent.replacing("-shot", with: "-p1"))
  }

  /// JavaScript's trim removes U+FEFF and keeps U+200B and U+0085. Foundation does the opposite.
  @Test(arguments: [("\u{FEFF}", nil), ("\u{200B}", "\u{200B}"), ("\u{FEFF} A\u{200B} ", "A\u{200B}"), ("\u{2028}\u{3000}\t", nil), ("\u{85}", "\u{85}")] as [(String, String?)])
  func blankNamesAreTheOnesJavaScriptTrimsToNothing(typed: String, stored: String?) throws {
    try box.putScan("5", "p1.jpg")
    try box.put("scans/5/name.json", "\"\(typed)\"")
    let scan = try #require(store.scan(id: "5"))
    let date = Scan.defaultName(id: "5")
    #expect(scan.name == (stored == nil ? date : typed))
    #expect(try store.rename(scan, to: typed) == stored ?? date)
    #expect(store.scan(id: "5")?.name == stored ?? date)
  }

  @Test func writesEachPageFailureInTheAppsWords() {
    #expect(failureMessage(.prepare, pages: [2]) == "Could not prepare page 2.")
    #expect(failureMessage(.filter, pages: [1, 3]) == "Could not filter pages 1, 3.")
    #expect(failureMessage(.save, pages: []) == nil)
  }
}
