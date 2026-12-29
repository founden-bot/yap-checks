// One program, several parts: which program gets a combination when two want it. Nothing here is typed by a person.
import AppKit
import Carbon
setvbuf(stdout, nil, _IOLBF, 0)
let arguments = CommandLine.arguments, part = arguments.count > 1 ? arguments[1] : ""
let app = NSApplication.shared
func say(_ text: String) { print("\(part) \(text)"); fflush(stdout) }
var tap: CFMachPort!, swallow = Set<Int64>(), replay: Int64 = -1, kept: CGEvent? = nil
func numbers(_ i: Int) -> [Int64] { arguments.count > i ? arguments[i].split(separator: ",").compactMap { Int64($0) } : [] }
switch part {
case "tap":     // tap <codes it keeps> [code it gives back on release]
    swallow = Set(numbers(2)); replay = numbers(3).first ?? -1
    let mask = CGEventMask(1 << CGEventType.keyDown.rawValue | 1 << CGEventType.keyUp.rawValue | 1 << CGEventType.flagsChanged.rawValue | 1 << 14)
    tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: mask, callback: { proxy, type, event, _ in
        let code = event.getIntegerValueField(.keyboardEventKeycode)
        if type.rawValue == 14 { if let e = NSEvent(cgEvent: event) { say("system subtype \(e.subtype.rawValue) key \((e.data1 & 0xFFFF0000) >> 16)") }; return Unmanaged.passUnretained(event) }
        say("\(type == .keyDown ? "down" : type == .keyUp ? "up" : "flags") \(code) \(String(event.flags.rawValue, radix: 16))")
        if code == replay {
            if type == .keyDown { kept = event.copy(); return nil }
            if type == .keyUp { kept?.tapPostEvent(proxy); return Unmanaged.passUnretained(event) }
        }
        return type != .flagsChanged && swallow.contains(code) ? nil : Unmanaged.passUnretained(event)
    }, userInfo: nil)
    guard tap != nil else { say("no tap"); exit(1) }
    CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes); say("ready"); CFRunLoopRun()
case "owner":   // owner <code> <carbon modifiers> [exclusive]
    app.setActivationPolicy(.accessory)
    var type = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
    InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in say("fired"); return noErr }, 1, &type, nil, nil)
    var ref: EventHotKeyRef?
    say("registered \(RegisterEventHotKey(UInt32(arguments[2])!, UInt32(arguments[3])!, EventHotKeyID(signature: 1, id: 1), GetApplicationEventTarget(), arguments.contains("exclusive") ? OptionBits(kEventHotKeyExclusive) : 0, &ref))"); app.run()
case "secure":
    app.setActivationPolicy(.accessory); EnableSecureEventInput(); say("on \(IsSecureEventInputEnabled())"); app.run()
case "text":    // a window that writes down what is typed into it
    app.setActivationPolicy(.regular)
    let window = NSWindow(contentRect: NSRect(x: 200, y: 200, width: 500, height: 200), styleMask: [.titled], backing: .buffered, defer: false)
    let view = NSTextView(frame: window.contentView!.bounds); view.isAutomaticQuoteSubstitutionEnabled = false; window.contentView!.addSubview(view); window.makeKeyAndOrderFront(nil); window.makeFirstResponder(view); app.activate(ignoringOtherApps: true)
    var last = ""
    Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in if view.string != last { last = view.string; say("holds [\(last)]") } }
    say("ready"); app.run()
case "press":   // press <modifier code:flag,...|-> <key codes together> [ms]
    let source = CGEventSource(stateID: .hidSystemState), ms = UInt32(arguments.count > 4 ? arguments[4] : "120")! * 1000
    var flags: UInt64 = 0
    func post(_ code: Int64, _ down: Bool, _ isModifier: Bool) {
        let e = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(code), keyDown: down)!
        if isModifier { e.type = .flagsChanged }
        let inherent: Set<Int64> = [96,97,98,99,100,101,103,105,106,107,109,111,113,114,115,116,117,118,119,120,121,122,123,124,125,126]
        e.flags = CGEventFlags(rawValue: flags | (!isModifier && inherent.contains(code) ? 0x800000 : 0)); e.post(tap: .cghidEventTap); usleep(20000)
    }
    let mods = arguments[2] == "-" ? [] : arguments[2].split(separator: ",").map { $0.split(separator: ":") }.map { (Int64($0[0])!, UInt64($0[1], radix: 16)!) }
    for m in mods { flags |= m.1; post(m.0, true, true) }
    let keys = numbers(3)
    for k in keys { post(k, true, false) }
    usleep(ms / 2)
    say("hid " + keys.map { "\($0):\(CGEventSource.keyState(.hidSystemState, key: CGKeyCode($0)))" }.joined(separator: " ") + " session " + keys.map { "\($0):\(CGEventSource.keyState(.combinedSessionState, key: CGKeyCode($0)))" }.joined(separator: " "))
    usleep(ms / 2)
    for k in keys { post(k, false, false) }
    for m in mods.reversed() { flags &= ~m.1; post(m.0, false, true) }
case "windows":
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
    say(list.map { "\($0[kCGWindowOwnerName as String] ?? "?")@\($0[kCGWindowLayer as String] ?? 0)" }.joined(separator: " ") + " | front " + (NSWorkspace.shared.frontmostApplication?.localizedName ?? "?"))
case "holder":
    let session = CGSessionCopyCurrentDictionary() as? [String: Any] ?? [:]
    say("secure \(IsSecureEventInputEnabled()) pid \(session["kCGSSessionSecureInputPID"] ?? "none") keys \(session.keys.sorted().joined(separator: ","))")
case "probe":   // does a second registration notice the first
    for (name, options) in [("shared", OptionBits(0)), ("exclusive", OptionBits(kEventHotKeyExclusive))] { var ref: EventHotKeyRef?; let s = RegisterEventHotKey(UInt32(arguments[2])!, UInt32(arguments[3])!, EventHotKeyID(signature: 2, id: 2), GetApplicationEventTarget(), options, &ref); say("\(name) \(s)"); if let ref { UnregisterEventHotKey(ref) } }
case "taps":
    var n: UInt32 = 0; CGGetEventTapList(0, nil, &n); var list = [CGEventTapInformation](repeating: CGEventTapInformation(), count: Int(n)); CGGetEventTapList(n, &list, &n)
    for t in list { var c = [CChar](repeating: 0, count: 256); proc_name(t.tappingProcess, &c, 256); say("\(String(cString: c)) at \(t.tapPoint.rawValue) \(t.options.rawValue == 0 ? "filter" : "listen") \(String(t.eventsOfInterest, radix: 2)) \(t.enabled)") }
default: break
}
