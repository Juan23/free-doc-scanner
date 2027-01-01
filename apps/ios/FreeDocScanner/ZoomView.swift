import SwiftUI
import UIKit

/// Fits a page in the space and lets the user pinch, double-tap, pan and hold it.
struct ZoomView<Content: View>: UIViewRepresentable {
  let pageSize: CGSize
  @Binding var isZoomed: Bool
  @Binding var isHeld: Bool
  @ViewBuilder let content: Content

  func makeUIView(context: Context) -> ZoomScrollView { ZoomScrollView(page: page.makeContentView()) }

  func updateUIView(_ view: ZoomScrollView, context: Context) {
    view.onZoom = { if isZoomed != $0 { isZoomed = $0 } }
    view.onHold = { isHeld = $0 }
    view.page.configuration = page
    view.pageSize = pageSize
  }

  private var page: some UIContentConfiguration { UIHostingConfiguration { content }.margins(.all, 0) }
}

final class ZoomScrollView: UIScrollView, UIScrollViewDelegate, UIGestureRecognizerDelegate {
  private static let margin = 16.0
  private static let doubleTapScale = 2.0

  var onZoom: (_ isZoomed: Bool) -> Void = { _ in }
  var onHold: (_ isHeld: Bool) -> Void = { _ in }
  private let hold = UILongPressGestureRecognizer()
  let page: any UIView & UIContentView
  var pageSize = CGSize.zero {
    didSet { if pageSize != oldValue { setNeedsLayout() } }
  }

  private var laidOut: (page: CGSize, space: CGSize) = (.zero, .zero)

  init(page: any UIView & UIContentView) {
    self.page = page
    super.init(frame: .zero)
    delegate = self
    maximumZoomScale = 3
    isScrollEnabled = false
    showsHorizontalScrollIndicator = false
    showsVerticalScrollIndicator = false
    contentInsetAdjustmentBehavior = .never
    addSubview(page)
    let doubleTap = UITapGestureRecognizer(target: self, action: #selector(toggleZoom))
    doubleTap.numberOfTapsRequired = 2
    addGestureRecognizer(doubleTap)
    hold.addTarget(self, action: #selector(holdChanged))
    hold.delegate = self
    addGestureRecognizer(hold)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  override func layoutSubviews() {
    super.layoutSubviews()
    if laidOut != (pageSize, bounds.size) {
      laidOut = (pageSize, bounds.size)
      fitPage()
    }
  }

  /// A hold must not stop a page swipe, a pan or a pinch.
  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
    gesture === hold
  }

  func scrollViewWillBeginZooming(_ scrollView: UIScrollView, with view: UIView?) {
    // Turning a gesture off cancels it.
    hold.isEnabled = false
    hold.isEnabled = true
  }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? { page }

  func scrollViewDidZoom(_ scrollView: UIScrollView) {
    let isZoomed = zoomScale > minimumZoomScale
    isScrollEnabled = isZoomed
    centrePage()
    onZoom(isZoomed)
  }

  private func fitPage() {
    guard pageSize.width > 0, pageSize.height > 0 else { return }
    zoomScale = minimumZoomScale
    let scale = min((bounds.width - 2 * Self.margin) / pageSize.width, (bounds.height - 2 * Self.margin) / pageSize.height)
    guard scale > 0 else { return }
    page.frame = CGRect(x: 0, y: 0, width: pageSize.width * scale, height: pageSize.height * scale)
    contentSize = page.frame.size
    centrePage()
  }

  private func centrePage() {
    let x = max(0, (bounds.width - contentSize.width) / 2)
    let y = max(0, (bounds.height - contentSize.height) / 2)
    contentInset = UIEdgeInsets(top: y, left: x, bottom: y, right: x)
    if !isZooming, zoomScale == minimumZoomScale { contentOffset = CGPoint(x: -x, y: -y) }
  }

  @objc private func holdChanged() {
    switch hold.state {
    case .began: onHold(true)
    case .ended, .cancelled, .failed: onHold(false)
    default: break
    }
  }

  @objc private func toggleZoom(_ tap: UITapGestureRecognizer) {
    guard zoomScale == minimumZoomScale else { return setZoomScale(minimumZoomScale, animated: true) }
    let size = CGSize(width: bounds.width / Self.doubleTapScale, height: bounds.height / Self.doubleTapScale)
    let centre = tap.location(in: page)
    zoom(to: CGRect(x: centre.x - size.width / 2, y: centre.y - size.height / 2, width: size.width, height: size.height), animated: true)
  }
}
