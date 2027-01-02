import Foundation
import ImageIO
import Testing
@testable import Storage

func blankJPEG(_ width: Int, _ height: Int, space: CFString = CGColorSpace.sRGB, paint: CGColor = .white) throws -> Data {
  let space = try #require(CGColorSpace(name: space))
  let alpha: CGImageAlphaInfo = space.model == .rgb ? .noneSkipLast : .none
  let context = try #require(CGContext(
    data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: alpha.rawValue
  ))
  context.setFillColor(paint)
  context.fill(CGRect(x: 0, y: 0, width: width, height: height))
  let data = NSMutableData()
  let destination = try #require(CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil))
  CGImageDestinationAddImage(destination, try #require(context.makeImage()), nil)
  try #require(CGImageDestinationFinalize(destination))
  return data as Data
}

@StorageActor
struct PDFTests {
  let box: Sandbox
  let exporter: Exporter
  let pages: [URL]

  init() throws {
    box = try Sandbox()
    exporter = Exporter(folder: box.url("exports"), processor: box.processor, photos: .unreachable)
    pages = [1, 2, 3].map { [box] in box.url("p\($0).jpg") }
  }

  private func export(_ jpegs: Data...) async throws -> CGPDFDocument {
    for (jpeg, page) in zip(jpegs, pages) { try jpeg.write(to: page) }
    let used = Array(pages.prefix(jpegs.count))
    let url = try await exporter.makePDF(of: used, in: Scan(id: "1", name: "Bills", pages: used))
    return try #require(CGPDFDocument(url as CFURL))
  }

  private func image(_ document: CGPDFDocument, page number: Int) throws -> (size: [Int], jpeg: Data) {
    var resources: CGPDFDictionaryRef?, images: CGPDFDictionaryRef?, stream: CGPDFStreamRef?
    CGPDFDictionaryGetDictionary(try #require(document.page(at: number)?.dictionary), "Resources", &resources)
    CGPDFDictionaryGetDictionary(try #require(resources), "XObject", &images)
    CGPDFDictionaryGetStream(try #require(images), "Im0", &stream)
    let found = try #require(stream), dictionary = try #require(CGPDFStreamGetDictionary(found))
    var width = 0, height = 0, format = CGPDFDataFormat.raw
    CGPDFDictionaryGetInteger(dictionary, "Width", &width)
    CGPDFDictionaryGetInteger(dictionary, "Height", &height)
    let jpeg = try #require(CGPDFStreamCopyData(found, &format))
    #expect(format == .jpegEncoded)
    return ([width, height], jpeg as Data)
  }

  private func size(_ document: CGPDFDocument, page number: Int) throws -> [Double] {
    let box = try #require(document.page(at: number)).getBoxRect(.mediaBox)
    return [box.width, box.height].map { (Double($0) * 100).rounded() / 100 }
  }

  @Test func givesEachPageAPaperSizeThatSuitsItsShapeAndKeepsItsJPEG() async throws {
    let jpegs = [try blankJPEG(800, 400), try blankJPEG(1000, 2000), try blankJPEG(1000, 2010)]
    let pdf = try await export(jpegs[0], jpegs[1], jpegs[2])
    #expect(pdf.numberOfPages == 3)
    #expect(try size(pdf, page: 1) == [841.89, 595.28])
    #expect(try size(pdf, page: 2) == [595.28, 841.89])
    #expect(try size(pdf, page: 3) == [595.28, 1196.51])
    for number in 1...3 { #expect(try image(pdf, page: number).jpeg == jpegs[number - 1]) }
  }

  @Test func limitsTheImageTo250DotsPerInchOfItsDrawnWidth() async throws {
    let slightlyFiner = try blankJPEG(2100, 2800)
    let pdf = try await export(try blankJPEG(3024, 4032), try blankJPEG(3024, 4838), slightlyFiner)
    #expect(try image(pdf, page: 1).size == [2067, 2756])
    #expect(try image(pdf, page: 2).size == [1827, 2923])
    #expect(try image(pdf, page: 3).jpeg == slightlyFiner)
  }

  @Test(arguments: [false, true]) func drawsTheImageCentredInItsOwnColours(isCMYK: Bool) async throws {
    let space = isCMYK ? CGColorSpace.genericCMYK : CGColorSpace.sRGB
    let cyan = isCMYK
      ? CGColor(genericCMYKCyan: 1, magenta: 0, yellow: 0, black: 0, alpha: 1)
      : CGColor(srgbRed: 0, green: 1, blue: 1, alpha: 1)
    let pdf = try await export(try blankJPEG(800, 400, space: space, paint: cyan))
    let rows = 595
    let context = try #require(CGContext(
      data: nil, width: 1, height: rows, bitsPerComponent: 8, bytesPerRow: 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
    ))
    context.setFillColor(.white)
    context.fill(CGRect(x: 0, y: 0, width: 1, height: rows))
    context.translateBy(x: -400, y: 0)
    context.drawPDFPage(try #require(pdf.page(at: 1)))
    let pixels = try #require(context.data).assumingMemoryBound(to: UInt8.self)
    let isCyan = (0..<rows).map { pixels[$0 * 4] < 100 && pixels[$0 * 4 + 2] > 150 }
    #expect([80, 95, 500, 515].map { isCyan[$0] } == [false, true, true, false])
  }

  @Test(arguments: [
    ("Bills", "Bills.pdf"),
    (" Tax/2026: 50%\n#1. ", "Tax-2026- 50---1.pdf"),
    (" ... ", "Scan.pdf"),
  ])
  func namesTheFileAfterTheScanWithoutReservedCharacters(name: String, file: String) async throws {
    try blankJPEG(10, 10).write(to: pages[0])
    let url = try await exporter.makePDF(of: [pages[0]], in: Scan(id: "1", name: name, pages: pages))
    #expect(url.lastPathComponent == file)
  }

  @Test func countsThePagesAndRemovesThePartialFileWhenOneCannotBeRead() async throws {
    try blankJPEG(10, 10).write(to: pages[0])
    try box.put("p2.jpg", "not a picture")
    let progress = Recorder<[Int]>()
    await #expect(throws: StorageError.self) {
      try await exporter.makePDF(of: pages, in: Scan(id: "1", name: "Bills", pages: pages)) { progress.values.append([$0, $1]) }
    }
    #expect(progress.values == [[1, 3], [2, 3]])
    #expect(box.names("exports") == [])
  }

  @Test func removesTheTemporaryFilesOfTheExpoAppAndNothingElse() throws {
    try box.put("Caches/DocumentScanner/Bills.pdf")
    try box.put("Caches/Camera/shot.jpg")
    try box.put("Caches/other/kept")
    exporter.removeExpoFiles(from: box.url("Caches"))
    #expect(box.names("Caches") == ["other"])
  }

  @Test func removesExportsAndNothingElse() throws {
    try box.put("exports/Bills.pdf")
    try box.put("p1.jpg")
    exporter.removeFiles()
    #expect(box.names("") == ["p1.jpg"])
    exporter.removeFiles()
  }
}
