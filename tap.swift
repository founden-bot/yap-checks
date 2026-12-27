// Stands in for the other Mac's screen: every key that arrives from the screen sharing service is written down and goes no further.
import Cocoa
import Carbon
let out = FileHandle.standardOutput
let source = TISCopyCurrentKeyboardLayoutInputSource().takeRetainedValue()
let layout = Unmanaged<CFData>.fromOpaque(TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData)).takeUnretainedValue() as Data
var dead: UInt32 = 0
func written(_ key: Int64, _ flags: CGEventFlags) -> String {
    let modifiers: UInt32 = (flags.contains(.maskShift) ? 2 : 0) | (flags.contains(.maskAlternate) ? 8 : 0)
    if key == 36 { return modifiers == 2 ? "\n" : "RETURN" }
    return layout.withUnsafeBytes { bytes in
        var units = [UniChar](repeating: 0, count: 8), count = 0
        UCKeyTranslate(bytes.bindMemory(to: UCKeyboardLayout.self).baseAddress!, UInt16(key), 0, modifiers, UInt32(LMGetKbdType()), 0, &dead, 8, &count, &units); dead &= 0xFFFF
        return String(utf16CodeUnits: units, count: count)
    }
}
let mask = CGEventMask(1 << CGEventType.keyDown.rawValue | 1 << CGEventType.keyUp.rawValue | 1 << CGEventType.flagsChanged.rawValue)
var tap: CFMachPort!
tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: mask, callback: { _, type, event, _ in
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput { CGEvent.tapEnable(tap: tap, enable: true); return Unmanaged.passUnretained(event) }
    let key = event.getIntegerValueField(.keyboardEventKeycode)
    var units = [UniChar](repeating: 0, count: 32), count = 0; event.keyboardGetUnicodeString(maxStringLength: 32, actualStringLength: &count, unicodeString: &units)
    let row: [String: Any] = ["type": type == .keyDown ? "down" : type == .keyUp ? "up" : "flags", "key": key, "flags": event.flags.rawValue, "carried": String(utf16CodeUnits: units, count: count),
        "from": event.getIntegerValueField(.eventSourceUnixProcessID), "text": type == .keyDown ? written(key, event.flags) : "", "at": Date().timeIntervalSince1970]
    out.write(try! JSONSerialization.data(withJSONObject: row) + Data([10])); return nil
}, userInfo: nil)
guard tap != nil else { print("{\"error\":\"no tap\"}"); exit(1) }
CFRunLoopAddSource(CFRunLoopGetCurrent(), CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes)
out.write(Data("{\"ready\":true}\n".utf8)); CFRunLoopRun()
