import Foundation
import Testing
import UIKit

@testable import FreeDocScanner

@MainActor
final class CameraTests {
  private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)

  init() throws { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }

  deinit { try? FileManager.default.removeItem(at: folder) }

  @Test func takesPhotosInPageOrderAcrossARestart() async throws {
    let tenth = try savePhoto("page10.jpg", width: 10)
    let second = try savePhoto("page2.jpg", width: 2)
    let first = try savePhoto("page1.jpg", width: 1)
    let camera: any Camera = SavedPhotosCamera(folder: folder)

    try await camera.start()
    #expect(try await camera.takePhoto(shutterSound: false) == first)
    #expect(try await camera.takePhoto(shutterSound: true) == second)
    camera.stop()
    try await camera.start()
    #expect(try await camera.takePhoto(shutterSound: false) == tenth)
  }

  @Test func needsAStartBeforeEachShot() async throws {
    let only = try savePhoto("page1.jpg", width: 1)
    let camera: any Camera = SavedPhotosCamera(folder: folder)

    await #expect(throws: CameraError.notStarted) { try await camera.takePhoto(shutterSound: false) }
    try await camera.start()
    camera.stop()
    await #expect(throws: CameraError.notStarted) { try await camera.takePhoto(shutterSound: false) }
    try await camera.start()
    #expect(try await camera.takePhoto(shutterSound: false) == only)
  }

  @Test func reportsAnUnreadablePhotoAndGoesOnToTheNext() async throws {
    try Data("not a photo".utf8).write(to: folder.appending(path: "page1.jpg"))
    let second = try savePhoto("page2.jpg", width: 2)
    let camera: any Camera = SavedPhotosCamera(folder: folder)

    try await camera.start()
    await #expect(throws: CameraError.photoFailed) { try await camera.takePhoto(shutterSound: false) }
    #expect(try await camera.takePhoto(shutterSound: false) == second)
  }

  @Test func reportsThatNoPhotosAreLeft() async throws {
    let camera: any Camera = SavedPhotosCamera(folder: folder)
    await #expect(throws: CameraError.noCamera) { try await camera.start() }

    _ = try savePhoto("page1.jpg", width: 1)
    let onePhoto: any Camera = SavedPhotosCamera(folder: folder)
    try await onePhoto.start()
    _ = try await onePhoto.takePhoto(shutterSound: false)
    await #expect(throws: CameraError.photoFailed) { try await onePhoto.takePhoto(shutterSound: false) }
  }

  @Test func onlyAnUltraWideThatFocusesCloserTakesClosePhotos() {
    #expect(focusesCloser(ultraWide: 20, wide: 150))
    #expect(!focusesCloser(ultraWide: 150, wide: 120))
    // AVFoundation reports -1 for an unknown distance.
    #expect(!focusesCloser(ultraWide: -1, wide: 120))
  }

  private func savePhoto(_ name: String, width: CGFloat) throws -> Data {
    let size = CGSize(width: width, height: 4)
    let jpeg = UIGraphicsImageRenderer(size: size).jpegData(withCompressionQuality: 1) {
      $0.fill(CGRect(origin: .zero, size: size))
    }
    try jpeg.write(to: folder.appending(path: name))
    return jpeg
  }
}
