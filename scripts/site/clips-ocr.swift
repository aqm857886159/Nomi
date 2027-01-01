// 认图上的字（macOS 自带的 Vision）。每个参数一张图，输出一行 JSON 字符串数组；
// 第一个参数是 --boxes 时每条带位置 [字, 中心x, 中心y, 字高]（0–1，左上角为原点），挑封面要分清角标和字幕。
import AppKit
import Foundation
import Vision

var paths = Array(CommandLine.arguments.dropFirst())
let boxes = paths.first == "--boxes"
if boxes { paths.removeFirst() }

for path in paths {
    guard let image = NSImage(contentsOfFile: path), let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        FileHandle.standardError.write("读不了图：\(path)\n".data(using: .utf8)!)
        exit(1)
    }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    // 中文在前：英文在前时中文角标会被认成乱码
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = false
    try VNImageRequestHandler(cgImage: cg, options: [:]).perform([request])
    let texts: [Any] = (request.results ?? []).compactMap { result -> Any? in
        guard let text = result.topCandidates(1).first?.string else { return nil }
        if !boxes { return text }
        return [text, result.boundingBox.midX, 1 - result.boundingBox.midY, result.boundingBox.height] as [Any]
    }
    print(String(data: try JSONSerialization.data(withJSONObject: texts), encoding: .utf8)!)
}
