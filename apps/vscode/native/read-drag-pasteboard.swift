import AppKit
import Foundation

let args = Array(CommandLine.arguments.dropFirst())
let pb: NSPasteboard =
  (args.first == "general" || args.first == "clipboard")
  ? .general
  : NSPasteboard(name: .drag)
var paths: [String] = []

let filenamesType = NSPasteboard.PasteboardType("NSFilenamesPboardType")
if let rawPaths = pb.propertyList(forType: filenamesType) as? [String], !rawPaths.isEmpty {
  paths = rawPaths
} else if let urls = pb.readObjects(
  forClasses: [NSURL.self],
  options: [.urlReadingFileURLsOnly: true]
) as? [URL] {
  paths = urls.map { $0.standardizedFileURL.path }
}

let data = try JSONSerialization.data(withJSONObject: paths, options: [])
if let output = String(data: data, encoding: .utf8) {
  print(output)
} else {
  print("[]")
}
