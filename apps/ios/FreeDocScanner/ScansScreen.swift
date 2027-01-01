import Storage
import SwiftUI

struct ScansScreen: View {
  @Environment(AppState.self) private var app

  var body: some View {
    ScrollView {
      VStack(spacing: 20) {
        if let unfinished = app.unfinishedScan { UnfinishedScanRow(scan: unfinished) }
        if app.hasPendingRotation { PendingRotationRow() }
        content
      }
      .padding()
    }
    .navigationTitle("Scans")
    .toolbar {
      ToolbarItem(placement: .bottomBar) {
        Button("Scan") { app.openCamera() }
          .buttonStyle(.borderedProminent)
          .disabled(true)
      }
    }
  }

  @ViewBuilder private var content: some View {
    if !app.scans.isEmpty {
      PageGrid {
        ForEach(app.scans) { scan in
          NavigationLink(value: Route.scan(scan.id)) { ScanCard(scan: scan) }
            .buttonStyle(.plain)
        }
      }
    } else {
      Group {
        switch app.history {
        case .loading:
          DelayedProgress()
        case .loaded:
          ContentUnavailableView("No Scans", systemImage: "doc", description: Text("Scans stay on this phone."))
        case .failed:
          ContentUnavailableView {
            Label("Could Not Load Scans", systemImage: "exclamationmark.triangle")
          } actions: {
            Button("Retry") { Task { await app.load() } }
          }
        }
      }
      .containerRelativeFrame(.vertical) { height, _ in height * 0.6 }
    }
  }
}

private struct ScanCard: View {
  let scan: Scan

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      PageTile(page: scan.pages[0]).padding(.bottom, 4)
      Text(scan.title())
        .font(.headline)
        .lineLimit(2)
      Text("\(scan.pages.count) pages")
        .font(.subheadline)
        .foregroundStyle(.secondary)
    }
  }
}

private struct UnfinishedScanRow: View {
  let scan: UnfinishedScan
  @Environment(AppState.self) private var app
  @State private var isConfirming = false

  var body: some View {
    NoticeRow(title: title, detail: detail) {
      switch scan {
      case .ready:
        Button("Resume") { app.resumeScan() }.disabled(true)
      case .unreadable:
        Button("Retry") { Task { await app.readUnfinishedScan() } }
      case .targetDeleted:
        EmptyView()
      }
      Button("Discard", role: .destructive) { isConfirming = true }
        .confirmationDialog("Discard the unfinished scan?", isPresented: $isConfirming, titleVisibility: .visible) {
          Button("Discard", role: .destructive) { Task { await app.discardUnfinishedScan() } }
        } message: {
          if case .ready(let draft) = scan, draft.isFinalizing { Text("Pages already added to Scans stay there.") }
        }
    }
  }

  private var title: LocalizedStringKey {
    if case .unreadable = scan { "Could not read the unfinished scan" } else { "Unfinished Scan" }
  }

  private var detail: LocalizedStringKey? {
    switch scan {
    case .ready(let draft): "\(draft.pages.count) pages"
    case .targetDeleted: "The scan it adds to was deleted."
    case .unreadable: nil
    }
  }
}

private struct PendingRotationRow: View {
  @Environment(AppState.self) private var app

  var body: some View {
    NoticeRow(title: "Some pages are hidden because a rotation did not finish.") {
      Button("Retry") { Task { await app.load() } }
    }
  }
}

private struct NoticeRow<Actions: View>: View {
  let title: LocalizedStringKey
  var detail: LocalizedStringKey?
  @ViewBuilder let actions: Actions

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.headline)
        if let detail { Text(detail).font(.subheadline).foregroundStyle(.secondary) }
      }
      ViewThatFits(in: .horizontal) {
        HStack { actions }
        VStack(alignment: .leading) { actions }
      }
      .buttonStyle(.bordered)
      .controlSize(.large)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding()
    .background(.fill.tertiary, in: .rect(cornerRadius: 16))
  }
}

private struct DelayedProgress: View {
  @State private var isShown = false

  var body: some View {
    ProgressView()
      .opacity(isShown ? 1 : 0)
      .task {
        try? await Task.sleep(for: .seconds(1))
        isShown = true
      }
  }
}
