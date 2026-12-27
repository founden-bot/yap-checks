// What stands in front, what it says its focus is, and pressing a button by its title.
import Cocoa
import Carbon
let arguments = Array(CommandLine.arguments.dropFirst())
func value(_ e: AXUIElement, _ n: String) -> CFTypeRef? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, n as CFString, &v) == .success ? v : nil }
func children(_ e: AXUIElement) -> [AXUIElement] { value(e, "AXChildren") as? [AXUIElement] ?? [] }
func describe(_ e: AXUIElement) -> [String: Any] {
    var settable: DarwinBoolean = false; AXUIElementIsAttributeSettable(e, "AXValue" as CFString, &settable)
    return ["role": value(e, "AXRole") as? String ?? "", "subrole": value(e, "AXSubrole") as? String ?? "", "about": value(e, "AXRoleDescription") as? String ?? "", "title": value(e, "AXTitle") as? String ?? value(e, "AXDescription") as? String ?? "", "text": (value(e, "AXValue") as? String).map { String($0.prefix(200)) } ?? "", "valueSettable": settable.boolValue, "enabled": value(e, "AXEnabled") as? Bool ?? true]
}
func dump(_ e: AXUIElement, _ depth: Int) { if depth > 9 { return }; let d = describe(e); print(String(repeating: "  ", count: depth), d["role"]!, d["subrole"]!, "|", d["title"]!, "|", d["text"]!, "|", d["enabled"]!); for c in children(e) { dump(c, depth + 1) } }
func find(_ e: AXUIElement, _ depth: Int, _ ok: (AXUIElement) -> Bool) -> AXUIElement? { if ok(e) { return e }; if depth > 12 { return nil }; for c in children(e) { if let f = find(c, depth + 1, ok) { return f } }; return nil }
guard let front = NSWorkspace.shared.frontmostApplication else { print("{}"); exit(1) }
func app(_ id: String) -> NSRunningApplication? { NSRunningApplication.runningApplications(withBundleIdentifier: id).first }
switch arguments.first {
case "activate": app(arguments[1])?.activate(options: [.activateAllWindows]); usleep(800_000)
case "tree": if let a = app(arguments[1]) { let e = AXUIElementCreateApplication(a.processIdentifier); for w in value(e, "AXWindows") as? [AXUIElement] ?? [] { dump(w, 0) } }
case "press":
    guard let a = app(arguments[1]) else { exit(1) }; let e = AXUIElementCreateApplication(a.processIdentifier)
    guard let b = find(e, 0, { ["AXButton", "AXRadioButton", "AXCheckBox", "AXMenuItem"].contains(value($0, "AXRole") as? String ?? "") && [value($0, "AXTitle") as? String, value($0, "AXDescription") as? String].contains(arguments[2]) }) else { print("no button"); exit(1) }
    print("pressed", AXUIElementPerformAction(b, "AXPress" as CFString).rawValue)
default:
    let e = AXUIElementCreateApplication(front.processIdentifier); var row: [String: Any] = ["front": front.bundleIdentifier ?? "", "pid": Int(front.processIdentifier), "secureInput": IsSecureEventInputEnabled()]
    var v: CFTypeRef?; row["error"] = Int(AXUIElementCopyAttributeValue(e, "AXFocusedUIElement" as CFString, &v).rawValue)
    if let v { row["focus"] = describe(unsafeBitCast(v, to: AXUIElement.self)) }
    if let w = value(e, "AXFocusedWindow") { row["window"] = describe(unsafeBitCast(w, to: AXUIElement.self)) }
    FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: row) + Data([10]))
}
