#if !targetEnvironment(simulator)
  import AudioToolbox
  import AVFoundation
  import Combine
  import UIKit

  final class PhoneCamera: Camera {
    private static let startLimit = Duration.seconds(5)

    let preview: UIView
    var hasTorch: Bool { device?.hasTorch ?? false }
    var onProblem: ((CameraError?) -> Void)?

    private let previewLayer: AVCaptureVideoPreviewLayer
    private let rotation: AVCaptureDevice.RotationCoordinator?
    private var observers: Set<AnyCancellable> = []

    private let sessionQueue = DispatchQueue(label: "camera session")
    // Unsafe: after init, only sessionQueue changes these three.
    private nonisolated(unsafe) let device = backCamera()
    private nonisolated(unsafe) let session = AVCaptureSession()
    private nonisolated(unsafe) let output = AVCapturePhotoOutput()

    private nonisolated static func backCamera() -> AVCaptureDevice? {
      // An iPhone app can also run on a Mac, whose camera must stay off.
      if ProcessInfo.processInfo.isiOSAppOnMac { return nil }
      let closeUpCamera = [.builtInTripleCamera, .builtInDualWideCamera].lazy
        .compactMap { AVCaptureDevice.default($0, for: .video, position: .back) }
        .first { camera in
          guard let ultraWide = camera.constituentDevices.first(where: { $0.deviceType == .builtInUltraWideCamera }),
            let wide = camera.constituentDevices.first(where: { $0.deviceType == .builtInWideAngleCamera })
          else { return false }
          return focusesCloser(ultraWide: ultraWide.minimumFocusDistance, wide: wide.minimumFocusDistance)
        }
      return closeUpCamera ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
    }

    init() {
      let view = PreviewView()
      preview = view
      previewLayer = view.previewLayer
      previewLayer.session = session
      rotation = device.map { [previewLayer] in
        AVCaptureDevice.RotationCoordinator(device: $0, previewLayer: previewLayer)
      }
      observe()
    }

    func requestPermission() async -> Bool { await AVCaptureDevice.requestAccess(for: .video) }

    func start() async throws {
      // The first finish wins, so a start that ends after the limit changes nothing here.
      let (attempt, outcome) = AsyncThrowingStream<Never, any Error>.makeStream()
      sessionQueue.async {
        do {
          try self.run()
          outcome.finish()
        } catch {
          outcome.finish(throwing: error)
        }
      }
      let limit = Task {
        try await Task.sleep(for: Self.startLimit)
        outcome.finish(throwing: CameraError.didNotStart)
      }
      defer { limit.cancel() }
      for try await _ in attempt {}
      try Task.checkCancellation()
    }

    func stop() {
      sessionQueue.async { self.session.stopRunning() }
    }

    func setTorch(on: Bool) async throws {
      let mode = on ? AVCaptureDevice.TorchMode.on : .off
      try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, any Error>) in
        sessionQueue.async {
          done.resume(
            with: Result {
              guard let device = self.device, device.isTorchAvailable || !on, device.isTorchModeSupported(mode),
                (try? device.lockForConfiguration()) != nil
              else { throw CameraError.torchFailed }
              device.torchMode = mode
              device.unlockForConfiguration()
            })
        }
      }
    }

    func takePhoto(shutterSound: Bool) async throws -> Data {
      let angle = rotation?.videoRotationAngleForHorizonLevelCapture
      return try await withCheckedThrowingContinuation { photo in
        sessionQueue.async {
          guard self.session.isRunning, let connection = self.output.connection(with: .video) else {
            return photo.resume(throwing: CameraError.notStarted)
          }
          if let angle, connection.isVideoRotationAngleSupported(angle) { connection.videoRotationAngle = angle }
          let settings = AVCapturePhotoSettings(format: [
            AVVideoCodecKey: AVVideoCodecType.jpeg,
            AVVideoCompressionPropertiesKey: [AVVideoQualityKey: 1.0],
          ])
          // Asking for a silent shutter where it is not supported is a crash.
          if #available(iOS 18, *), self.output.isShutterSoundSuppressionSupported {
            settings.isShutterSoundSuppressionEnabled = !shutterSound
          }
          self.output.capturePhoto(with: settings, delegate: PhotoReceiver(photo, shutterSound: shutterSound))
        }
      }
    }

    private nonisolated func run() throws {
      guard let device else { throw CameraError.noCamera }
      if session.inputs.isEmpty { try configure(device) }
      zoomToWideLens(device)
      session.startRunning()
      guard session.isRunning else { throw session.isInterrupted ? CameraError.interrupted : .failed }
    }

    private nonisolated func configure(_ device: AVCaptureDevice) throws {
      session.beginConfiguration()
      defer { session.commitConfiguration() }
      // The photo preset gives a 4:3 picture.
      session.sessionPreset = .photo
      guard let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input),
        session.canAddOutput(output)
      else { throw CameraError.failed }
      session.addInput(input)
      session.addOutput(output)
      if device.isFocusModeSupported(.continuousAutoFocus), (try? device.lockForConfiguration()) != nil {
        device.focusMode = .continuousAutoFocus
        device.unlockForConfiguration()
      }
    }

    /// Zoom factor 1 of a camera with an ultra-wide lens shows the picture of that lens.
    private nonisolated func zoomToWideLens(_ device: AVCaptureDevice) {
      // After the commit, because that applies the preset's format, and a new format resets the zoom.
      guard let wideLens = device.virtualDeviceSwitchOverVideoZoomFactors.first,
        (try? device.lockForConfiguration()) != nil
      else { return }
      device.videoZoomFactor = CGFloat(truncating: wideLens)
      device.unlockForConfiguration()
    }

    private func observe() {
      let problems: [(Notification.Name, CameraError?)] = [
        (AVCaptureSession.wasInterruptedNotification, .interrupted),
        (AVCaptureSession.interruptionEndedNotification, nil),
        (AVCaptureSession.runtimeErrorNotification, .failed),
        (AVCaptureSession.didStartRunningNotification, nil),
      ]
      for (name, problem) in problems {
        NotificationCenter.default.publisher(for: name, object: session)
          .receive(on: DispatchQueue.main)
          .sink { [weak self] _ in
            // The preview has no connection to turn before the first start.
            self?.turnPreview()
            self?.onProblem?(problem)
          }
          .store(in: &observers)
      }
      rotation?.publisher(for: \.videoRotationAngleForHorizonLevelPreview)
        .receive(on: DispatchQueue.main)
        .sink { [weak self] _ in self?.turnPreview() }
        .store(in: &observers)
    }

    private func turnPreview() {
      guard let angle = rotation?.videoRotationAngleForHorizonLevelPreview,
        let connection = previewLayer.connection, connection.isVideoRotationAngleSupported(angle)
      else { return }
      connection.videoRotationAngle = angle
    }
  }

  private final class PreviewView: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }

    var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
  }

  private final class PhotoReceiver: NSObject, AVCapturePhotoCaptureDelegate {
    private let photo: CheckedContinuation<Data, any Error>
    private let shutterSound: Bool
    private var jpeg: Data?
    // The output does not keep its delegate alive.
    private var untilFinished: PhotoReceiver?

    init(_ photo: CheckedContinuation<Data, any Error>, shutterSound: Bool) {
      self.photo = photo
      self.shutterSound = shutterSound
      super.init()
      untilFinished = self
    }

    func photoOutput(_: AVCapturePhotoOutput, willCapturePhotoFor _: AVCaptureResolvedPhotoSettings) {
      // Sound 1108 is the system's shutter, and iOS 17 has no switch for it.
      if #unavailable(iOS 18), !shutterSound { AudioServicesDisposeSystemSoundID(1108) }
    }

    func photoOutput(_: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: (any Error)?) {
      if error == nil { jpeg = photo.fileDataRepresentation() }
    }

    func photoOutput(
      _: AVCapturePhotoOutput, didFinishCaptureFor _: AVCaptureResolvedPhotoSettings, error: (any Error)?
    ) {
      if error == nil, let jpeg {
        photo.resume(returning: jpeg)
      } else {
        photo.resume(throwing: CameraError.photoFailed)
      }
      untilFinished = nil
    }
  }
#endif
