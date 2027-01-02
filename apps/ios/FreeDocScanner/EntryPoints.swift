import Foundation
import Photos
import Storage
import SwiftUI
import UIKit

/// Where the camera, page editor, filter sheet and export open.
extension AppState {
  /// Starts a new scan, or adds pages to `scan`. Returns false when an unfinished scan must be resumed or discarded first.
  func openCamera(addingTo scan: Scan? = nil) async -> Bool {
    await readUnfinishedScan()
    guard unfinishedScan == nil else { return false }
    await openCapture("Could not open camera") { try await self.store.newDraft(addingTo: scan) }
    return true
  }

  func resumeScan() async {
    await openCapture("Could not resume scan") { try await self.store.savedDraft() }
  }

  private func openCapture(
    _ failureTitle: LocalizedStringResource, _ draft: () async throws -> CaptureDraft?
  ) async {
    await perform(failureTitle) {
      guard capture == nil, let draft = try await draft() else { return }
      let opened = await Capture(draft, camera: newCamera())
      // First, so that the camera does not show before the photo in review.
      await opened.resumeReview()
      capture = opened
    }
  }

  /// Does nothing when a page failed. The capture then shows why.
  func finishCapture() async {
    guard let capture, let scan = await capture.finish() else { return }
    UINotificationFeedbackGenerator().notificationOccurred(.success)
    update(scan.id, to: scan)
    // After an earlier try that failed partway, the app can hold unfiltered pictures of these pages.
    scan.pages.forEach(pageChanged)
    // The camera covers the scan, which must not slide in behind it.
    var atOnce = Transaction()
    atOnce.disablesAnimations = true
    withTransaction(atOnce) { path = [.scan(scan.id)] }
    hasSavedSound = capture.hasSound
    if !capture.draft.added, scan.pages.count == 1 { openEditor(at: scan.pages[0], in: scan, isNewScan: true) }
    self.capture = nil
    await readUnfinishedScan()
  }

  func discardCapture() async {
    guard let capture, await capture.discard(from: store) else { return }
    await closeCapture()
  }

  /// Accepted pages stay as the unfinished scan.
  func closeCapture() async {
    guard let capture else { return }
    await capture.pause()
    // A save that failed partway can have added pages already.
    if let scan = await store.scan(id: capture.draft.scanID) { update(scan.id, to: scan) }
    await readUnfinishedScan()
    self.capture = nil
  }

  /// Opens what waited for the full-screen cover to leave the screen. iOS can drop a dialog that opens before that.
  func coverClosed() {
    let next = onCoverClosed
    onCoverClosed = nil
    next?()
  }

  func openEditor(at page: URL, in scan: Scan, isNewScan: Bool = false) {
    guard !isBusy else { return }
    notice = nil
    editing = PageEditing(at: page, in: scan, isNewScan: isNewScan, app: self)
  }

  func openFilters(for pages: [URL], in scan: Scan) {
    notice = nil
    filtering = PageFiltering(pages: pages, scan: scan, store: store)
  }

  /// Makes the PDF, then the system asks where to save it.
  func savePDF(of pages: [URL], in scan: Scan) async {
    await perform("Could not save PDF") {
      pdf = PDFFile(url: try await exporter.makePDF(of: pages, in: scan, onPage: reportPages()))
    } retry: {
      Task { await self.savePDF(of: pages, in: scan) }
    }
  }

  /// `isRest` is true when the other pages are in Photos already.
  func saveJPEGs(of pages: [URL], in scan: Scan, isRest: Bool = false) async {
    await perform("Could not save JPEG") {
      let result: PhotosResult
      do {
        result = try await addToPhotos(pages, in: scan)
      } catch {
        if isRest { pick(pages, in: scan) }
        throw error
      }
      switch result {
      case .saved:
        if isRest { pick(nil, in: scan) }
        confirmSave(.jpegsSaved)
      case .denied: notice = .photosDenied
      case .partial(let remaining):
        pick(remaining, in: scan)
        failure = Failure(
          title: "Could not save all pages",
          message: String(localized: "Saved \(pages.count - remaining.count) of \(pages.count) pages.")
        ) {
          Task { await self.saveJPEGs(of: remaining, in: scan, isRest: true) }
        }
      }
    } retry: {
      Task { await self.saveJPEGs(of: pages, in: scan, isRest: isRest) }
    }
  }

  private func pick(_ pages: [URL]?, in scan: Scan) {
    // The user can leave the scan while the pages save.
    guard path.first == .scan(scan.id) else { return }
    picked = pages.map(Set.init)
  }

  private func addToPhotos(_ pages: [URL], in scan: Scan) async throws -> PhotosResult {
    do {
      return try await exporter.saveJPEGs(of: pages, in: scan, onPage: reportPages())
    } catch is PHPhotosError {
      // Photos describes its errors with a number only. It throws for the first page, and a later one gives `partial`.
      let position = scan.pages.firstIndex(of: pages[0]) ?? 0
      throw RefusedPageError(number: position + 1)
    }
  }
}

private struct RefusedPageError: LocalizedError {
  let number: Int
  var errorDescription: String? { String(localized: "Photos did not accept page \(number).") }
}
