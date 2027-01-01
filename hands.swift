// The visitor's hands and eyes on a test Mac: sets the sound devices, holds Fn, clicks and types with system events,
// and reads what windows show through Accessibility.
import AppKit
import ApplicationServices
import Carbon
import CoreAudio

let args = CommandLine.arguments
func fail(_ text: String) -> Never { FileHandle.standardError.write((text + "\n").data(using: .utf8)!); exit(1) }
func read(_ element: AXUIElement, _ name: String) -> AnyObject? { var value: AnyObject?; return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil }
func frame(_ element: AXUIElement) -> CGRect? {
    guard let p = read(element, "AXPosition"), let s = read(element, "AXSize") else { return nil }
    var point = CGPoint.zero, size = CGSize.zero
    AXValueGetValue(p as! AXValue, .cgPoint, &point); AXValueGetValue(s as! AXValue, .cgSize, &size)
    return CGRect(origin: point, size: size)
}
func apps(_ name: String) -> [NSRunningApplication] { NSWorkspace.shared.runningApplications.filter { $0.localizedName == name || $0.bundleIdentifier == name } }
func roots(_ name: String) -> [AXUIElement] {
    apps(name).flatMap { app -> [AXUIElement] in
        let e = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(e, 5)
        // Asked for once per app: an Electron app starts telling what its windows show a second or two after it was last
        // asked, so asking at every look kept it silent for good on a slow machine (Dec 29 2026).
        let asked = NSTemporaryDirectory() + "hands-reads-\(app.processIdentifier)"
        if !FileManager.default.fileExists(atPath: asked) { AXUIElementSetAttributeValue(e, "AXManualAccessibility" as CFString, kCFBooleanTrue); FileManager.default.createFile(atPath: asked, contents: nil); sleep(3) }
        let windows = (read(e, "AXWindows") as? [AXUIElement]) ?? [], children = (read(e, "AXChildren") as? [AXUIElement]) ?? []
        return windows + children.filter { c in (read(c, "AXRole") as? String) != "AXMenuBar" && !windows.contains(where: { CFEqual($0, c) }) }
    }
}
func name(_ e: AXUIElement) -> String { for key in ["AXTitle", "AXDescription", "AXValue"] { if let s = read(e, key) as? String, !s.isEmpty { return s } }; return "" }
// Safari calls a button that opens a dialog (aria-haspopup, as our checkout buttons are) a pop-up button.
// Everything in a window; a link or button without a name of its own is called by the text inside it.
func walk(_ e: AXUIElement, _ depth: Int = 0, _ visit: (AXUIElement, String) -> Bool) -> Bool {
    if depth > 60 { return false }
    if visit(e, (read(e, "AXRole") as? String) ?? "") { return true }
    for c in (read(e, "AXChildren") as? [AXUIElement]) ?? [] { if walk(c, depth + 1, visit) { return true } }
    return false
}
func inner(_ e: AXUIElement) -> String { var parts: [String] = []; _ = walk(e) { x, role in if role == "AXStaticText" { parts.append(name(x)) }; return false }; return parts.joined(separator: " ") }
// A control scrolled out of view has a size of zero until it is scrolled to: it counts when nothing in view is called that.
func find(_ app: String, _ wanted: String) -> AXUIElement? {
    var hit: AXUIElement?, beyond: AXUIElement?
    for root in roots(app) { if walk(root, 0, { e, role in
        if wanted.hasPrefix("#") { if (read(e, "AXDOMIdentifier") as? String) == String(wanted.dropFirst()), let f = frame(e) { if f.width > 1 && f.height > 1 { hit = e; return true }; beyond = beyond ?? e } }
        else if ["AXButton", "AXPopUpButton", "AXLink", "AXMenuItem", "AXMenuButton"].contains(role), let f = frame(e) {
            let own = name(e), n = own.isEmpty ? inner(e) : own
            if n == wanted || (wanted.hasSuffix("*") && n.hasPrefix(String(wanted.dropLast()))) { if f.width > 1 && f.height > 1 { hit = e; return true }; beyond = beyond ?? e }
        }
        return false }) { return hit } }
    return beyond
}
func post(_ e: CGEvent?) { e?.post(tap: .cghidEventTap) }
let source = CGEventSource(stateID: .hidSystemState)
func click(_ at: CGPoint) {
    post(CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: at, mouseButton: .left)); usleep(250_000)
    post(CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: at, mouseButton: .left)); usleep(70_000)
    post(CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: at, mouseButton: .left))
}
func property(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress { AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain) }

switch args.count > 1 ? args[1] : "" {
case "trusted": print(AXIsProcessTrusted())
case "sound":
    var address = property(1, kAudioHardwarePropertyDevices), size: UInt32 = 0
    AudioObjectGetPropertyDataSize(1, &address, 0, nil, &size)
    var ids = [AudioDeviceID](repeating: 0, count: Int(size) / 4); AudioObjectGetPropertyData(1, &address, 0, nil, &size, &ids)
    for id in ids {
        var a = property(id, kAudioObjectPropertyName), text: CFString = "" as CFString, n = UInt32(MemoryLayout<CFString>.size)
        _ = withUnsafeMutablePointer(to: &text) { AudioObjectGetPropertyData(id, &a, 0, nil, &n, $0) }
        guard (text as String) == args[2] else { continue }
        for selector in [kAudioHardwarePropertyDefaultInputDevice, kAudioHardwarePropertyDefaultOutputDevice] {
            var d = property(1, selector), device = id; let s = AudioObjectSetPropertyData(1, &d, 0, nil, 4, &device); if s != 0 { fail("could not choose \(args[2]): \(s)") }
        }
        print("sound goes through \(args[2])"); exit(0)
    }
    fail("no sound device \(args[2])")
case "fn":
    func fn(_ down: Bool) { let e = CGEvent(source: source); e?.type = .flagsChanged; e?.setIntegerValueField(.keyboardEventKeycode, value: 63); e?.flags = CGEventFlags(rawValue: down ? 0x800100 : 0x100); post(e) }
    fn(true); usleep(UInt32(args[2])! * 1000); fn(false); usleep(100_000)
case "press":   // press <modifier key codes, or -> <key code, or -> <ms held> [first]: as fingers do, modifiers first; "first" lets the first modifier go before the rest
    let bits: [Int64: UInt64] = [59: 0x40001, 58: 0x80020, 55: 0x100008, 56: 0x20002, 63: 0x800000]
    let held = args[2] == "-" ? [] : args[2].split(separator: ",").compactMap { Int64($0) }, codes = args[3] == "-" ? [] : args[3].split(separator: ",").compactMap { UInt16($0) }
    var flags: UInt64 = 0x100
    func modifier(_ code: Int64, _ down: Bool) { if down { flags |= bits[code]! } else { flags &= ~(bits[code]!) }; let e = CGEvent(source: source); e?.type = .flagsChanged; e?.setIntegerValueField(.keyboardEventKeycode, value: code); e?.flags = CGEventFlags(rawValue: flags); post(e); usleep(60_000) }
    func key(_ code: UInt16, _ down: Bool) { let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down); e?.flags = CGEventFlags(rawValue: (e?.flags.rawValue ?? 0) & 0xA00000 | flags); post(e); usleep(60_000) }   // arrows and F keys carry their own Fn bit
    for m in held { modifier(m, true) }; for c in codes { key(c, true) }
    usleep(UInt32(args[4])! * 1000)
    for c in codes.reversed() { key(c, false) }; for m in args.count > 5 ? held : held.reversed() { modifier(m, false) }
case "own":     // own <key code> <Carbon modifiers>: another app that has registered this combination
    NSApplication.shared.setActivationPolicy(.accessory)
    var ref: EventHotKeyRef?; let status = RegisterEventHotKey(UInt32(args[2])!, UInt32(args[3])!, EventHotKeyID(signature: 0x74657374, id: 1), GetApplicationEventTarget(), 0, &ref)
    print("another app registered it: \(status == noErr)"); fflush(stdout); NSApplication.shared.run()
case "click":
    let until = Date().addingTimeInterval(Double(args.count > 4 ? args[4] : "1")!)
    repeat {
        if let e = find(args[2], args[3]) {
            AXUIElementPerformAction(e, "AXScrollToVisible" as CFString); usleep(500_000)
            guard let f = frame(e) else { continue }
            let label = name(e).isEmpty ? inner(e) : name(e); click(CGPoint(x: f.midX, y: f.midY)); print("clicked '\(label.contains("@") ? "" : label)' at \(Int(f.midX)),\(Int(f.midY))"); exit(0)
        }
        usleep(500_000)
    } while Date() < until
    fail("nothing called \(args[3]) in \(args[2])")
case "has":
    let until = Date().addingTimeInterval(Double(args.count > 4 ? args[4] : "1")!)
    repeat { if let e = find(args[2], args[3]) { let n = name(e).isEmpty ? inner(e) : name(e); print(n.contains("@") ? "" : n); exit(0) }; usleep(500_000) } while Date() < until
    exit(1)
case "rebuild": // the window tells what it shows anew (a slow machine can be left with a stale picture of it)
    for a in apps(args[2]) { let e = AXUIElementCreateApplication(a.processIdentifier); AXUIElementSetAttributeValue(e, "AXManualAccessibility" as CFString, kCFBooleanFalse); sleep(1); AXUIElementSetAttributeValue(e, "AXManualAccessibility" as CFString, kCFBooleanTrue) }
    sleep(2)
case "dump":    // everything a window tells, to see why something was not found
    for root in roots(args[2]) { var d = 0; func all(_ e: AXUIElement) { var v: AnyObject?; let r = AXUIElementCopyAttributeValue(e, "AXChildren" as CFString, &v); let n = name(e); print(String(repeating: " ", count: d) + ((read(e, "AXRole") as? String) ?? "?") + " " + (n.contains("@") ? "" : n) + (r == .success || r == .noValue ? "" : " (children: \(r.rawValue))")); d += 1; if d < 60 { for c in (v as? [AXUIElement]) ?? [] { all(c) } }; d -= 1 }; all(root) }
case "type":
    for c in args[2] { var u = Array(String(c).utf16); for down in [true, false] { let e = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down); e?.flags = []; e?.keyboardSetUnicodeString(stringLength: u.count, unicodeString: &u); post(e); usleep(15_000) } }
case "texts":
    var seen: [String] = []
    for root in roots(args[2]) { _ = walk(root) { e, role in if ["AXStaticText", "AXHeading", "AXButton", "AXPopUpButton", "AXLink"].contains(role) { let n = name(e); if !n.isEmpty, !n.contains("@"), !seen.contains(n) { seen.append(n) } }; return seen.count > 80 } }
    print(seen.joined(separator: " | "))
case "area":
    for root in roots(args[2]) { var text: String?; if walk(root, 0, { e, role in if role == "AXTextArea" { text = (read(e, "AXValue") as? String) ?? ""; return true }; return false }) { print(text ?? ""); exit(0) } }
    fail("no text area in \(args[2])")
case "pages":
    // Only the site and page of an address: the rest of a sign-in or checkout address is private.
    for root in roots(args[2]) { _ = walk(root) { e, role in if role == "AXWebArea", let u = read(e, "AXURL") as? URL, let host = u.host { print(host + "/" + (u.pathComponents.dropFirst().first ?? "")); return true }; return false } }
default: fail("hands trusted|sound|fn|press|own|click|has|type|texts|area|pages")
}
