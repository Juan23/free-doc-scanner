import Foundation
import Testing
@testable import Storage

extension PhotoLibrary {
  static let unreachable = PhotoLibrary(requestAddAccess: { false }, add: { _, _ in throw InjectedFailure() })
}

@StorageActor
struct PhotosTests {
  let box: Sandbox
  let scan: Scan
  let added = Recorder<String>()

  init() throws {
    box = try Sandbox()
    scan = Scan(id: "1", name: "Tax/2026", pages: [1, 2, 3].map { [box] in box.url("p\($0).jpg") })
  }

  private func exporter(access: Bool = true, failAt name: String? = nil) -> Exporter {
    let photos = PhotoLibrary(requestAddAccess: { access }, add: { [added] page, fileName in
      if page.lastPathComponent == name { throw InjectedFailure() }
      added.values.append("\(page.lastPathComponent) as \(fileName)")
    })
    return Exporter(folder: box.url("exports"), processor: box.processor, photos: photos)
  }

  @Test func savesPickedPagesInPageOrderAndEveryPageWhenNoneArePicked() {
    #expect(scan.pagesToSave(picked: [scan.pages[2], scan.pages[0]]) == [scan.pages[0], scan.pages[2]])
    #expect(scan.pagesToSave(picked: []) == scan.pages)
  }

  @Test func namesEachJPEGByItsPositionInTheFullScan() async throws {
    let progress = Recorder<[Int]>()
    let result = try await exporter().saveJPEGs(of: [scan.pages[0], scan.pages[2]], in: scan) { progress.values.append([$0, $1]) }
    #expect(result == .saved)
    #expect(added.values == ["p1.jpg as Tax-2026 p1.jpg", "p3.jpg as Tax-2026 p3.jpg"])
    #expect(progress.values == [[1, 2], [2, 2]])
  }

  @Test func addsNothingWithoutAccess() async throws {
    #expect(try await exporter(access: false).saveJPEGs(of: scan.pages, in: scan) == .denied)
    #expect(added.values == [])
  }

  @Test func stopsAtAFailedPageAndReturnsThePagesNotInPhotos() async throws {
    let result = try await exporter(failAt: "p2.jpg").saveJPEGs(of: scan.pages, in: scan)
    #expect(result == .partial(remaining: [scan.pages[1], scan.pages[2]]))
    #expect(added.values.count == 1)
  }

  @Test func throwsTheErrorWhenTheFirstPageFails() async throws {
    await #expect(throws: InjectedFailure.self) {
      try await exporter(failAt: "p1.jpg").saveJPEGs(of: scan.pages, in: scan)
    }
  }
}
