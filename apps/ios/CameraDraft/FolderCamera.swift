import Foundation
import UniformTypeIdentifiers

actor FolderCamera: ScannerCamera {
  private let folder: URL
  private var photos: [URL] = []

  init(folder: URL) {
    self.folder = folder
  }

  nonisolated var access: CameraAccess { .granted }
  func requestAccess() -> CameraAccess { .granted }

  func start() throws -> AsyncThrowingStream<CameraFrame, any Error> {
    photos = try FileManager.default
      .contentsOfDirectory(at: folder, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)
      .filter { UTType(filenameExtension: $0.pathExtension)?.conforms(to: .image) == true }
    guard !photos.isEmpty else { throw CameraError.noPhotos(folder: folder.lastPathComponent) }
    return AsyncThrowingStream { $0.finish() }
  }

  func stop() {}

  func takePhoto(shutterSound: Bool) throws -> CameraPhoto {
    CameraPhoto(data: try Data(contentsOf: photos[0]))
  }

  func setTorch(_ on: Bool) throws {}
}
