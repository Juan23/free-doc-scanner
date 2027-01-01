import UIKit

/// Serves saved photos in order, for the simulator and tests.
final class SavedPhotosCamera: Camera {
  let preview: UIView
  // True, so that both buttons can be seen in the simulator.
  let hasTorch = true
  let canSilenceShutter = true
  var onProblem: ((CameraError?) -> Void)?

  private let picture = UIImageView()
  private var photos: ArraySlice<URL>
  private var started = false

  init(folder: URL) {
    let files = try? FileManager.default.contentsOfDirectory(
      at: folder, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)
    photos = (files ?? []).sorted {
      $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending
    }[...]
    picture.contentMode = .scaleAspectFit
    preview = picture
  }

  func requestPermission() async -> Bool { true }

  func start() async throws {
    if photos.isEmpty { throw CameraError.noCamera }
    started = true
    showNextPhoto()
  }

  func stop() { started = false }

  func setTorch(on: Bool) async throws {}

  func takePhoto(shutterSound: Bool) async throws -> Data {
    guard started else { throw CameraError.notStarted }
    guard let file = photos.popFirst() else { throw CameraError.photoFailed }
    showNextPhoto()
    guard let photo = try? Data(contentsOf: file), UIImage(data: photo) != nil else { throw CameraError.photoFailed }
    return photo
  }

  private func showNextPhoto() {
    picture.image = photos.first.flatMap { UIImage(contentsOfFile: $0.path) }
  }
}
