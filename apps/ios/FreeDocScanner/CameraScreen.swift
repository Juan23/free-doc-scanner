import Storage
import SwiftUI

struct CameraScreen: View {
  let capture: Capture
  @Environment(AppState.self) private var app
  @State private var isChoosingPage = false
  @State private var isClosing = false

  var body: some View {
    NavigationStack {
      ZStack {
        // The camera stays ready behind corner review.
        VStack(spacing: 0) {
          Viewfinder(capture: capture)
            .accessibilityHidden(capture.review != nil)
          if capture.review == nil { controls }
        }
        .opacity(capture.isFinishing ? 0 : 1)
        if let review = capture.review {
          CornerReviewView(review: review, setCorners: capture.setCorners)
            .background(.black)
        }
      }
      .disabled(capture.isBusy)
      .background(.black)
      .navigationTitle(capture.review == nil ? Text(verbatim: "") : Text("Page \(capture.pageNumber)"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if capture.review != nil { reviewBar } else if !capture.isFinishing { cameraBar }
      }
    }
    .overlay {
      if let progress = capture.progress {
        ProgressView { Text(progress.text) }
          .padding()
          .background(.regularMaterial, in: .rect(cornerRadius: 16))
          .modifier(ShownAfterOneSecond())
      }
    }
    .preferredColorScheme(.dark)
    .sheet(isPresented: $isChoosingPage) { PageChooser(capture: capture) }
    .alert(
      capture.failure.map { Text($0.title) } ?? Text(verbatim: ""),
      isPresented: Binding { capture.failure != nil } set: { if !$0 { capture.failure = nil } },
      presenting: capture.failure
    ) { failure in
      if failure.canRetryFinish {
        Button("Retry", action: finish)
        Button("Cancel", role: .cancel) {}
      } else {
        Button("OK") {}
      }
    } message: {
      Text($0.message)
    }
    .sensoryFeedback(.error, trigger: capture.failure) { $1 != nil }
    .sensoryFeedback(.impact(flexibility: .rigid), trigger: capture.review == nil) { !$1 }
    .task {
      guard capture.canChangePages else { return await app.finishCapture() }
      await capture.processPages()
      await capture.startCamera()
    }
    .onDisappear { capture.camera.stop() }
  }

  private var controls: some View {
    HStack {
      Group {
        if let last = capture.draft.pages.last {
          Button { isChoosingPage = true } label: {
            HStack {
              Thumbnail(page: last.shot).frame(width: 44, height: 58)
              Text(capture.draft.pages.count, format: .number)
            }
          }
          .disabled(!capture.canChangePages)
          .accessibilityLabel("\(capture.draft.pages.count) pages")
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      Button("Take Photo") { Task { await capture.takePhoto() } }
        .buttonStyle(ShutterStyle())
        .disabled(!capture.canTakePhoto)
      Group {
        if !capture.draft.pages.isEmpty {
          Button("Finish", action: finish)
            .buttonStyle(.bordered)
            .controlSize(.large)
        }
      }
      .frame(maxWidth: .infinity, alignment: .trailing)
    }
    .buttonStyle(.plain)
    .font(.headline)
    .padding()
    // Like the system bars, which stop growing so that their buttons fit.
    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
  }

  @ToolbarContentBuilder private var cameraBar: some ToolbarContent {
    ToolbarItem(placement: .cancellationAction) {
      if capture.replacing != nil {
        Button("Cancel") { Task { await capture.cancelReplacing() } }.disabled(capture.isBusy)
      } else {
        closeButton
      }
    }
    ToolbarItemGroup(placement: .topBarTrailing) {
      let hasSound = capture.hasSound
      Toggle(
        "Sound", systemImage: hasSound ? "speaker.wave.2.fill" : "speaker.slash.fill",
        isOn: Binding { hasSound } set: { capture.hasSound = $0 })
      if capture.camera.hasTorch, capture.canChangePages {
        let isOn = capture.isTorchOn
        Toggle(
          "Torch", systemImage: isOn ? "flashlight.on.fill" : "flashlight.off.fill",
          isOn: Binding { isOn } set: { on in Task { await capture.setTorch(on: on) } })
          .disabled(capture.cameraStatus != .ready || capture.isBusy)
      }
    }
  }

  private var closeButton: some View {
    Button("Close", systemImage: "xmark") {
      if capture.draft.pageCount == 0 { Task { await app.closeCapture() } } else { isClosing = true }
    }
    .disabled(capture.isBusy)
    .confirmationDialog("Keep this scan for later?", isPresented: $isClosing, titleVisibility: .visible) {
      Button("Discard", role: .destructive) { Task { await app.discardCapture() } }
      Button("Keep") { Task { await app.closeCapture() } }
    } message: {
      if let warning = capture.draft.discardWarning { Text(warning) }
    }
  }

  @ToolbarContentBuilder private var reviewBar: some ToolbarContent {
    if capture.replacing != nil {
      ToolbarItem(placement: .cancellationAction) {
        Button("Cancel") { Task { await capture.cancelReplacing() } }.disabled(capture.isBusy)
      }
    }
    ToolbarItemGroup(placement: .bottomBar) {
      // Limited, because iOS moves Finish into an overflow menu when the three names do not fit.
      Group {
        Button("Retake") { Task { await capture.retake() } }
        Spacer()
        Button("Next Page") { Task { await capture.acceptPage() } }
        Spacer()
        Button("Finish", action: finish).buttonStyle(.borderedProminent)
      }
      .disabled(capture.isBusy)
      .dynamicTypeSize(...DynamicTypeSize.large)
    }
  }

  private func finish() { Task { await app.finishCapture() } }
}

extension Capture.Progress {
  fileprivate var text: LocalizedStringKey {
    switch self {
    case .preparing: "Preparing pages…"
    case .saving(let page, let total): "Page \(page) of \(total)"
    }
  }
}

private struct Viewfinder: View {
  let capture: Capture
  @Environment(\.openURL) private var openURL

  var body: some View {
    CameraPreview(view: capture.camera.preview)
      .opacity(isLive ? (capture.stage == .takingPhoto ? 0.5 : 1) : 0)
      .accessibilityHidden(true)
      .overlay {
        if capture.canChangePages {
          cameraNotice
        } else {
          notice(Text("Saving has started, so you cannot add photos. Tap Finish to try again.")) {}
        }
      }
      .overlay(alignment: .bottom) {
        if let status {
          Text(status)
            .font(.subheadline)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(.regularMaterial, in: .rect(cornerRadius: 16))
            .padding()
        }
      }
  }

  @ViewBuilder private var cameraNotice: some View {
    switch capture.cameraStatus {
    case .refused:
      notice(Text("Camera access is off.")) {
        Button("Open Settings") {
          if let settings = URL(string: UIApplication.openSettingsURLString) { openURL(settings) }
        }
      }
    case .failed(let error):
      notice(Text(error.localizedDescription)) {
        Button("Retry") { Task { await capture.startCamera() } }
      }
    case .opening, .ready:
      EmptyView()
    }
  }

  private var isLive: Bool { capture.cameraStatus == .ready && capture.canChangePages }

  private var status: LocalizedStringKey? {
    guard capture.canChangePages, capture.progress == nil else { return nil }
    switch capture.cameraStatus {
    case .refused, .failed: return nil
    case .opening: return "Opening camera…"
    case .ready: break
    }
    return switch capture.stage {
    case .takingPhoto: "Hold still"
    case .findingCorners: "Finding corners…"
    case nil:
      if capture.isPreparing {
        "Preparing pages…"
      } else if capture.replacing != nil {
        "Retake page \(capture.pageNumber)"
      } else {
        nil
      }
    }
  }

  private func notice(_ text: Text, @ViewBuilder action: () -> some View) -> some View {
    VStack(spacing: 16) {
      text.multilineTextAlignment(.center)
      action().buttonStyle(.bordered).controlSize(.large)
    }
    .padding()
  }
}

private struct CameraPreview: UIViewRepresentable {
  let view: UIView

  func makeUIView(context: Context) -> UIView { view }

  func updateUIView(_: UIView, context: Context) {}

  // An image view would ask for the size of its photo.
  func sizeThatFits(_ proposal: ProposedViewSize, uiView: UIView, context: Context) -> CGSize? {
    proposal.replacingUnspecifiedDimensions()
  }
}

private struct ShutterStyle: ButtonStyle {
  @Environment(\.isEnabled) private var isEnabled

  func makeBody(configuration: Configuration) -> some View {
    Circle()
      .fill(.white)
      .padding(6)
      .scaleEffect(configuration.isPressed ? 0.9 : 1)
      .overlay { Circle().strokeBorder(.white, lineWidth: 3) }
      .frame(width: 76, height: 76)
      .opacity(isEnabled ? 1 : 0.4)
      .contentShape(.circle)
      .accessibilityRepresentation { configuration.label }
  }
}

private struct PageChooser: View {
  let capture: Capture
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        PageGrid {
          ForEach(Array(capture.draft.pages.enumerated()), id: \.element.shot) { index, page in
            Button {
              dismiss()
              Task { await capture.reviewPage(at: index) }
            } label: {
              tile(page, number: capture.draft.position(ofPageAt: index))
            }
            .buttonStyle(.plain)
          }
        }
        .padding()
      }
      .navigationTitle("Pages")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close", systemImage: "xmark") { dismiss() }
        }
      }
    }
  }

  private func tile(_ page: DraftPage, number: Int) -> some View {
    VStack(spacing: 8) {
      PageTile(page: page.shot)
      Text("Page \(number)").font(.subheadline)
      if capture.queueStatus.failedPages.contains(number) {
        Label("Could not prepare", systemImage: "exclamationmark.triangle.fill")
          .font(.subheadline)
          .foregroundStyle(.red)
      }
    }
  }
}
