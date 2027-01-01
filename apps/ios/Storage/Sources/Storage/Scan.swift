import Foundation

/// A scan kept in the app's storage. `pages` are the page JPEGs, in order.
public struct Scan: Identifiable, Equatable, Sendable {
  public static let maxNameLength = 56

  /// The creation time in milliseconds, which is also the folder name.
  public let id: String
  /// The base name for exported files.
  public var name: String
  public var pages: [URL]

  public init(id: String, name: String, pages: [URL]) {
    self.id = id
    self.name = name
    self.pages = pages
  }

  /// The name shown on screen: a short date until the user names the scan.
  public func title(now: Date = Date()) -> String {
    let date = Self.date(id: id)
    guard name == Self.defaultName(for: date) else { return name }
    let parts = DateParts(date)
    let year = parts.year == DateParts(now).year ? "" : " \(parts.year)"
    return "\(parts.day) \(Self.months[parts.month - 1])\(year), \(pad(parts.hour)):\(pad(parts.minute))"
  }

  /// "Scan 2026-11-03 19.42"
  static func defaultName(for date: Date) -> String {
    let parts = DateParts(date)
    return "Scan \(parts.year)-\(pad(parts.month))-\(pad(parts.day)) \(pad(parts.hour)).\(pad(parts.minute))"
  }

  static func defaultName(id: String) -> String { defaultName(for: date(id: id)) }

  static func isID(_ text: String) -> Bool {
    !text.isEmpty && text.utf8.allSatisfy { (UInt8(ascii: "0")...UInt8(ascii: "9")).contains($0) }
  }

  private static func date(id: String) -> Date { Date(timeIntervalSince1970: (Double(id) ?? 0) / 1000) }

  private static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
}

private func pad(_ number: Int) -> String { number < 10 ? "0\(number)" : "\(number)" }

private struct DateParts {
  let year, month, day, hour, minute: Int

  init(_ date: Date) {
    // The phone's own calendar can be Buddhist or Japanese, and names always use Gregorian years.
    let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day, .hour, .minute], from: date)
    year = parts.year ?? 0
    month = parts.month ?? 1
    day = parts.day ?? 1
    hour = parts.hour ?? 0
    minute = parts.minute ?? 0
  }
}

extension String {
  /// Trims what JavaScript's `trim` does, because the Expo app decided with it which stored names are blank.
  var trimmedLikeJavaScript: String {
    func isBlank(_ scalar: Unicode.Scalar) -> Bool {
      scalar == "\u{FEFF}" || (scalar.properties.isWhitespace && scalar != "\u{85}")
    }
    let start = unicodeScalars.drop(while: isBlank)
    guard let last = start.lastIndex(where: { !isBlank($0) }) else { return "" }
    return String(start[...last])
  }
}
