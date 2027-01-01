import Storage
import SwiftUI

struct ScanDetailScreen: View {
  let scan: Scan
  @Environment(AppState.self) private var app
  /// Nil outside Select mode.
  @State private var picked: Set<URL>?
  @State private var isConfirmingDelete = false
  @State private var isRenaming = false
  @State private var name = ""

  var body: some View {
    @Bindable var app = app
    ScrollView {
      PageGrid {
        ForEach(Array(scan.pages.enumerated()), id: \.element) { index, page in
          PageCell(page: page, number: index + 1, isPicked: picked?.contains(page))
            .onTapGesture { tap(page) }
            .onLongPressGesture { picked = (picked ?? []).union([page]) }
            .accessibilityAction { tap(page) }
            .accessibilityAction(named: "Select") { picked = (picked ?? []).union([page]) }
        }
        if picked == nil { addPagesTile }
      }
      .padding()
    }
    .accessibilityHidden(app.filtering != nil)
    .safeAreaInset(edge: .bottom, spacing: 0) { ExportStatus() }
    .overlay {
      if let filtering = app.filtering { FilteredPage(filtering: filtering) }
    }
    .toolbar(app.filtering == nil ? .automatic : .hidden, for: .navigationBar, .bottomBar)
    .sheet(item: $app.filtering) { FilterSheet(filtering: $0) }
    .onAppear { app.notice = nil }
    .onChange(of: picked) { app.notice = nil }
    .sensoryFeedback(.selection, trigger: picked)
    .navigationTitle(picked.map { Text("\($0.count) Selected") } ?? Text(scan.title()))
    .navigationBarTitleDisplayMode(.inline)
    .navigationBarBackButtonHidden(picked != nil)
    .toolbar {
      if let picked { selectionBar(picked) } else { pageBar }
      bottomBar
    }
    .alert("Rename", isPresented: $isRenaming) {
      TextField("Name", text: $name)
      Button("Cancel", role: .cancel) {}
      Button("Save") { Task { await app.rename(scan, to: name) } }
    }
    .onChange(of: name) {
      while name.utf16.count > Scan.maxNameLength { name.removeLast() }
    }
  }

  private func tap(_ page: URL) {
    guard let picked else { return app.openEditor(at: page, in: scan) }
    self.picked = picked.symmetricDifference([page])
  }

  private var addPagesTile: some View {
    CameraButton(scan: scan) {
      Label("Add Pages", systemImage: "plus")
        .labelStyle(AddPagesLabelStyle())
    }
  }

  @ToolbarContentBuilder private var pageBar: some ToolbarContent {
    ToolbarItem(placement: .topBarTrailing) {
      Button("Select") { picked = [] }
    }
    ToolbarItem(placement: .topBarTrailing) {
      Menu("More", systemImage: "ellipsis") {
        Button("Rename", systemImage: "pencil") {
          name = scan.name
          isRenaming = true
        }
        Button("Manage Pages", systemImage: "list.number") { app.path.append(.managePages(scan.id)) }
        Divider()
        Button("Delete Scan", systemImage: "trash", role: .destructive) { isConfirmingDelete = true }
      }
      .disabled(app.isBusy)
      .confirmationDialog("Delete this scan?", isPresented: $isConfirmingDelete, titleVisibility: .visible) {
        Button("Delete", role: .destructive) { Task { await app.delete(scan) } }
      }
    }
  }

  @ToolbarContentBuilder private func selectionBar(_ picked: Set<URL>) -> some ToolbarContent {
    ToolbarItem(placement: .cancellationAction) {
      Button("Cancel") { self.picked = nil }
    }
    ToolbarItem(placement: .topBarTrailing) {
      Button("Select All") { self.picked = Set(scan.pages) }
        .disabled(picked.count == scan.pages.count)
    }
  }

  @ToolbarContentBuilder private var bottomBar: some ToolbarContent {
    let pages = picked.map(scan.pages(in:)) ?? scan.pages
    let isDisabled = pages.isEmpty || app.isBusy
    ToolbarItemGroup(placement: .bottomBar) {
      if picked != nil {
        // As words, three buttons do not fit at large text sizes, and Save PDF moves into an overflow menu.
        Button("Filter", systemImage: "camera.filters") { app.openFilters(for: pages, in: scan) }
          .disabled(isDisabled)
        Spacer()
      }
      Button("Save JPEG") { Task { await app.saveJPEGs(of: pages, in: scan) } }
        .disabled(isDisabled)
      Spacer()
      Button("Save PDF") { Task { await app.savePDF(of: pages, in: scan) } }
        .buttonStyle(.borderedProminent)
        .disabled(isDisabled)
    }
  }
}

private struct PageCell: View {
  let page: URL
  let number: Int
  /// Nil outside Select mode.
  let isPicked: Bool?

  var body: some View {
    VStack(spacing: 8) {
      PageTile(page: page)
        .overlay {
          if isPicked == true { RoundedRectangle(cornerRadius: 12).strokeBorder(.tint, lineWidth: 3) }
        }
        .overlay(alignment: .bottomTrailing) {
          if let isPicked { mark(isPicked) }
        }
      Text(number, format: .number)
        .font(.subheadline)
        .foregroundStyle(.secondary)
    }
    .contentShape(.rect)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Page \(number)")
    .accessibilityAddTraits(isPicked == nil ? [] : .isButton)
    .accessibilityAddTraits(isPicked == true ? .isSelected : [])
  }

  private func mark(_ isPicked: Bool) -> some View {
    Image(systemName: isPicked ? "checkmark.circle.fill" : "circle")
      .font(.title2)
      .symbolRenderingMode(.palette)
      .foregroundStyle(isPicked ? AnyShapeStyle(.white) : AnyShapeStyle(.secondary), .tint)
      .background(.background, in: .circle)
      .padding(8)
  }
}

private struct AddPagesLabelStyle: LabelStyle {
  func makeBody(configuration: Configuration) -> some View {
    VStack(spacing: 8) {
      configuration.icon.font(.title2)
      configuration.title.font(.subheadline)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .aspectRatio(0.8, contentMode: .fit)
    .background(.fill.tertiary, in: .rect(cornerRadius: 12))
  }
}
