import Storage
import SwiftUI

@main
struct FreeDocScannerApp: App {
  @State private var app = AppState(store: .app)

  var body: some Scene {
    WindowGroup {
      RootScreen()
        .environment(app)
        .task {
          // Here and not in `load`, which the user can repeat during an export.
          await app.exporter.removeFiles()
          await app.load()
        }
    }
  }
}

private struct RootScreen: View {
  @Environment(AppState.self) private var app

  var body: some View {
    @Bindable var app = app
    NavigationStack(path: $app.path) {
      ScansScreen()
        .navigationDestination(for: Route.self) { route in
          switch route {
          case .scan(let id):
            OpenScan(id: id) { ScanDetailScreen(scan: $0) }
          case .managePages(let id):
            OpenScan(id: id) { ManagePagesScreen(scan: $0) }
          }
        }
    }
    .fullScreenCover(item: $app.capture) { CameraScreen(capture: $0) }
    .fullScreenCover(item: $app.editing) {
      app.onEditorClosed?()
      app.onEditorClosed = nil
    } content: {
      PageEditorScreen(editing: $0)
    }
    .modifier(AppDialogs(isFront: app.filtering == nil && app.capture == nil && app.editing == nil))
  }
}

/// Keeps a deleted scan on its screen until the screen has slid away.
private struct OpenScan<Screen: View>: View {
  let id: Scan.ID
  @ViewBuilder let screen: (Scan) -> Screen
  @Environment(AppState.self) private var app
  @State private var last: Scan?

  var body: some View {
    if let scan = app.scan(id: id) ?? last {
      screen(scan).onChange(of: scan, initial: true) { last = scan }
    }
  }
}
