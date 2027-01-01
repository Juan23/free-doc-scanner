import Storage
import SwiftUI

struct ManagePagesScreen: View {
  let scan: Scan
  @Environment(AppState.self) private var app
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var pageToDelete: URL?

  var body: some View {
    List {
      ForEach(Array(scan.pages.enumerated()), id: \.element) { index, page in
        HStack(spacing: 12) {
          deleteButton(page, number: index + 1)
          pictureAndLabel {
            Thumbnail(page: page).frame(width: 44, height: 58)
            Text("Page \(index + 1)")
              // VoiceOver names the row's Reorder control after the first element.
              .accessibilitySortPriority(1)
          }
        }
      }
      .onMove { source, destination in Task { await app.movePages(from: source, to: destination, in: scan) } }
      .moveDisabled(app.isBusy)
    }
    .environment(\.editMode, .constant(.active))
    .navigationTitle("Manage Pages")
    .navigationBarTitleDisplayMode(.inline)
  }

  /// Beside the picture, a large label breaks inside the word.
  private var pictureAndLabel: AnyLayout {
    typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout(spacing: 12))
  }

  // The list's own delete control rebuilds the row at once, which closes a confirmation that points at it.
  private func deleteButton(_ page: URL, number: Int) -> some View {
    let isLastPage = scan.pages.count == 1
    return Button("Delete Page \(number)", systemImage: "minus.circle.fill") { pageToDelete = page }
      .labelStyle(.iconOnly)
      .imageScale(.large)
      .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
      .foregroundStyle(.red)
      .frame(minWidth: 44, minHeight: 44)
      .contentShape(.rect)
      .buttonStyle(.borderless)
      .confirmationDialog(
        isLastPage ? "Delete the last page?" : "Delete page \(number)?",
        isPresented: Binding { pageToDelete == page } set: { if !$0 { pageToDelete = nil } },
        titleVisibility: .visible
      ) {
        Button(isLastPage ? "Delete Scan" : "Delete", role: .destructive) { Task { await app.delete(page, in: scan) } }
      } message: {
        if isLastPage { Text("This also deletes the scan.") }
      }
  }
}
