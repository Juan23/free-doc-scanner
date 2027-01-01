import Foundation
import Storage

/// Where the camera, page editor, filter sheet and export open. Their buttons stay disabled until these do something.
extension AppState {
  /// Starts a new scan, or adds pages to `scan`.
  func openCamera(addingTo scan: Scan? = nil) {}

  func resumeScan() {}

  func openEditor(at page: URL, in scan: Scan) {}

  func openFilters(for pages: [URL], in scan: Scan) {}

  func savePDF(of pages: [URL], in scan: Scan) {}

  func saveJPEGs(of pages: [URL], in scan: Scan) {}
}
