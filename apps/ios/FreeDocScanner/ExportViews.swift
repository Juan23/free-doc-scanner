import Observation
import SwiftUI
import UIKit

/// Each job gets a new one, so a late report cannot reach the next job.
@MainActor @Observable
final class PageProgress {
  var page = 0
  var total = 0
}

/// A finished PDF that waits for the user to choose its place.
struct PDFFile: Identifiable {
  let url: URL
  var id: URL { url }
}

/// The system file exporter. SwiftUI's `fileExporter` leaves a copy of every PDF in the temporary folder.
private struct PDFExporter: UIViewControllerRepresentable {
  let pdf: PDFFile
  let onClose: (_ isSaved: Bool) -> Void

  func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
    let picker = UIDocumentPickerViewController(forExporting: [pdf.url])
    picker.delegate = context.coordinator
    return picker
  }

  func updateUIViewController(_ picker: UIDocumentPickerViewController, context: Context) {}

  func makeCoordinator() -> Coordinator { Coordinator(onClose: onClose) }

  final class Coordinator: NSObject, UIDocumentPickerDelegate {
    private let onClose: (_ isSaved: Bool) -> Void

    init(onClose: @escaping (_ isSaved: Bool) -> Void) { self.onClose = onClose }

    func documentPicker(_ picker: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { onClose(true) }

    func documentPickerWasCancelled(_ picker: UIDocumentPickerViewController) { onClose(false) }
  }
}

/// The line above the toolbar.
struct ExportStatus: View {
  @Environment(AppState.self) private var app
  @Environment(\.openURL) private var openURL

  var body: some View {
    // Not a Group, because the haptic needs a view that exists before the line does.
    VStack(spacing: 0) {
      if let progress = app.progress {
        PageProgressView(progress: progress)
      } else if let notice = app.notice {
        line(notice).modifier(StatusLine())
      }
    }
    .sensoryFeedback(.success, trigger: app.notice) { _, notice in notice?.isSaved == true }
    .task(id: app.notice) {
      guard let notice = app.notice else { return }
      AccessibilityNotification.Announcement(String(localized: notice.text)).post()
      guard notice.isSaved, (try? await Task.sleep(for: .seconds(4))) != nil else { return }
      app.notice = nil
    }
  }

  private func line(_ notice: AppState.Notice) -> some View {
    let isDenied = notice == .photosDenied
    return ViewThatFits(in: .horizontal) {
      HStack {
        Text(notice.text)
        if isDenied {
          Spacer()
          openSettings
        }
      }
      VStack(alignment: .leading) {
        Text(notice.text)
        if isDenied { openSettings }
      }
    }
  }

  private var openSettings: some View {
    Button("Open Settings") {
      guard let settings = URL(string: UIApplication.openSettingsURLString) else { return }
      openURL(settings)
    }
    .frame(minHeight: 44)
  }
}

private struct StatusLine: ViewModifier {
  func body(content: Content) -> some View {
    content
      .font(.subheadline)
      .padding(.horizontal)
      .padding(.vertical, 8)
      .background(.regularMaterial, in: .rect(cornerRadius: 16))
      .padding(.horizontal)
      .padding(.bottom, 8)
  }
}

struct PageProgressView: View {
  let progress: PageProgress

  var body: some View {
    if progress.total > 0 {
      ProgressView(value: Double(progress.page - 1), total: Double(progress.total)) {
        Text("Page \(progress.page) of \(progress.total)").monospacedDigit()
      }
      .modifier(StatusLine())
      .modifier(ShownAfterOneSecond())
    }
  }
}

extension AppState.Notice {
  fileprivate var isSaved: Bool { self != .photosDenied }

  fileprivate var text: LocalizedStringResource {
    switch self {
    case .pdfSaved: "PDF saved"
    case .jpegsSaved: "Saved to Photos"
    case .photosDenied: "No access to Photos"
    }
  }
}

/// Keeps quick work from flashing an indicator.
struct ShownAfterOneSecond: ViewModifier {
  @State private var isShown = false

  func body(content: Content) -> some View {
    content
      .opacity(isShown ? 1 : 0)
      .task {
        try? await Task.sleep(for: .seconds(1))
        isShown = true
      }
  }
}

/// The failure alert and the system file exporter.
struct AppDialogs: ViewModifier {
  /// False while a sheet or a cover is open, because iOS presents nothing from behind it.
  let isFront: Bool
  @Environment(AppState.self) private var app

  func body(content: Content) -> some View {
    content
      .alert(
        app.failure.map { Text($0.title) } ?? Text(verbatim: ""),
        isPresented: Binding { isFront && app.failure != nil } set: { if !$0 { app.failure = nil } },
        presenting: app.failure
      ) { failure in
        if let retry = failure.retry {
          Button("Cancel", role: .cancel) {}
          Button("Retry", action: retry)
        } else {
          Button("OK") {}
        }
      } message: {
        Text($0.message)
      }
      .sheet(item: Binding { isFront ? app.pdf : nil } set: { app.pdf = $0 }) {
        // Here and not in `onClose`, because a swipe closes the sheet without it.
        Task { await app.exporter.removeFiles() }
      } content: { pdf in
        PDFExporter(pdf: pdf) { isSaved in
          app.pdf = nil
          if isSaved { app.confirmSave(.pdfSaved) }
        }
        .ignoresSafeArea()
      }
  }
}
