import Foundation
import Photos
import Storage

/// Where the camera, page editor, filter sheet and export open. Their buttons stay disabled until these do something.
extension AppState {
  /// Starts a new scan, or adds pages to `scan`.
  func openCamera(addingTo scan: Scan? = nil) {}

  func resumeScan() {}

  func openEditor(at page: URL, in scan: Scan) {}

  func openFilters(for pages: [URL], in scan: Scan) { filtering = PageFiltering(pages: pages, scan: scan, store: store) }

  /// Makes the PDF, then the system asks where to save it.
  func savePDF(of pages: [URL], in scan: Scan) async {
    await perform("Could not save PDF") {
      notice = nil
      pdf = PDFFile(url: try await exporter.makePDF(of: pages, in: scan, onPage: reportPages()))
    } retry: {
      Task { await self.savePDF(of: pages, in: scan) }
    }
  }

  func saveJPEGs(of pages: [URL], in scan: Scan) async {
    await perform("Could not save JPEG") {
      notice = nil
      switch try await addToPhotos(pages, in: scan) {
      case .saved: notice = .jpegsSaved
      case .denied: notice = .photosDenied
      case .partial(let remaining):
        failure = Failure(
          title: "Could not save all pages",
          message: String(localized: "Saved \(pages.count - remaining.count) of \(pages.count) pages.")
        ) {
          Task { await self.saveJPEGs(of: remaining, in: scan) }
        }
      }
    } retry: {
      Task { await self.saveJPEGs(of: pages, in: scan) }
    }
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
