import Foundation

/// Serialises every read, repair and publication of the app's files.
@globalActor
public actor StorageActor {
  public static let shared = StorageActor()
}

/// `message` is shown to the user as it is.
public struct StorageError: LocalizedError {
  public let message: String
  public let underlying: (any Error)?

  init(_ message: String, underlying: (any Error)? = nil) {
    self.message = message
    self.underlying = underlying
  }

  public var errorDescription: String? { message }
}
