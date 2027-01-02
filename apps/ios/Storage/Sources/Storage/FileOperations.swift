import Foundation

struct FolderEntry {
  let url: URL
  let isFolder: Bool
  var name: String { url.lastPathComponent }
}

/// Differs after any write to the file.
struct FileVersion: Equatable {
  let url: URL
  let modified: Date?
  let size: Int?
}

/// The closures are the operations that tests make fail or count.
struct FileOperations: Sendable {
  var list: @Sendable (URL) throws -> [FolderEntry] = { folder in
    try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.isDirectoryKey]).map {
      FolderEntry(url: folder.file($0.lastPathComponent), isFolder: $0.hasDirectoryPath)
    }
  }
  var write: @Sendable (Data, URL) throws -> Void = { try $0.write(to: $1) }
  /// Fails when the destination exists.
  var move: @Sendable (URL, URL) throws -> Void = { try FileManager.default.moveItem(at: $0, to: $1) }
  var remove: @Sendable (URL) throws -> Void = { try FileManager.default.removeItem(at: $0) }

  func fileExists(_ url: URL) -> Bool {
    var isFolder: ObjCBool = false
    return FileManager.default.fileExists(atPath: url.path, isDirectory: &isFolder) && !isFolder.boolValue
  }

  func folderExists(_ url: URL) -> Bool {
    var isFolder: ObjCBool = false
    return FileManager.default.fileExists(atPath: url.path, isDirectory: &isFolder) && isFolder.boolValue
  }

  func version(of url: URL) throws -> FileVersion {
    let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
    return FileVersion(url: url, modified: attributes[.modificationDate] as? Date, size: attributes[.size] as? Int)
  }

  func createFolder(_ url: URL) throws {
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
  }

  func copy(_ source: URL, over destination: URL) throws {
    if fileExists(destination) { try remove(destination) }
    try copyItem(source, to: destination)
  }

  /// Fails when the destination exists.
  func copyItem(_ source: URL, to destination: URL) throws {
    try FileManager.default.copyItem(at: source, to: destination)
  }

  func readJSON<Value: Decodable>(_ type: Value.Type, from url: URL) throws -> Value {
    try JSONDecoder().decode(type, from: Data(contentsOf: url))
  }

  func writeJSON(_ value: some Encodable, to url: URL) throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    try write(encoder.encode(value), url)
  }
}

extension URL {
  func file(_ name: String) -> URL { appending(path: name, directoryHint: .notDirectory) }
  func folder(_ name: String) -> URL { appending(path: name, directoryHint: .isDirectory) }
}
