// What macOS says about desktops and windows, and the keys that move between desktops. Test machine only.
import AppKit
import CoreGraphics
@_silgen_name("CGSMainConnectionID") func CGSMainConnectionID() -> Int32
@_silgen_name("CGSCopyManagedDisplaySpaces") func CGSCopyManagedDisplaySpaces(_ c: Int32) -> Unmanaged<CFArray>
@_silgen_name("CGSCopySpacesForWindows") func CGSCopySpacesForWindows(_ c: Int32, _ mask: Int32, _ w: CFArray) -> Unmanaged<CFArray>?
let connection = CGSMainConnectionID()
func spaces() -> (current: Int, all: [[String: Any]]) {
    var current = 0, all: [[String: Any]] = []
    for display in CGSCopyManagedDisplaySpaces(connection).takeRetainedValue() as! [[String: Any]] {
        current = (display["Current Space"] as? [String: Any])?["ManagedSpaceID"] as? Int ?? 0
        for s in display["Spaces"] as? [[String: Any]] ?? [] { all.append(["id": s["ManagedSpaceID"] ?? 0, "type": s["type"] ?? -1, "pid": s["pid"] ?? 0]) }
    }
    return (current, all)
}
func name(_ pid: pid_t) -> String { NSRunningApplication(processIdentifier: pid)?.localizedName ?? "pid \(pid)" }
func windows(all: Bool) -> [[String: Any]] {
    let list = CGWindowListCopyWindowInfo(all ? [.optionAll] : [.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
    return list.compactMap { w in
        guard let id = w[kCGWindowNumber as String] as? Int, let owner = w[kCGWindowOwnerName as String] as? String else { return nil }
        let b = w[kCGWindowBounds as String] as? [String: Any] ?? [:]
        let on = w[kCGWindowIsOnscreen as String] as? Bool ?? false
        let s = CGSCopySpacesForWindows(connection, 7, [id] as CFArray)?.takeRetainedValue() as? [Int] ?? []
        return ["id": id, "owner": owner, "layer": w[kCGWindowLayer as String] ?? 0, "alpha": w[kCGWindowAlpha as String] ?? 1, "on": on, "spaces": s,
                "x": b["X"] ?? 0, "y": b["Y"] ?? 0, "w": b["Width"] ?? 0, "h": b["Height"] ?? 0]
    }
}
func state() -> [String: Any] {
    let s = spaces()
    let front = NSWorkspace.shared.frontmostApplication.map { $0.localizedName ?? "?" } ?? "none"
    let yap = windows(all: true).filter { ($0["owner"] as? String) == "Yap" && (($0["w"] as? Int ?? 0) > 40) }
    return ["space": s.current, "spaces": s.all, "front": front, "yap": yap]
}
func say(_ value: Any) { print(String(data: try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]), encoding: .utf8)!); fflush(stdout) }
let arguments = CommandLine.arguments
switch arguments.dropFirst().first ?? "" {
case "state": say(state())
case "onscreen": for w in windows(all: false) { say(w) }
case "trusted": print(AXIsProcessTrusted())
case "presentation": _ = NSApplication.shared; print(NSApp.currentSystemPresentationOptions.rawValue, NSScreen.main.map { "\($0.frame) \($0.visibleFrame)" } ?? "")
case "watch":
    // One line whenever the desktop, the front app or a Yap window changes.
    var last = ""; let start = Date()
    let end = Double(arguments.dropFirst(2).first ?? "10")!
    Timer.scheduledTimer(withTimeInterval: 0.02, repeats: true) { _ in
        var now = state(); now["spaces"] = nil
        let text = String(data: try! JSONSerialization.data(withJSONObject: now, options: [.sortedKeys]), encoding: .utf8)!
        if text != last { last = text; print(String(format: "%.3f", Date().timeIntervalSince(start)), text); fflush(stdout) }
        if Date().timeIntervalSince(start) > end { exit(0) }
    }
    RunLoop.main.run()
case "arrow":
    // Control + arrow, the keyboard's own way to the next desktop.
    let code: CGKeyCode = arguments[2] == "left" ? 123 : 124
    let source = CGEventSource(stateID: .hidSystemState)
    let flags: CGEventFlags = [.maskControl, .maskSecondaryFn, .maskNumericPad]
    let ctrl = CGEvent(keyboardEventSource: source, virtualKey: 59, keyDown: true)!; ctrl.flags = .maskControl; ctrl.type = .flagsChanged; ctrl.post(tap: .cghidEventTap); usleep(40000)
    for down in [true, false] { let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)!; e.flags = flags; e.post(tap: .cghidEventTap); usleep(40000) }
    let up = CGEvent(keyboardEventSource: source, virtualKey: 59, keyDown: false)!; up.flags = []; up.type = .flagsChanged; up.post(tap: .cghidEventTap); usleep(40000)
case "click", "rightclick":
    let p = CGPoint(x: Double(arguments[2])!, y: Double(arguments[3])!), right = arguments[1] == "rightclick"
    CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left)!.post(tap: .cghidEventTap); usleep(400000)
    CGEvent(mouseEventSource: nil, mouseType: right ? .rightMouseDown : .leftMouseDown, mouseCursorPosition: p, mouseButton: right ? .right : .left)!.post(tap: .cghidEventTap); usleep(80000)
    CGEvent(mouseEventSource: nil, mouseType: right ? .rightMouseUp : .leftMouseUp, mouseCursorPosition: p, mouseButton: right ? .right : .left)!.post(tap: .cghidEventTap); usleep(80000)
case "drag":
    let a = CGPoint(x: Double(arguments[2])!, y: Double(arguments[3])!), by = CGPoint(x: Double(arguments[4])!, y: Double(arguments[5])!)
    func mouse(_ type: CGEventType, _ p: CGPoint) { CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: p, mouseButton: .left)!.post(tap: .cghidEventTap); usleep(30000) }
    mouse(.mouseMoved, a); usleep(400000); mouse(.leftMouseDown, a)
    for step in 1...12 { mouse(.leftMouseDragged, CGPoint(x: a.x + by.x * Double(step) / 12, y: a.y + by.y * Double(step) / 12)) }
    mouse(.leftMouseUp, CGPoint(x: a.x + by.x, y: a.y + by.y))
case "fn":
    // The dictation key, held for a while.
    for down in [true, false] {
        let e = CGEvent(keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: 63, keyDown: down)!
        e.type = .flagsChanged; e.flags = down ? .maskSecondaryFn : []; e.post(tap: .cghidEventTap)
        if down { usleep(useconds_t(Double(arguments.dropFirst(2).first ?? "1.5")! * 1_000_000)) }
    }
default: print("?"); exit(2)
}
