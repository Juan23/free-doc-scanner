import UIKit

enum CameraError: Error, Equatable {
  case noCamera
  case didNotStart
  case interrupted
  case failed
  case notStarted
  case photoFailed
  case torchFailed
}

@MainActor
protocol Camera: AnyObject {
  /// A live 4:3 picture, letterboxed in whatever size the screen gives it.
  var preview: UIView { get }
  var hasTorch: Bool { get }
  /// Called with the error when a started camera stops by itself, and with nil when it runs again.
  var onProblem: ((CameraError?) -> Void)? { get set }

  /// Asks the first time only; false means that the user refused.
  func requestPermission() async -> Bool
  /// Returns when the camera is ready for a photo. After any error, call it again to retry.
  func start() async throws
  func stop()
  func setTorch(on: Bool) async throws
  /// The photo file's bytes, with its orientation.
  func takePhoto(shutterSound: Bool) async throws -> Data
}

/// The simulator serves the photos in the folder that its CAMERA_PHOTOS variable names.
@MainActor
func makeCamera() -> any Camera {
  #if targetEnvironment(simulator)
    let folder = ProcessInfo.processInfo.environment["CAMERA_PHOTOS"] ?? ""
    return SavedPhotosCamera(folder: URL(filePath: folder))
  #else
    return PhoneCamera()
  #endif
}
