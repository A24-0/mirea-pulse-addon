import PDFKit
import Vision

guard let doc = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1])) else { exit(1) }
let started = Date()
for i in 0..<min(doc.pageCount, 60) {
    if i > 0 { print("\u{000C}") }
    autoreleasepool {
        guard let page = doc.page(at: i) else { return }
        if let text = page.string, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            print(text)
            return
        }
        guard i < 20 && Date().timeIntervalSince(started) < 12 else { return }
        let image = page.thumbnail(of: CGSize(width: 1400, height: 1800), for: .mediaBox)
        guard let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return }
        let request = VNRecognizeTextRequest()
        request.recognitionLanguages = ["ru-RU", "en-US"]
        try? VNImageRequestHandler(cgImage: cg).perform([request])
        for observation in request.results ?? [] {
            if let text = observation.topCandidates(1).first?.string { print(text) }
        }
    }
}
