import Foundation
import Storage

extension ScanStore {
  nonisolated static let app = ScanStore(documents: .documentsDirectory, processor: EnginePageProcessor())
}
