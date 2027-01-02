import Foundation
import ImageIO

/// A page's JPEG with the facts that a PDF states about it.
struct PageJPEG {
  let data: Data
  let width, height: Int
  let colorSpace: String

  init(_ data: Data) throws {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
      CGImageSourceGetType(source) == "public.jpeg" as CFString,
      let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = facts[kCGImagePropertyPixelWidth] as? Int,
      let height = facts[kCGImagePropertyPixelHeight] as? Int,
      let model = facts[kCGImagePropertyColorModel] as? String
    else { throw StorageError("unreadable page") }
    self.data = data
    self.width = width
    self.height = height
    // JPEG programs store CMYK inverted.
    colorSpace = model == "CMYK" ? "DeviceCMYK /Decode [1 0 1 0 1 0 1 0]" : "Device\(model)"
  }
}

/// The paper for one page and the size of the image centred on it, in points.
struct PDFLayout {
  private static let a4 = (short: 595.28, long: 841.89)
  private static let pointsPerInch = 72.0
  // Small print stays as sharp as the page's own pixels at 250 dpi; 150 softens Chinese strokes.
  private static let maxDPI = 250.0
  // Shrinking a page barely over the cap costs a lossy JPEG pass and saves almost nothing.
  private static let shrinkMargin = 1.05

  let paper, image: (width: Double, height: Double)

  init(width: Int, height: Int) {
    let (width, height) = (Double(width), Double(height))
    if height > 2 * width {
      // Receipts get taller pages so their text stays readable at A4 width.
      paper = (Self.a4.short, Self.a4.short * height / width)
    } else {
      paper = height >= width ? (Self.a4.short, Self.a4.long) : (Self.a4.long, Self.a4.short)
    }
    let scale = min(paper.width / width, paper.height / height)
    image = (width * scale, height * scale)
  }

  /// Nil when the image is not clearly finer than the dpi limit.
  func shrunkSize(width: Int, height: Int) -> (width: Int, height: Int)? {
    let maxWidth = (image.width / Self.pointsPerInch * Self.maxDPI).rounded()
    guard Double(width) > maxWidth * Self.shrinkMargin else { return nil }
    return (Int(maxWidth), Int((Double(height) * maxWidth / Double(width)).rounded()))
  }
}

/// Writes page by page, because a PDF from Core Graphics hides a full disk and promises nothing about the JPEG bytes.
struct PDFWriter {
  private static let catalogID = 1, pagesID = 2, firstPageObjectID = 3

  private let file: FileHandle
  private var offset = 0
  private var pageObjectOffsets: [Int] = []
  private var pageIDs: [Int] = []

  init(_ file: FileHandle) throws {
    self.file = file
    try write("%PDF-1.7\n")
    // Four high bytes mark the file as binary.
    try write(Data([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))
  }

  mutating func add(_ jpeg: PageJPEG, _ layout: PDFLayout) throws {
    let imageID = try beginPageObject()
    try write("""
      << /Type /XObject /Subtype /Image /Width \(jpeg.width) /Height \(jpeg.height) /BitsPerComponent 8 \
      /ColorSpace /\(jpeg.colorSpace) /Filter /DCTDecode /Length \(jpeg.data.count) >>
      stream

      """)
    try write(jpeg.data)
    try write("\nendstream\nendobj\n")

    let (paper, image) = (layout.paper, layout.image)
    let x = (paper.width - image.width) / 2, y = (paper.height - image.height) / 2
    let drawing = "q\n\(number(image.width)) 0 0 \(number(image.height)) \(number(x)) \(number(y)) cm\n/Im0 Do\nQ\n"
    let drawingID = try beginPageObject()
    try write("<< /Length \(drawing.utf8.count) >>\nstream\n\(drawing)endstream\nendobj\n")

    pageIDs.append(try beginPageObject())
    try write("""
      << /Type /Page /Parent \(Self.pagesID) 0 R /MediaBox [0 0 \(number(paper.width)) \(number(paper.height))] \
      /Resources << /XObject << /Im0 \(imageID) 0 R >> >> /Contents \(drawingID) 0 R >>
      endobj

      """)
  }

  mutating func finish() throws {
    let catalogOffset = offset
    try write("\(Self.catalogID) 0 obj\n<< /Type /Catalog /Pages \(Self.pagesID) 0 R >>\nendobj\n")
    let pagesOffset = offset
    let kids = pageIDs.map { "\($0) 0 R" }.joined(separator: " ")
    try write("\(Self.pagesID) 0 obj\n<< /Type /Pages /Kids [\(kids)] /Count \(pageIDs.count) >>\nendobj\n")

    let tableOffset = offset
    let offsets = [catalogOffset, pagesOffset] + pageObjectOffsets
    let rows = offsets.map { String(format: "%010ld 00000 n \n", $0) }.joined()
    try write("""
      xref
      0 \(offsets.count + 1)
      0000000000 65535 f \n\(rows)trailer
      << /Size \(offsets.count + 1) /Root \(Self.catalogID) 0 R >>
      startxref
      \(tableOffset)
      %%EOF

      """)
    try file.close()
  }

  private mutating func beginPageObject() throws -> Int {
    let id = Self.firstPageObjectID + pageObjectOffsets.count
    pageObjectOffsets.append(offset)
    try write("\(id) 0 obj\n")
    return id
  }

  private mutating func write(_ text: String) throws { try write(Data(text.utf8)) }

  private mutating func write(_ data: Data) throws {
    try file.write(contentsOf: data)
    offset += data.count
  }

  private func number(_ value: Double) -> String { String(format: "%.4f", value) }
}
