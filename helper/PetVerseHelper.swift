// PetVerse macOS helper.
// Prints one JSON line per second with the on-screen app windows (so pets
// can sit on them) and the frontmost app (for Focus Mode). Window bounds and
// app names need no extra permission. Window titles are never read.
import AppKit
import CoreGraphics
import Foundation

let ignorePid = CommandLine.arguments.count > 1 ? Int32(CommandLine.arguments[1]) ?? -1 : -1
setvbuf(stdout, nil, _IOLBF, 0)

func snapshot() {
    var windows: [[String: Any]] = []
    let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    if let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] {
        for w in list {
            guard let layer = w[kCGWindowLayer as String] as? Int, layer == 0,
                  let pid = w[kCGWindowOwnerPID as String] as? Int32, pid != ignorePid,
                  let b = w[kCGWindowBounds as String] as? [String: CGFloat],
                  let alpha = w[kCGWindowAlpha as String] as? CGFloat, alpha > 0.1 else { continue }
            windows.append([
                "id": w[kCGWindowNumber as String] as? Int ?? 0,
                "owner": w[kCGWindowOwnerName as String] as? String ?? "",
                "x": b["X"] ?? 0, "y": b["Y"] ?? 0, "w": b["Width"] ?? 0, "h": b["Height"] ?? 0,
            ])
        }
    }
    let front = NSWorkspace.shared.frontmostApplication
    let out: [String: Any] = [
        "windows": windows,
        "front": front?.localizedName ?? "",
        "frontBundle": front?.bundleIdentifier ?? "",
    ]
    if let data = try? JSONSerialization.data(withJSONObject: out), let s = String(data: data, encoding: .utf8) {
        print(s)
    }
}

// Quit when the parent app goes away (stdin closes).
FileHandle.standardInput.readabilityHandler = { h in
    if h.availableData.isEmpty { exit(0) }
}

snapshot()
Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { _ in snapshot() }
RunLoop.main.run()
