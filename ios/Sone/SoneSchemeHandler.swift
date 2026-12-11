import Foundation
import UniformTypeIdentifiers
import WebKit

/// Zero-network custom WKURLSchemeHandler serving bundled Sone web assets
/// from `Sone.app/WebDist/` under the stable `sone://app/` origin.
/// Uses memory-mapped reads and sliced FileHandle reads for HTTP Range streaming.
final class SoneSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "sone"
    static let entryURL = URL(string: "sone://app/index.html")!

    private let webRootURL: URL

    init(webRootURL: URL) {
        self.webRootURL = webRootURL.standardizedFileURL
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: any WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }

        var relativePath = url.path
        if relativePath.isEmpty || relativePath == "/" {
            relativePath = "/index.html"
        }
        if relativePath.hasPrefix("/") {
            relativePath.removeFirst()
        }

        var fileURL = webRootURL.appendingPathComponent(relativePath).standardizedFileURL

        guard fileURL.path.hasPrefix(webRootURL.path) else {
            respond(status: 403, mime: "text/plain", data: Data("Forbidden".utf8), url: url, task: urlSchemeTask)
            return
        }

        var isDir: ObjCBool = false
        if !FileManager.default.fileExists(atPath: fileURL.path, isDirectory: &isDir) || isDir.boolValue {
            if fileURL.pathExtension.isEmpty {
                fileURL = webRootURL.appendingPathComponent("index.html")
            } else {
                respond(status: 404, mime: "text/plain", data: Data("Not Found".utf8), url: url, task: urlSchemeTask)
                return
            }
        }

        let mime = mimeType(for: fileURL)

        if let rangeHeader = urlSchemeTask.request.value(forHTTPHeaderField: "Range"),
           let attrs = try? FileManager.default.attributesOfItem(atPath: fileURL.path),
           let totalLength = (attrs[.size] as? NSNumber)?.intValue,
           let (start, end) = parseByteRange(rangeHeader, totalLength: totalLength),
           let handle = try? FileHandle(forReadingFrom: fileURL) {
            defer { try? handle.close() }
            let count = end - start + 1
            if (try? handle.seek(toOffset: UInt64(start))) != nil,
               let slice = try? handle.read(upToCount: count) {
                let headers: [String: String] = [
                    "Content-Type": mime,
                    "Content-Length": "\(slice.count)",
                    "Accept-Ranges": "bytes",
                    "Content-Range": "bytes \(start)-\(start + slice.count - 1)/\(totalLength)",
                    "Cache-Control": "no-cache",
                ]
                if let response = HTTPURLResponse(url: url, statusCode: 206, httpVersion: "HTTP/1.1", headerFields: headers) {
                    urlSchemeTask.didReceive(response)
                    urlSchemeTask.didReceive(slice)
                    urlSchemeTask.didFinish()
                    return
                }
            }
        }

        guard let fullData = try? Data(contentsOf: fileURL, options: .mappedIfSafe) else {
            respond(status: 404, mime: "text/plain", data: Data("Not Found".utf8), url: url, task: urlSchemeTask)
            return
        }

        respond(status: 200, mime: mime, data: fullData, url: url, task: urlSchemeTask)
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: any WKURLSchemeTask) {
        // Synchronous local bundle reads finish immediately.
    }

    private func respond(
        status: Int,
        mime: String,
        data: Data,
        url: URL,
        task: any WKURLSchemeTask
    ) {
        let headers: [String: String] = [
            "Content-Type": mime,
            "Content-Length": "\(data.count)",
            "Accept-Ranges": "bytes",
            "Cache-Control": "no-cache",
        ]
        if let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers) {
            task.didReceive(response)
            task.didReceive(data)
            task.didFinish()
        } else {
            task.didFailWithError(URLError(.cannotParseResponse))
        }
    }

    private func parseByteRange(_ header: String, totalLength: Int) -> (Int, Int)? {
        guard totalLength > 0, header.hasPrefix("bytes=") else { return nil }
        let spec = header.dropFirst("bytes=".count).split(separator: ",").first ?? ""
        let parts = spec.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 2 else { return nil }

        let startStr = String(parts[0]).trimmingCharacters(in: .whitespaces)
        let endStr = String(parts[1]).trimmingCharacters(in: .whitespaces)

        if let start = Int(startStr) {
            let end = Int(endStr) ?? (totalLength - 1)
            let clampedEnd = min(end, totalLength - 1)
            guard start >= 0 && start <= clampedEnd else { return nil }
            return (start, clampedEnd)
        }
        return nil
    }

    private func mimeType(for url: URL) -> String {
        switch url.pathExtension.lowercased() {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json", "webmanifest": return "application/json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "mp3": return "audio/mpeg"
        case "wav": return "audio/wav"
        case "ogg": return "audio/ogg"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "ttf": return "font/ttf"
        case "otf": return "font/otf"
        case "ico": return "image/x-icon"
        default:
            if let utType = UTType(filenameExtension: url.pathExtension),
               let preferred = utType.preferredMIMEType {
                return preferred
            }
            return "application/octet-stream"
        }
    }
}
