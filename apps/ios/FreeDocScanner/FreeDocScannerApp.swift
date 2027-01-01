import Storage
import SwiftUI

@main
struct FreeDocScannerApp: App {
  @State private var app = AppState(store: .app)

  var body: some Scene {
    WindowGroup {
      RootScreen()
        .environment(app)
        .task { await app.load() }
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
    .alert(
      app.failure.map { Text($0.title) } ?? Text(verbatim: ""), isPresented: Binding { app.failure != nil } set: { if !$0 { app.failure = nil } },
      presenting: app.failure
    ) { _ in
      Button("OK") {}
    } message: {
      Text($0.message)
    }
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
