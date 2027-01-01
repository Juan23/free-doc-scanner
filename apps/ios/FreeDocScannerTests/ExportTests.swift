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
    let photos = PhotoLibrary(requestAddAccess: { true }, add: { page, _ in try await self.add(page.lastPathComponent) })
    let processor = EnginePageProcessor()
    let app = AppState(
      store: ScanStore(documents: .temporaryDirectory, processor: processor),
      exporter: Exporter(folder: .temporaryDirectory, processor: processor, photos: photos))

    await app.saveJPEGs(of: scan.pages, in: scan)
    #expect(inPhotos == ["p1.jpg"])
    #expect(app.notice == nil)
    let retry = try #require(app.failure?.retry)

    brokenPage = nil
    retry()
    while app.notice == nil { await Task.yield() }
    #expect(inPhotos == ["p1.jpg", "p2.jpg", "p3.jpg"])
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

  private func add(_ page: String) throws {
    if page == brokenPage { throw CocoaError(.fileReadUnknown) }
    inPhotos.append(page)
  }
}
