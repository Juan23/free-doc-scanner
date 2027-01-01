import Foundation

public enum PageEdit: Sendable {
  case delete
  case move(to: Int)
}

/// The scans, filters and capture draft in the app's Documents folder.
@StorageActor
public final class ScanStore {
  let documents: URL
  let processor: any PageProcessor
  let files: FileOperations

  public nonisolated convenience init(documents: URL, processor: any PageProcessor) {
    self.init(documents: documents, processor: processor, files: FileOperations())
  }

  nonisolated init(documents: URL, processor: any PageProcessor, files: FileOperations) {
    self.documents = documents
    self.processor = processor
    self.files = files
  }

  var scansFolder: URL { documents.folder("scans") }

  func folder(ofScan id: String) -> URL { scansFolder.folder(id) }

  func read(scan id: String) throws -> ScanFolder { try ScanFolder(reading: folder(ofScan: id), files: files) }

  public func history() -> HistoryReader { HistoryReader(store: self) }

  /// Nil when the scan is gone, unreadable or has no page to show.
  public func scan(id: String) -> Scan? {
    guard let scan = try? read(scan: id).scan, !scan.pages.isEmpty else { return nil }
    return scan
  }

  public func scanExists(id: String) -> Bool { Scan.isID(id) && files.folderExists(folder(ofScan: id)) }

  /// Returns the name to show. A blank value restores the date.
  public func rename(_ scan: Scan, to value: String) throws -> String {
    let folder = folder(ofScan: scan.id)
    let name = Self.storableName(value)
    let staged = folder.file("name.json.tmp")
    let current = folder.file("name.json")
    let previous = folder.file("name.previous.json")
    try files.writeJSON(name, to: staged)
    if files.fileExists(current) {
      if files.fileExists(previous) { try files.remove(previous) }
      try files.move(current, previous)
    }
    try files.move(staged, current)
    return name.isEmpty ? Scan.defaultName(id: scan.id) : name
  }

  public func edit(page: URL, in id: String, _ edit: PageEdit) throws -> Scan {
    var folder = try read(scan: id)
    try folder.apply(edit, to: page)
    return folder.scan
  }

  /// Removes a scan from app storage. Files already saved elsewhere stay.
  public func delete(_ scan: Scan) throws {
    let folder = folder(ofScan: scan.id)
    if files.folderExists(folder) { try files.remove(folder) }
  }

  /// The untouched photo of the page when one is stored, else the page itself.
  public func heldPhoto(for page: URL) -> URL {
    guard let original = page.original, files.fileExists(original) else { return page }
    return original
  }

  func nextPageNumber(in id: String) throws -> Int { try read(scan: id).nextPageNumber }

  func nextScanID() throws -> String {
    try files.createFolder(scansFolder)
    var id = Int(Date().timeIntervalSince1970 * 1000)
    while files.folderExists(folder(ofScan: String(id))) { id += 1 }
    return String(id)
  }

  // The limit counts UTF-16 units, so it can fall inside a surrogate pair.
  private static func storableName(_ value: String) -> String {
    var units = value.trimmingCharacters(in: .whitespacesAndNewlines).utf16.prefix(Scan.maxNameLength)
    if let last = units.last, UTF16.isLeadSurrogate(last) { units.removeLast() }
    return String(decoding: units, as: UTF16.self).trimmingCharacters(in: .whitespacesAndNewlines)
  }
}
