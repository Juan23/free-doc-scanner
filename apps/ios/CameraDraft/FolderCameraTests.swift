import Foundation
import Testing

struct FolderCameraTests {
  @Test func emptyFolderGivesAClearError() async throws {
    let folder = try PhotoFolder()
    try Data("not a photo".utf8).write(to: folder.url.appending(path: "notes.txt"))

    await #expect(throws: CameraError.noPhotos(folder: folder.url.lastPathComponent)) {
      _ = try await FolderCamera(folder: folder.url).start()
    }
  }
}
