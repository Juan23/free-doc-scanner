import Foundation
import Storage
import UIKit

/// Where the camera, page editor, filter sheet and export open. The buttons of the empty ones stay disabled.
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
      capture = await Capture(draft, camera: newCamera())
    }
  }

  /// Does nothing when a page failed. The capture then shows why.
  func finishCapture() async {
    guard let capture, let scan = await capture.finish() else { return }
    UINotificationFeedbackGenerator().notificationOccurred(.success)
    update(scan.id, to: scan)
    path = [.scan(scan.id)]
    self.capture = nil
    await readUnfinishedScan()
    if !capture.draft.added, scan.pages.count == 1 { openEditor(at: scan.pages[0], in: scan, isNewScan: true) }
  }

  func discardCapture() async {
    guard let capture, await capture.discard(from: store) else { return }
    // A save that failed partway can have added pages already.
    if let scan = await store.scan(id: capture.draft.scanID) { update(scan.id, to: scan) }
    await closeCapture()
  }

  /// Accepted pages stay as the unfinished scan.
  func closeCapture() async {
    await capture?.pause()
    await readUnfinishedScan()
    capture = nil
  }

  func openEditor(at page: URL, in scan: Scan, isNewScan: Bool = false) {
    guard !isBusy else { return }
    editing = PageEditing(at: page, in: scan, isNewScan: isNewScan, app: self)
  }

  func openFilters(for pages: [URL], in scan: Scan) {}

  func savePDF(of pages: [URL], in scan: Scan) {}

  func saveJPEGs(of pages: [URL], in scan: Scan) {}
}
