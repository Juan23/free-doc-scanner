import Photos

/// The closures are the calls that tests must not make, because they ask for the user's photos.
struct PhotoLibrary: Sendable {
  var requestAddAccess: @Sendable () async -> Bool = {
    await PHPhotoLibrary.requestAuthorization(for: .addOnly) == .authorized
  }
  /// Copies the JPEG into Photos under the given file name.
  var add: @Sendable (URL, String) async throws -> Void = { jpeg, name in
    try await PHPhotoLibrary.shared().performChanges {
      let options = PHAssetResourceCreationOptions()
      options.originalFilename = name
      PHAssetCreationRequest.forAsset().addResource(with: .photo, fileURL: jpeg, options: options)
    }
  }
}
