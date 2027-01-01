import Foundation

/// Every page write stages a complete file in the page's own folder, then renames it.
extension FileOperations {
  /// Creates the untouched original only if absent. Returns true if it creates the copy.
  func keepOriginal(of page: URL) throws -> Bool {
    try recoverRotation(of: page)
    guard let original = page.original, !fileExists(original) else { return false }
    try copyNew(page, to: original)
    return true
  }

  /// Publishes a first copy, and fails when the destination exists.
  func copyNew(_ source: URL, to destination: URL) throws {
    let part = destination.staged(.part)
    try copy(source, over: part)
    guard !fileExists(destination) else { throw StorageError("destination exists") }
    try move(part, destination)
  }

  /// Publishes a first JPEG, and fails when the destination exists.
  func writeNew(_ jpeg: Data, to destination: URL) throws {
    let part = destination.staged(.part)
    try writeEncoded(jpeg, to: part)
    try move(part, destination)
  }

  func replace(_ page: URL, withCopyOf source: URL, beforePublishing: () throws -> Void = {}) throws {
    let staged = page.staged(.tmp)
    try copy(source, over: staged)
    try beforePublishing()
    try publish(staged, over: page)
  }

  func replace(_ page: URL, with jpeg: Data, beforePublishing: () throws -> Void = {}) throws {
    let staged = page.staged(.tmp)
    try writeEncoded(jpeg, to: staged)
    try beforePublishing()
    try publish(staged, over: page)
  }

  /// Replaces a page and its original together.
  func replaceTurned(_ page: URL, with jpeg: Data, original originalJPEG: Data) throws {
    guard let original = page.original else { throw StorageError("not a stored page") }
    let marker = page.staged(.rotate)
    do {
      try writeEncoded(originalJPEG, to: original.staged(.tmp))
      try writeEncoded(jpeg, to: page.staged(.tmp))
      // Recovery publishes both files once the marker exists, so it comes after the complete replacements.
      try write(Data(), marker)
    } catch {
      if !fileExists(marker) {
        for target in [original, page] { try? remove(target.staged(.tmp)) }
      }
      throw error
    }
    do {
      try recoverRotation(of: page)
    } catch {
      // A half-turned pair cannot be undone, so a passing failure gets one more try.
      try recoverRotation(of: page)
    }
  }

  /// Completes a turn whose two replacements were fully written before the marker.
  func recoverRotation(of page: URL) throws {
    let marker = page.staged(.rotate)
    guard fileExists(marker) else { return }
    for target in [page.original, page].compactMap({ $0 }) {
      let staged = target.staged(.tmp)
      if fileExists(staged) {
        try publish(staged, over: target)
      } else if !fileExists(target) {
        throw StorageError("missing rotation file")
      }
    }
    try remove(marker)
  }

  private func publish(_ staged: URL, over destination: URL) throws {
    // A failed rename leaves the complete .tmp for recovery if the old file is gone.
    if fileExists(destination) { try remove(destination) }
    try move(staged, destination)
  }

  private func writeEncoded(_ jpeg: Data, to url: URL) throws {
    guard !jpeg.isEmpty else { throw StorageError("could not encode page") }
    try write(jpeg, url)
  }
}
