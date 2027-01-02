import Foundation

public enum PhotosResult: Equatable, Sendable {
  case saved
  /// The user does not let the app add to Photos.
  case denied
  /// The pages before these are in Photos, so a retry takes only these.
  case partial(remaining: [URL])
}

/// Makes the files that leave the app.
@StorageActor
public final class Exporter {
  private let folder: URL
  private let processor: any PageProcessor
  private let photos: PhotoLibrary
  private let files = FileOperations()

  public nonisolated convenience init(processor: any PageProcessor) {
    self.init(folder: .temporaryDirectory.folder("exports"), processor: processor, photos: PhotoLibrary())
  }

  nonisolated init(folder: URL, processor: any PageProcessor, photos: PhotoLibrary) {
    self.folder = folder
    self.processor = processor
    self.photos = photos
  }

  /// Returns a temporary file with the scan's name. Call `removeFiles` once it is saved or the user cancels.
  public func makePDF(
    of pages: [URL],
    in scan: Scan,
    onPage: @Sendable (_ page: Int, _ total: Int) -> Void = { _, _ in }
  ) async throws -> URL {
    try files.createFolder(folder)
    let url = folder.file("\(scan.exportName).pdf")
    do {
      try files.write(Data(), url)
      var pdf = try PDFWriter(FileHandle(forWritingTo: url))
      for (index, page) in pages.enumerated() {
        onPage(index + 1, pages.count)
        try await add(page, to: &pdf)
      }
      try pdf.finish()
    } catch {
      try? files.remove(url)
      throw error
    }
    return url
  }

  private func add(_ page: URL, to pdf: inout PDFWriter) async throws {
    var jpeg = try PageJPEG(Data(contentsOf: page))
    let layout = PDFLayout(width: jpeg.width, height: jpeg.height)
    if let size = layout.shrunkSize(width: jpeg.width, height: jpeg.height) {
      jpeg = try PageJPEG(await processor.shrink(jpeg: jpeg.data, width: size.width, height: size.height))
    }
    try pdf.add(jpeg, layout)
  }

  /// Adds the pages to Photos in order, and throws only when none was added.
  public func saveJPEGs(
    of pages: [URL],
    in scan: Scan,
    onPage: @Sendable (_ page: Int, _ total: Int) -> Void = { _, _ in }
  ) async throws -> PhotosResult {
    guard await photos.requestAddAccess() else { return .denied }
    for (index, page) in pages.enumerated() {
      onPage(index + 1, pages.count)
      do {
        guard let position = scan.pages.firstIndex(of: page) else { throw StorageError("not a stored page") }
        try await photos.add(page, "\(scan.exportName) p\(position + 1).jpg")
      } catch {
        guard index > 0 else { throw error }
        return .partial(remaining: Array(pages[index...]))
      }
    }
    return .saved
  }

  /// Removes exported files, also those that a stopped app left. Call it when the app starts, never during an export.
  public func removeFiles() { try? files.remove(folder) }

  /// Removes the photos and PDFs that the Expo app left. It deleted them only at its next start.
  public func removeExpoFiles(from caches: URL = .cachesDirectory) {
    for name in ["Camera", "DocumentScanner"] { try? files.remove(caches.folder(name)) }
  }
}

extension Scan {
  /// The picked pages in page order, or every page when none are picked.
  public func pagesToSave(picked: Set<URL>) -> [URL] {
    picked.isEmpty ? pages : pages.filter(picked.contains)
  }

  /// The name can contain path separators and characters that file providers reserve.
  fileprivate var exportName: String {
    var name = String.UnicodeScalarView(name.trimmedLikeJavaScript.unicodeScalars.map { scalar in
      scalar.properties.generalCategory == .control || "<>:\"/\\|?*%#".unicodeScalars.contains(scalar) ? "-" : scalar
    })
    while let last = name.last, last == "." || last == " " { name.removeLast() }
    return name.isEmpty ? "Scan" : String(name)
  }
}
