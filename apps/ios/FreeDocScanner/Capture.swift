import Foundation
import Observation
import Storage
import SwiftUI

/// The open camera and its draft, from the first photo to the saved scan.
@MainActor @Observable
final class Capture: Identifiable {
  enum CameraStatus: Equatable { case opening, ready, refused, failed(CameraError) }
  enum Stage { case takingPhoto, findingCorners }
  enum Progress { case preparing, saving(page: Int, of: Int) }

  struct Failure: Equatable {
    let title: LocalizedStringResource
    let message: String
    var canRetryFinish = false
  }

  private struct FailedPagesError: LocalizedError {
    let errorDescription: String?
  }

  let camera: any Camera
  private(set) var draft: Draft
  private(set) var cameraStatus = CameraStatus.opening
  private(set) var isTorchOn = false
  /// For the shutter, and for a save of the finished scan.
  var hasSound = false

  /// The photo in corner review. Nil while the camera shows.
  private(set) var review: CornerReview?
  /// The index of the accepted page that the next accepted photo replaces.
  private(set) var replacing: Int?
  private(set) var queueStatus: DraftQueue.Status

  private(set) var stage: Stage?
  private(set) var progress: Progress?
  private(set) var isBusy = false
  /// True from Finish to the saved scan, or to a problem. The live picture stays away.
  private(set) var isFinishing: Bool
  var failure: Failure?

  private let capture: CaptureDraft
  private let queue: DraftQueue
  private var reviewedFile: URL?

  init(_ capture: CaptureDraft, camera: any Camera) async {
    self.capture = capture
    self.camera = camera
    let savedDraft = await capture.draft
    draft = savedDraft
    // A resumed save runs at once, and the camera screen shows before it starts.
    isFinishing = savedDraft.isFinalizing
    queue = await DraftQueue(capture)
    queueStatus = await queue.status
    camera.onProblem = { [weak self] in self?.cameraChanged($0) }
  }

  /// Once saving has started, the pages cannot change.
  var canChangePages: Bool { !draft.isFinalizing }

  /// One full-size photo is in memory at a time, so the next one waits for the crop of the last.
  var isPreparing: Bool { queueStatus.pending > 0 }

  var canTakePhoto: Bool {
    cameraStatus == .ready && !isBusy && !isPreparing && review == nil && canChangePages
  }

  /// The page number of the photo in review, or of the next photo.
  var pageNumber: Int { draft.position(ofPageAt: replacing ?? draft.pages.count) }

  func startCamera() async {
    guard canChangePages else { return }
    cameraStatus = .opening
    guard await camera.requestPermission() else { return cameraStatus = .refused }
    do {
      try await camera.start()
      cameraChanged(nil)
    } catch {
      // The screen closed while the camera started.
      if Task.isCancelled { return camera.stop() }
      cameraStatus = .failed(error as? CameraError ?? .failed)
    }
  }

  func setTorch(on: Bool) async {
    isTorchOn = on
    do {
      try await camera.setTorch(on: on)
    } catch {
      isTorchOn = false
      failure = Failure(title: "Could not use torch", message: error.localizedDescription)
    }
  }

  func takePhoto() async {
    guard canTakePhoto else { return }
    await perform("Could not take photo") {
      stage = .takingPhoto
      defer { stage = nil }
      let photo = try await camera.takePhoto(shutterSound: hasSound)
      stage = .findingCorners
      let shot = try await capture.keepForReview(photo: photo, replacing: replacing)
      draft = await capture.draft
      do {
        await show(try await reviewPhoto(at: shot), of: shot)
      } catch {
        await rejectReview()
        throw error
      }
    }
  }

  /// Opens the photo that was in corner review when the app stopped.
  func resumeReview() async {
    guard let kept = draft.review else { return }
    await perform("Could not open page") {
      // Set first, so that a page whose photo does not open can still be retaken.
      replacing = kept.replacing
      await show(try await reviewPhoto(at: kept.shot), of: kept.shot)
    }
  }

  /// Opens an accepted page in corner review, where its next accepted photo or corners replace it.
  func reviewPage(at index: Int) async {
    await perform("Could not open page") {
      await queue.pause()
      let page = draft.pages[index]
      // Set first, so that a page whose photo does not open can still be retaken.
      replacing = index
      do {
        var photo = try await reviewPhoto(at: page.shot)
        photo.corners = page.corners
        await show(photo, of: page.shot)
      } catch {
        await processPages()
        throw error
      }
    }
  }

  func setCorners(_ corners: [Point]) { review?.corners = corners }

  /// Goes back to the camera for another photo of the same page.
  func retake() async {
    guard !isBusy else { return }
    isBusy = true
    defer { isBusy = false }
    await closeReview()
    await processPages()
  }

  /// Leaves the accepted page as it was.
  func cancelReplacing() async {
    guard !isBusy else { return }
    replacing = nil
    await retake()
  }

  /// Returns false when the page could not be kept, which leaves its review open.
  @discardableResult
  func acceptPage() async -> Bool {
    // A constant with the whole review would hold the photo's pixels during the crop.
    guard let corners = review?.corners, let photo = review?.photo, let file = reviewedFile else { return false }
    return await perform("Could not keep page") {
      let page = try await capture.accept(photo: file, corners: corners, replacing: replacing)
      draft = await capture.draft
      replacing = nil
      await closeReview()
      await queue.enqueue(page, reviewed: photo)
      queueStatus = await queue.status
      await processPages()
    }
  }

  /// Nil when something failed. The draft stays, so finish can run again.
  func finish() async -> Scan? {
    guard !isBusy else { return nil }
    isFinishing = true
    let scan = await saveScan()
    isFinishing = scan != nil
    return scan
  }

  private func saveScan() async -> Scan? {
    if review != nil {
      // Review turned the torch off. Leaving review would light it again.
      isTorchOn = false
      guard await acceptPage() else { return nil }
    }
    var scan: Scan?
    await perform("Could not save pages", canRetryFinish: true) {
      progress = .preparing
      defer { progress = nil }
      await queue.retry().value
      queueStatus = await queue.status
      if let message = failureMessage(.prepare, pages: queueStatus.failedPages) {
        throw FailedPagesError(errorDescription: message)
      }
      do {
        scan = try await capture.finish { page, total in
          Task { @MainActor in
            if self.progress != nil { self.progress = .saving(page: page, of: total) }
          }
        }
      } catch {
        draft = await capture.draft
        if !canChangePages {
          replacing = nil
          camera.stop()
        }
        throw error
      }
    }
    return scan
  }

  /// Returns false when the pages could not be deleted.
  func discard(from store: ScanStore) async -> Bool {
    await perform("Could not discard scan") {
      await queue.pause()
      try await store.discardDraft()
    }
  }

  /// Returns when the draft's files no longer change.
  func pause() async { await queue.pause() }

  /// Returns when the work has started, so that a later pause stops it.
  func processPages() async {
    // The photo in review is the one full-size photo in memory.
    guard review == nil else { return }
    let run = await queue.start()
    Task {
      await run.value
      queueStatus = await queue.status
    }
  }

  private func show(_ photo: CornerReview, of file: URL) async {
    review = photo
    reviewedFile = file
    if isTorchOn { try? await camera.setTorch(on: false) }
  }

  private func closeReview() async {
    let file = reviewedFile
    review = nil
    reviewedFile = nil
    if let file, file == draft.review?.shot { await rejectReview() }
    if isTorchOn { try? await camera.setTorch(on: true) }
  }

  private func rejectReview() async {
    try? await capture.rejectReview()
    draft = await capture.draft
  }

  private func cameraChanged(_ problem: CameraError?) {
    cameraStatus = problem.map { .failed($0) } ?? .ready
    // An interruption turns the torch off.
    if problem != nil { isTorchOn = false }
  }

  /// Does nothing while other work runs, so a double tap acts once. Returns false then, and after a failure.
  @discardableResult
  private func perform(
    _ failureTitle: LocalizedStringResource, canRetryFinish: Bool = false, _ work: () async throws -> Void
  ) async -> Bool {
    guard !isBusy else { return false }
    isBusy = true
    defer { isBusy = false }
    do {
      try await work()
      return true
    } catch {
      failure = Failure(title: failureTitle, message: error.localizedDescription, canRetryFinish: canRetryFinish)
      return false
    }
  }
}
