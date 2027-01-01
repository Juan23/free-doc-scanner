import CoreGraphics
import CoreVideo
import Foundation
import ImageIO

enum CameraAccess: String, Sendable {
  case notAsked, denied, granted
}

enum CameraError: LocalizedError, Equatable {
  case accessDenied
  case noCamera
  case noPhotos(folder: String)
  case notRunning
  case photoFailed
  case torchUnavailable
  case unreadablePhoto

  var errorDescription: String? {
    switch self {
    case .accessDenied: "Camera access is off"
    case .noCamera: "No camera found"
    case .noPhotos(let folder): "No photos in the folder \(folder)"
    case .notRunning: "Camera did not start"
    case .photoFailed: "Could not take photo"
    case .torchUnavailable: "This camera has no torch"
    case .unreadablePhoto: "Could not read the photo"
    }
  }
}

/// An upright preview picture.
// CVPixelBuffer has no Sendable conformance; nothing writes to the buffer once it is in a frame.
struct CameraFrame: @unchecked Sendable {
  let pixelBuffer: CVPixelBuffer
}

/// An encoded photo. Its pixels can be sideways: the EXIF orientation says how to turn them.
struct CameraPhoto: Sendable {
  let data: Data
}

protocol ScannerCamera: Sendable {
  var access: CameraAccess { get }
  func requestAccess() async -> CameraAccess
  /// The first frame means the camera is ready. The frames end with an error if the camera fails, and without one on `stop`.
  func start() async throws -> AsyncThrowingStream<CameraFrame, any Error>
  func stop() async
  func takePhoto(shutterSound: Bool) async throws -> CameraPhoto
  func setTorch(_ on: Bool) async throws
}
