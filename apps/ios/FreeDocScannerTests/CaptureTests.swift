import Foundation
import Storage
import Testing
import UIKit

@testable import FreeDocScanner

@MainActor
final class CaptureTests {
  private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
  private var documents: URL { folder.appending(path: "documents") }
  private var photos: URL { folder.appending(path: "photos") }
  private var app: AppState

  init() throws {
    let photos = folder.appending(path: "photos")
    app = Self.startApp(in: folder)
    try FileManager.default.createDirectory(at: photos, withIntermediateDirectories: true)
  }

  deinit { try? FileManager.default.removeItem(at: folder) }

  private static func startApp(in folder: URL) -> AppState {
    AppState(
      store: ScanStore(documents: folder.appending(path: "documents"), processor: EnginePageProcessor()),
      newCamera: { SavedPhotosCamera(folder: folder.appending(path: "photos")) })
  }

  @Test func theShutterWaitsForTheCropAndFinishOpensTheScan() async throws {
    try savePhotos(300, 310)
    let capture = try await openCamera()

    await capture.takePhoto()
    #expect(capture.review?.image.width == 300)
    #expect(!capture.canTakePhoto)
    await capture.acceptPage()
    #expect(capture.review == nil)
    #expect(capture.isPreparing && !capture.canTakePhoto)
    try await waitUntil { capture.canTakePhoto }

    await capture.takePhoto()
    #expect(capture.pageNumber == 2)
    // Finish also keeps the page in review.
    await app.finishCapture()
    #expect(capture.isFinishing)
    #expect(app.capture == nil)
    #expect(app.unfinishedScan == nil)
    #expect(app.scans.map(\.pages.count) == [2])
    #expect(app.path == app.scans.map { .scan($0.id) })
  }

  @Test func theEditorOfANewPageReplacesTheCamera() async throws {
    try savePhotos(300)
    let capture = try await openCamera()
    await capture.takePhoto()
    await app.finishCapture()
    // An editor that waits for the camera to close would show the scan for a moment.
    #expect(app.editing?.isNewScan == true)
  }

  @Test func keptPagesResumeIntoTheScanTheyWereFor() async throws {
    try savePhotos(300, 310)
    try put("documents/scans/1000/p1.jpg", Data("x".utf8))
    await app.load()
    var capture = try await openCamera(addingTo: app.scans[0])
    await capture.takePhoto()
    await capture.acceptPage()
    await app.closeCapture()
    #expect(app.capture == nil)

    #expect(await !app.openCamera())
    #expect(app.capture == nil)
    await app.resumeScan()
    capture = try #require(app.capture)
    await capture.processPages()
    #expect(capture.pageNumber == 3)
    await app.finishCapture()
    #expect(capture.failure == nil)
    #expect(app.scans.map(\.pages.count) == [2])
    #expect(app.path == [.scan("1000")])
  }

  @Test func aRetakeReplacesOnlyItsOwnPage() async throws {
    try savePhotos(300, 310, 320, 330)
    let capture = try await openCamera()
    for _ in 1...2 { try await takeAndAccept(capture) }

    await capture.reviewPage(at: 0)
    #expect(capture.review?.image.width == 300)
    await capture.retake()
    #expect(capture.pageNumber == 1)
    try await takeAndAccept(capture)
    #expect(try shotWidths(capture) == [320, 310])

    // Leaving the review of an accepted page must not turn the next photo into a retake.
    await capture.reviewPage(at: 1)
    await capture.cancelReplacing()
    try await takeAndAccept(capture)
    #expect(try shotWidths(capture) == [320, 310, 330])
  }

  @Test func cancelDuringTheRetakeStillReplacesThePage() async throws {
    try savePhotos(300, 310)
    let capture = try await openCamera()
    try await takeAndAccept(capture)
    await capture.reviewPage(at: 0)
    await capture.retake()

    let photo = Task { await capture.takePhoto() }
    // A wait with pauses can miss the short time that the photo takes.
    while !capture.isBusy { await Task.yield() }
    await capture.cancelReplacing()
    await photo.value
    #expect(capture.pageNumber == 1)
  }

  @Test func thePageInReviewCanBeKeptAfterAWriteError() async throws {
    try savePhotos(300, 310)
    let capture = try await openCamera()
    try await takeAndAccept(capture)
    try await waitUntil { capture.canTakePhoto }
    await capture.takePhoto()

    let draftFolder = documents.appending(path: "capture-draft")
    try setPermissions(0o500, of: draftFolder)
    await capture.acceptPage()
    #expect(capture.failure?.title == "Could not keep page")
    await app.finishCapture()
    #expect(app.capture != nil)
    try setPermissions(0o700, of: draftFolder)

    await capture.acceptPage()
    await app.finishCapture()
    #expect(app.scans.map(\.pages.count) == [2])
  }

  @Test func aFirstPhotoInReviewResumesInReviewAfterTheAppStops() async throws {
    try savePhotos(300)
    try await openCamera().takePhoto()

    let capture = try await restartAndResume()
    #expect(capture.review?.image.width == 300)
    #expect(capture.draft.pages.isEmpty)
    await app.finishCapture()
    #expect(app.scans.map(\.pages.count) == [1])
  }

  @Test func aRetakeInReviewResumesForItsPageOfTheAddedPages() async throws {
    try savePhotos(300, 310, 320)
    try put("documents/scans/1000/p1.jpg", Data("x".utf8))
    await app.load()
    var capture = try await openCamera(addingTo: app.scans[0])
    for _ in 1...2 { try await takeAndAccept(capture) }
    await capture.reviewPage(at: 0)
    await capture.retake()
    await capture.takePhoto()

    capture = try await restartAndResume()
    #expect(capture.review?.image.width == 320)
    #expect(capture.pageNumber == 2)
    await capture.acceptPage()
    #expect(try shotWidths(capture) == [320, 310])
    await app.finishCapture()
    #expect(app.path == [.scan("1000")])
    #expect(app.scans.map(\.pages.count) == [3])
  }

  @Test func aRejectedPhotoLeavesNoUnfinishedScan() async throws {
    try savePhotos(300)
    let capture = try await openCamera()
    await capture.takePhoto()
    await capture.retake()
    await app.closeCapture()
    #expect(app.unfinishedScan == nil)
  }

  @Test func changedCornersOfAnAcceptedPageAreKept() async throws {
    try savePhotos(300)
    let capture = try await openCamera()
    try await takeAndAccept(capture)
    let corners = [Point(x: 10, y: 20), Point(x: 210, y: 20), Point(x: 210, y: 320), Point(x: 10, y: 320)]

    await capture.reviewPage(at: 0)
    capture.setCorners(corners)
    await capture.acceptPage()
    await capture.reviewPage(at: 0)
    #expect(capture.review?.corners == corners)
  }

  @Test func finishNamesAFailedPageAndARetakeRepairsIt() async throws {
    try savePhotos(300)
    try putDraft(shot: Data("not a photo".utf8))
    await app.resumeScan()
    let capture = try #require(app.capture)
    await capture.startCamera()

    await app.finishCapture()
    #expect(app.capture != nil)
    #expect(capture.failure?.message == "Could not prepare page 1.")
    #expect(!capture.isFinishing)
    #expect(capture.queueStatus.failedPages == [1])

    await capture.reviewPage(at: 0)
    #expect(capture.review == nil)
    #expect(capture.pageNumber == 1)
    try await takeAndAccept(capture)
    await app.finishCapture()
    #expect(app.scans.map(\.pages.count) == [1])
  }

  @Test func aStartedSaveResumesWithoutTheCamera() async throws {
    try putDraft(shot: photo(width: 300), isFinalizing: true)
    await app.resumeScan()
    let capture = try #require(app.capture)

    await capture.startCamera()
    #expect(capture.cameraStatus == .opening)
    #expect(!capture.canChangePages)
    #expect(capture.isFinishing)
    await app.finishCapture()
    #expect(app.scans.map(\.pages.count) == [1])
    // The scan can show these files before the save ends, and the save still filters them.
    #expect(app.version(of: app.scans[0].pages[0]) > 0)
  }

  @Test func aResumedSaveThatFailsShowsTheCameraScreenAgain() async throws {
    try putDraft(shot: Data("not a photo".utf8), isFinalizing: true)
    await app.resumeScan()
    let capture = try #require(app.capture)
    #expect(capture.isFinishing)

    await app.finishCapture()
    #expect(capture.failure != nil)
    #expect(!capture.isFinishing)
  }

  @Test func keepShowsThePagesThatAFailedFinishHasSaved() async throws {
    try savePhotos(300)
    try put("documents/scans/1000/p1.jpg", Data("x".utf8))
    await app.load()
    let capture = try await openCamera(addingTo: app.scans[0])
    await capture.takePhoto()
    await capture.acceptPage()

    try put("documents/scans/1000/p2.jpg", Data("x".utf8))
    await app.closeCapture()
    #expect(app.scans.map(\.pages.count) == [2])
  }

  @Test func aPageNoLongerWaitsForItsRetakeOnceSavingHasStarted() async throws {
    try savePhotos(300)
    try put("documents/scans/1000/p1.jpg", Data("x".utf8))
    await app.load()
    let capture = try await openCamera(addingTo: app.scans[0])
    try await takeAndAccept(capture)
    await capture.reviewPage(at: 0)
    await capture.retake()
    #expect(capture.replacing == 0)

    // A page that is no picture stops the save at its filter.
    try put("documents/scans/1000/p2.jpg", Data("x".utf8))
    await app.finishCapture()
    #expect(capture.failure != nil)
    #expect(!capture.canChangePages)
    #expect(capture.replacing == nil)
  }

  @Test func discardedPagesAreGone() async throws {
    try savePhotos(300)
    let capture = try await openCamera()
    await capture.takePhoto()
    await capture.acceptPage()

    await app.discardCapture()
    #expect(app.capture == nil)
    #expect(app.unfinishedScan == nil)
    #expect(app.scans.isEmpty)
  }

  private func openCamera(addingTo scan: Scan? = nil) async throws -> Capture {
    #expect(await app.openCamera(addingTo: scan))
    let capture = try #require(app.capture)
    await capture.startCamera()
    return capture
  }

  /// Opens the files of a stopped app in a new one.
  private func restartAndResume() async throws -> Capture {
    app = Self.startApp(in: folder)
    await app.load()
    await app.resumeScan()
    return try #require(app.capture)
  }

  private func takeAndAccept(_ capture: Capture) async throws {
    try await waitUntil { capture.canTakePhoto }
    await capture.takePhoto()
    await capture.acceptPage()
    try await waitUntil { !capture.isPreparing }
  }

  private func waitUntil(_ condition: () -> Bool) async throws {
    for _ in 1...500 {
      if condition() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("Timed out")
    throw CancellationError()
  }

  /// The width tells the photos apart.
  private func shotWidths(_ capture: Capture) throws -> [Int] {
    try capture.draft.pages.map { Int(try #require(UIImage(contentsOfFile: $0.shot.path)).size.width) }
  }

  private func savePhotos(_ widths: Int...) throws {
    for (index, width) in widths.enumerated() { try put("photos/\(index + 1).jpg", photo(width: width)) }
  }

  /// A white page on a dark desk.
  private func photo(width: Int) -> Data {
    let size = CGSize(width: width, height: 400)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.9) {
      UIColor.darkGray.setFill()
      $0.fill(CGRect(origin: .zero, size: size))
      UIColor.white.setFill()
      $0.fill(CGRect(x: 40, y: 50, width: 200, height: 290))
    }
  }

  private func putDraft(shot: Data, isFinalizing: Bool = false) throws {
    try put("documents/capture-draft/1-1-shot.jpg", shot)
    try put(
      "documents/capture-draft/1.json",
      Data(
        """
        {"revision":1,"scanId":"1000","first":1,"added":false,"finalizing":\(isFinalizing),
         "filter":{"kind":"clean","strength":1},
         "pages":[{"shot":"file:///1-1-shot.jpg","output":"file:///1-1-p1.jpg",
                   "corners":[{"x":40,"y":50},{"x":240,"y":50},{"x":240,"y":340},{"x":40,"y":340}]}]}
        """.utf8))
  }

  private func setPermissions(_ permissions: Int, of folder: URL) throws {
    try FileManager.default.setAttributes([.posixPermissions: permissions], ofItemAtPath: folder.path)
  }

  private func put(_ path: String, _ data: Data) throws {
    let url = folder.appending(path: path)
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try data.write(to: url)
  }
}
