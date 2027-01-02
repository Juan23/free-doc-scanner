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
          // Before the first `await`, so that no camera can be open yet.
          Capture.removeLeftPhotos()
          // Here and not in `load`, which the user can repeat during an export.
          await app.exporter.removeFiles()
          await app.exporter.removeExpoFiles()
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
    .fullScreenCover(isPresented: .constant(app.capture != nil || app.editing != nil), onDismiss: app.coverClosed) { Cover() }
    .modifier(AppDialogs(isFront: app.filtering == nil && app.capture == nil && app.editing == nil))
  }
}

/// One cover for both screens, so that the editor of a new page takes the place of the camera.
private struct Cover: View {
  @Environment(AppState.self) private var app
  /// Stays on the screen while the cover slides away.
  @State private var last: CoverScreen?

  var body: some View {
    ZStack {
      switch current ?? last {
      case .camera(let capture): CameraScreen(capture: capture)
      case .editor(let editing): PageEditorScreen(editing: editing)
      case nil: EmptyView()
      }
    }
    .onChange(of: current?.id, initial: true) { if let current { last = current } }
  }

  private var current: CoverScreen? { app.editing.map(CoverScreen.editor) ?? app.capture.map(CoverScreen.camera) }
}

private enum CoverScreen: Identifiable {
  case camera(Capture)
  case editor(PageEditing)

  var id: ObjectIdentifier {
    switch self {
    case .camera(let capture): capture.id
    case .editor(let editing): editing.id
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
