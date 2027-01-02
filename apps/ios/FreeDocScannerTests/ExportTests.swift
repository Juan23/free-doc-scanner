import Foundation
import Testing

@testable import FreeDocScanner
@testable import Storage

@MainActor
final class ExportTests {
  private let scan = Scan(id: "1000", name: "Tax", pages: (1...3).map { URL(filePath: "/scans/1000/p\($0).jpg") })
  private var inPhotos: [String] = []
  private var brokenPage: String? = "p2.jpg"

  @Test func aRetryAfterAPartialSaveAddsNoPageTwice() async throws {
    let app = appWithOpenScan()
    await app.saveJPEGs(of: scan.pages, in: scan)
    #expect(inPhotos == ["p1.jpg"])
    #expect(app.notice == nil)
    #expect(app.picked == Set(scan.pages[1...]))
    let retry = try #require(app.failure?.retry)

    brokenPage = nil
    retry()
    while app.notice == nil { await Task.yield() }
    #expect(inPhotos == ["p1.jpg", "p2.jpg", "p3.jpg"])
    #expect(app.picked == nil)
    #expect(app.notice == .jpegsSaved)
  }

  @Test func aRetryThatFailsAgainPicksOnlyThePagesNotInPhotos() async throws {
    let app = appWithOpenScan()
    await app.saveJPEGs(of: scan.pages, in: scan)

    try retry(in: app)
    // The user can leave Select mode while the pages save.
    app.picked = nil
    while app.failure == nil { await Task.yield() }
    #expect(app.picked == Set(scan.pages[1...]))

    brokenPage = "p3.jpg"
    try retry(in: app)
    while app.failure == nil { await Task.yield() }
    #expect(app.picked == [scan.pages[2]])
    #expect(inPhotos == ["p1.jpg", "p2.jpg"])
  }

  @Test func aSelectionStaysInItsScan() async {
    let app = appWithOpenScan()
    await app.saveJPEGs(of: scan.pages, in: scan)
    app.path = []
    #expect(app.picked == nil)

    // The user can open another scan while the pages save.
    app.path = [.scan("2000")]
    await app.saveJPEGs(of: scan.pages, in: scan)
    #expect(app.picked == nil)
  }

  @Test func aSaveSoundsOnlyForTheScanOfACaptureWithSound() {
    var sounds = 0
    let app = AppState(
      store: ScanStore(documents: .temporaryDirectory, processor: EnginePageProcessor()), playSavedSound: { sounds += 1 })
    app.confirmSave(.pdfSaved)
    #expect(sounds == 0)

    app.path = [.scan("1000")]
    app.hasSavedSound = true
    app.confirmSave(.pdfSaved)
    app.confirmSave(.jpegsSaved)
    #expect(sounds == 2)

    app.path = []
    app.path = [.scan("1000")]
    app.confirmSave(.pdfSaved)
    #expect(sounds == 2)
  }

  private func appWithOpenScan() -> AppState {
    let photos = PhotoLibrary(requestAddAccess: { true }, add: { page, _ in try await self.add(page.lastPathComponent) })
    let processor = EnginePageProcessor()
    let app = AppState(
      store: ScanStore(documents: .temporaryDirectory, processor: processor),
      exporter: Exporter(folder: .temporaryDirectory, processor: processor, photos: photos))
    app.path = [.scan(scan.id)]
    return app
  }

  private func retry(in app: AppState) throws {
    let retry = try #require(app.failure?.retry)
    app.failure = nil
    retry()
  }

  private func add(_ page: String) throws {
    if page == brokenPage { throw CocoaError(.fileReadUnknown) }
    inPhotos.append(page)
  }
}
