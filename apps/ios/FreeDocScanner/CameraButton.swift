import Storage
import SwiftUI

/// Opens the camera. An unfinished scan must be resumed or discarded first.
struct CameraButton<Label: View>: View {
  /// Nil starts a new scan.
  var scan: Scan?
  @ViewBuilder let label: Label
  @Environment(AppState.self) private var app
  @State private var isAsking = false

  var body: some View {
    Button(action: open) { label }
      .confirmationDialog(
        app.unfinishedScan.map { Text($0.title) } ?? Text(verbatim: ""), isPresented: $isAsking, titleVisibility: .visible,
        presenting: app.unfinishedScan
      ) { unfinished in
        Button("Discard", role: .destructive) { Task { await app.discardUnfinishedScan() } }
        switch unfinished {
        case .ready: Button("Resume") { Task { await app.resumeScan() } }
        case .unreadable: Button("Retry", action: open)
        case .targetDeleted: EmptyView()
        }
      } message: { unfinished in
        if let detail = unfinished.detail { Text(detail) }
        if let warning = unfinished.discardWarning { Text(warning) }
      }
  }

  private func open() {
    Task { isAsking = await !app.openCamera(addingTo: scan) }
  }
}

extension UnfinishedScan {
  var title: LocalizedStringKey {
    if case .unreadable = self { "Could not read the unfinished scan" } else { "Unfinished Scan" }
  }

  var detail: LocalizedStringKey? {
    switch self {
    case .ready(let draft): "\(draft.pages.count) pages"
    case .targetDeleted: "The scan it adds to was deleted."
    case .unreadable: nil
    }
  }

  var discardWarning: LocalizedStringKey? {
    if case .ready(let draft) = self { draft.discardWarning } else { nil }
  }
}

extension Draft {
  var discardWarning: LocalizedStringKey? { isFinalizing ? "Pages already added to Scans stay there." : nil }
}
