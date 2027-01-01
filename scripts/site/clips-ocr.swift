// 认图上的字（macOS 自带的 Vision）。每个参数一张图，输出一行 JSON 字符串数组。
import AppKit
import Foundation
import Vision

for path in CommandLine.arguments.dropFirst() {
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
    let texts = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    print(String(data: try JSONSerialization.data(withJSONObject: texts), encoding: .utf8)!)
}
