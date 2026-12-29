// Real key presses on a real Mac against the compiled key helpers: what is typed must reach the text field in order, what
// is held must start a dictation, and every key pressed while choosing must be answered.
//   keys run <hotkeys> <hotkeys-mas>     the test: PASS or FAIL lines, exit code 1 when one failed
//   keys owner <code> <carbon mods> | taker <code> | secure     another program that has a combination, takes a key, hides the keyboard
import AppKit
import Carbon
setvbuf(stdout, nil, _IOLBF, 0)
let arguments = CommandLine.arguments, app = NSApplication.shared
func say(_ text: String) { print(text); fflush(stdout) }
let FN: UInt64 = 1 << 23, CMD: UInt64 = 1 << 20, OPT: UInt64 = 1 << 19, CTL: UInt64 = 1 << 18, SHIFT: UInt64 = 1 << 17
let modifierKeys: [(UInt64, Int64, UInt64)] = [(CTL, 59, 0x40001), (OPT, 58, 0x80020), (SHIFT, 56, 0x20002), (CMD, 55, 0x100008), (FN, 63, 0x800000)]
let twins: Set<Int64> = [96,97,98,99,100,101,103,105,106,107,109,111,113,114,115,116,117,118,119,120,121,122,123,124,125,126]
let pad: Set<Int64> = [65,67,69,71,75,76,78,81,82,83,84,85,86,87,88,89,91,92,123,124,125,126]
let source = CGEventSource(stateID: .hidSystemState)
var heldFlags: UInt64 = 0
// A test machine that freezes sends keys late; what a key says of its own time is then set to what was meant (nanoseconds of uptime).
var stamp: UInt64? = nil, stampsKept = false
func uptimeNanoseconds() -> UInt64 { clock_gettime_nsec_np(CLOCK_UPTIME_RAW) }
func post(_ code: Int64, _ down: Bool) {
    let e = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(code), keyDown: down)!
    if let m = modifierKeys.first(where: { $0.1 == code }) { e.type = .flagsChanged; if down { heldFlags |= m.2 } else { heldFlags &= ~m.2 }; e.flags = CGEventFlags(rawValue: heldFlags) }
    else { e.flags = CGEventFlags(rawValue: heldFlags | (twins.contains(code) ? FN : 0) | (pad.contains(code) ? 0x200000 : 0)) }
    if let stamp { e.timestamp = stamp }
    e.post(tap: .cghidEventTap); usleep(25000)
}
func again(_ code: Int64, _ times: Int) { for _ in 0..<times { let e = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(code), keyDown: true)!; e.setIntegerValueField(.keyboardEventAutorepeat, value: 1); e.flags = CGEventFlags(rawValue: heldFlags); e.post(tap: .cghidEventTap); usleep(35000) } }
func tapKey(_ code: Int64, _ ms: UInt32 = 30) { post(code, true); usleep(ms * 1000); post(code, false) }
func hold(_ ms: UInt32, _ keys: Int64...) { for k in keys { post(k, true) }; usleep(ms * 1000); for k in keys.reversed() { post(k, false) } }

UserDefaults.standard.set(false, forKey: "ApplePressAndHoldEnabled") // a letter held down repeats, no accent menu
if arguments[1] == "owner" {
    app.setActivationPolicy(.accessory)
    var type = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
    InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in say("owner fired"); return noErr }, 1, &type, nil, nil)
    var ref: EventHotKeyRef?; _ = RegisterEventHotKey(UInt32(arguments[2])!, UInt32(arguments[3])!, EventHotKeyID(signature: 1, id: 1), GetApplicationEventTarget(), 0, &ref); say("ready"); app.run()
}
if arguments[1] == "secure" { app.setActivationPolicy(.accessory); EnableSecureEventInput(); say("ready"); app.run() }
if arguments[1] == "taker" {
    let mine = Int64(arguments[2])!; var tap: CFMachPort!
    struct Holder { static var code: Int64 = 0 }; Holder.code = mine
    tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: CGEventMask(1 << 10 | 1 << 11), callback: { _, _, e, _ in e.getIntegerValueField(.keyboardEventKeycode) == Holder.code ? nil : Unmanaged.passUnretained(e) }, userInfo: nil)
    CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes); say("ready"); CFRunLoopRun()
}

final class Program { // one child process and the lines it writes
    let process = Process(), input = Pipe(), output = Pipe(), lock = NSLock(); private var lines = [String](), rest = ""
    init(_ path: String, _ args: [String] = []) {
        process.executableURL = URL(fileURLWithPath: path); process.arguments = args; process.standardInput = input; process.standardOutput = output
        output.fileHandleForReading.readabilityHandler = { [self] h in let text = String(decoding: h.availableData, as: UTF8.self); lock.lock(); rest += text; while let i = rest.firstIndex(of: "\n") { lines.append(String(rest[..<i])); rest = String(rest[rest.index(after: i)...]) }; lock.unlock() }
        try! process.run(); for _ in 0..<100 where !all().contains(where: { $0.contains("ready") }) { usleep(50000) }
    }
    func all() -> [String] { lock.lock(); defer { lock.unlock() }; return lines }
    func clear() { lock.lock(); lines = []; lock.unlock() }
    func send(_ json: String) { input.fileHandleForWriting.write((json + "\n").data(using: .utf8)!); usleep(150000) }
    func events(_ name: String? = nil) -> [[String: Any]] {
        usleep(150000)
        return all().compactMap { try? JSONSerialization.jsonObject(with: $0.data(using: .utf8)!) as? [String: Any] }.filter { name == nil || $0["event"] as? String == name }
    }
    func gestures() -> String { events().filter { $0["gesture"] != nil && ["start", "stop", "lock", "cancel"].contains($0["event"] as? String ?? "") }.map { $0["event"] as! String }.joined(separator: " ") }
}
var failed = 0
func check(_ what: String, _ got: String, _ want: String) { if got != want { failed += 1 }; say((got == want ? "PASS " : "FAIL ") + what + (got == want ? "" : ": got [\(got)], expected [\(want)]")) }
func check(_ what: String, _ ok: Bool, _ detail: @autoclosure () -> String) { if !ok { failed += 1 }; say((ok ? "PASS " : "FAIL ") + what + (ok ? "" : ": " + detail())) }

app.setActivationPolicy(.regular)
let window = NSWindow(contentRect: NSRect(x: 200, y: 200, width: 500, height: 200), styleMask: [.titled], backing: .buffered, defer: false)
let view = NSTextView(frame: window.contentView!.bounds)
view.isAutomaticQuoteSubstitutionEnabled = false; view.isAutomaticTextReplacementEnabled = false; view.isAutomaticSpellingCorrectionEnabled = false; view.isContinuousSpellCheckingEnabled = false
window.contentView!.addSubview(view); window.makeKeyAndOrderFront(nil); window.makeFirstResponder(view); app.activate(ignoringOtherApps: true)
func onMain<T>(_ work: @escaping () -> T) -> T { DispatchQueue.main.sync(execute: work) }
func text() -> String { usleep(250000); return onMain { view.string } }
func layout(_ id: String) -> Bool {
    let ok = onMain { () -> Bool in
        guard let found = (TISCreateInputSourceList([kTISPropertyInputSourceID as String: "com.apple.keylayout." + id] as CFDictionary, true)?.takeRetainedValue() as? [TISInputSource])?.first else { return false }
        TISEnableInputSource(found); return TISSelectInputSource(found) == noErr
    }
    usleep(700000); return ok
}
func run() {
    let yap = Program(arguments[2])
    check("the key helper listens", yap.all().contains { $0.contains("\"ready\"") }, yap.all().joined(separator: " "))
    func fresh() { usleep(80000); yap.clear(); onMain { view.string = ""; app.activate(ignoringOtherApps: true); window.makeFirstResponder(view) }; usleep(50000) }
    func key(_ spec: String) { yap.send("{\"hold\":\(spec),\"lock\":{\"keyCode\":49,\"flags\":0},\"state\":\"idle\"}") }
    func idle() { yap.send("{\"state\":\"idle\"}") }
    func candidate() -> String { guard let c = yap.events("candidate").last else { return "none" }; return "\(c["flags"]!) \((c["keys"] as! [Int]).map(String.init).joined(separator: ","))" }
    func checked(_ code: Int64, _ flags: UInt64) -> [String: Any] { yap.clear(); yap.send("{\"check\":{\"keyCode\":\(code),\"flags\":\(flags)},\"id\":\(code)}"); usleep(500000); return yap.events("checked").last ?? [:] }

    fresh(); tapKey(0); check("control: the text field hears keys", text(), "a")
    var arrived = 0.0; let watch = onMain { NSEvent.addLocalMonitorForEvents(matching: .keyDown) { arrived = $0.timestamp; return $0 } }
    key("{\"keyCode\":null,\"flags\":\(FN)}"); fresh(); let meant = uptimeNanoseconds() - 700_000_000; stamp = meant; post(0, true); stamp = nil; post(0, false); usleep(300000)
    stampsKept = abs(arrived - Double(meant) / 1e9) < 0.01; say("note: a key keeps the time it is given: \(stampsKept)"); onMain { if let watch { NSEvent.removeMonitor(watch) } }
    // The same story on three keyboards: the key's own sign, where A and Z sit, what Shift writes.
    // Keys pressed one after another within a sixth of a second, as typing does; again when this machine stood still meanwhile.
    // Pressed 30 ms apart, as typing does, by the keys' own times; false when this machine keeps no such times and froze at every try.
    func typed(_ what: String, _ steps: (Int64, Bool)...) -> Bool {
        for _ in 0..<5 {
            fresh(); let began = Date(), first = uptimeNanoseconds(); var up = 0.0
            for (i, (code, down)) in steps.enumerated() { if stampsKept { stamp = min(uptimeNanoseconds(), first + UInt64(i) * 30_000_000) }; post(code, down); if !down && up == 0 { up = Date().timeIntervalSince(began) }; usleep(5000) }
            stamp = nil; if stampsKept || up < 0.16 { if up >= 0.16 { say("note: sent over \(Int(up * 1000)) ms, stamped as 60" + what) }; return true }; idle()
        }
        say("note: not measured, this machine froze at every try" + what); return false
    }
    // A dictation that was called off at once is none: a release this machine handed over late (hotkeys.swift typedAfterAll).
    func nothing(_ what: String) { let g = yap.gestures(); if g == "start cancel" { say("note: called off again" + what) }; check(what, g.isEmpty || g == "start cancel", g) }
    // What the key left of 1 writes depends on the machine's own keyboard (American or European) too, so it is asked first.
    for (name, a, z) in [("US", Int64(0), Int64(6)), ("French", 12, 13), ("German", 0, 16)] {
        guard layout(name) else { check("the \(name) keyboard can be chosen", false, "it is not on this Mac"); continue }
        key("{\"keyCode\":null,\"flags\":\(FN)}"); let on = " (\(name))"; fresh(); tapKey(50); let sign = name == "German" ? "" : text(); fresh(); post(56, true); tapKey(50); post(56, false); let shifted = text()
        if name != "German" { check("control: the key left of 1 writes \(sign) and \(shifted)" + on, sign.count == 1 && shifted.count == 1 && sign != shifted, "nothing") }
        key("{\"keyCode\":50,\"flags\":0,\"typed\":true}")
        if !sign.isEmpty {
            fresh(); tapKey(50); tapKey(a); check("a tap of the key left of 1 types it" + on, text(), sign + "a"); check("and starts nothing" + on, yap.gestures(), "")
            if typed(on, (50, true), (a, true), (50, false), (a, false)) { check("typed quickly before another letter, both arrive in order" + on, text(), sign + "a"); nothing("without dictating" + on) }
            fresh(); post(56, true); tapKey(50); post(56, false); check("with Shift it is its other sign" + on, text(), shifted)
        } else { fresh(); tapKey(50); tapKey(49); check("a tap of the key left of 1 types something" + on, !text().isEmpty, "nothing arrived"); check("and starts nothing" + on, yap.gestures(), "") }
        fresh(); hold(600, 50); check("held, it dictates" + on, yap.gestures(), "start stop"); check("and types nothing" + on, text(), ""); idle()
        fresh(); post(50, true); usleep(400000); tapKey(49); post(50, false); usleep(300000); tapKey(50); check("hands-free, then pressed again to finish" + on, yap.gestures(), "start lock stop"); check("no key of it is typed" + on, text(), ""); idle()
        key("{\"keyCode\":\(z),\"flags\":0,\"leader\":50,\"typed\":true}")
        if !sign.isEmpty {
            fresh(); tapKey(z); tapKey(50); tapKey(a); check("with Z chosen beside it, each still types" + on, text(), "z" + sign + "a"); check("and starts nothing alone" + on, yap.gestures(), "")
            if typed(on, (50, true), (z, true), (50, false), (z, false)) { check("typed after each other they arrive in order" + on, text(), sign + "z"); nothing("without dictating (pair)" + on) }
            if typed(on, (50, true), (50, false)) { check("one of them tapped alone is typed" + on, text(), sign); nothing("without dictating (tap)" + on) }
        }
        fresh(); hold(600, 50, z); check("held together they dictate" + on, yap.gestures(), "start stop"); check("and type nothing" + on, text(), ""); idle()
        // Two fingers never land at the same moment: Z may be the first, by a little or by a lot.
        // Only tries in which this machine sent the second key in time count for what is typed; the dictation counts in every one.
        var tries = 0, clean = 0, silent = 0
        for _ in 0..<5 {
            fresh(); let began = Date(); post(z, true); post(50, true); let gap = Date().timeIntervalSince(began); usleep(350000); post(50, false); post(z, false)
            if yap.gestures() != "start stop" { silent += 1 }; if gap < 0.07 { tries += 1; if text().isEmpty { clean += 1 } }; idle()
        }
        check("held together with Z a moment earlier they dictate too, five times" + on, silent == 0, "\(silent) did not"); say("note: \(clean) of \(tries) tries in time typed nothing" + on)
        check("and type nothing then" + on, tries == 0 || clean * 2 > tries, "\(tries - clean) of \(tries) typed it")
        fresh(); post(z, true); usleep(300000); post(50, true); usleep(500000); post(50, false); post(z, false); check("with Z long before it they still dictate" + on, yap.gestures(), "start stop"); check("and Z was typed once" + on, text(), "z"); idle()
        fresh(); post(z, true); usleep(250000); again(z, 4); post(z, false); tapKey(a); check("Z held alone types and repeats" + on, text(), "zzzzza"); check("and never dictates" + on, yap.gestures(), "")
        if !sign.isEmpty && typed(on, (z, true), (50, true), (z, false), (50, false)) { check("Z and then the other key typed quickly arrive in order" + on, text(), "z" + sign); nothing("without dictating (Z first)" + on) }
        if name == "German" {
            let at = checked(37, OPT); check("Option + L writes @ on a German Mac, and it is said", at["writes"] as? String ?? "nothing", "@")
            let free = checked(40, CTL | OPT); check("Control + Option + K writes nothing", free["writes"] is NSNull, "\(free)")
        }
    }
    yap.clear(); _ = layout("US"); _ = layout("German"); let named = yap.events("layout").last?["labels"] as? [String: String] ?? [:]
    check("the names follow the keyboard", (named["16"] ?? "").uppercased(), "Z"); _ = layout("US")
    key("{\"keyCode\":10,\"flags\":0,\"typed\":true}"); fresh(); hold(600, 10); check("a European keyboard's key left of 1 dictates when held", yap.gestures(), "start stop"); check("and types nothing (European)", text(), ""); idle()

    // Choosing: every key of a full keyboard is answered once and stays with Yap.
    key("{\"keyCode\":null,\"flags\":\(FN)}"); yap.send("{\"capture\":\"hold\"}")
    let codes = (Int64(0)..<128).filter { c in ![53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63].contains(c) && ![52, 66, 68, 70, 77, 72, 73, 74, 108, 112, 127].contains(c) }
    fresh(); var silent = [String]()
    for code in codes { yap.clear(); post(code, true); usleep(20000); post(code, false); usleep(40000); let n = yap.all().filter { $0.contains("\"candidate\"") }.count, plain = yap.all().contains { $0.contains("\"flags\":0") }; if n != 1 || !plain { silent.append("\(code)(\(n)\(plain ? "" : ", with a modifier nobody pressed"))") } }
    check("every one of \(codes.count) keys pressed while choosing is answered once, as itself", silent.isEmpty, silent.joined(separator: " ")); check("and none is typed", text(), "")
    fresh(); hold(60, 50, 6); check("the key left of 1 with Z is one choice", candidate(), "0 50,6"); check("one, not two", "\(yap.events("candidate").count)", "1")
    fresh(); hold(60, 59, 58, 40); check("Control + Option + K", candidate(), "\(CTL | OPT) 40"); check("one, not its last modifier too", "\(yap.events("candidate").count)", "1")
    fresh(); hold(60, 63); check("Fn alone", candidate(), "\(FN) ")
    fresh(); hold(60, 55, 49); check("Command + Space is heard by Yap, not Spotlight", candidate(), "\(CMD) 49"); usleep(700000); check("and Spotlight stays closed", onMain { app.isActive }, "another app came to the front")
    let taker = Program(arguments[0], ["taker", "97"]); fresh(); hold(500, 97); let missed = yap.events("capture-missed").last
    check("a key another program takes first is said to be taken", (missed?["keys"] as? [Int]) == [97] && missed?["secure"] as? Bool == false && (missed?["by"] as? [String])?.isEmpty == false, "\(missed ?? [:])"); taker.process.terminate(); usleep(300000)
    let secure = Program(arguments[0], ["secure"]); fresh(); usleep(1200000); hold(500, 40); let hidden = yap.events("capture-missed").last
    check("a key hidden for a password field is said to be hidden", hidden?["secure"] as? Bool == true, "\(hidden ?? [:]) \(yap.events("secure-input"))"); secure.process.terminate(); usleep(1200000)
    fresh(); post(55, true); tapKey(8); yap.send("{\"capture\":\"hold\"}"); tapKey(38); post(55, false); check("Command kept down after a refused key: the next key counts", candidate(), "\(CMD) 38"); check("both tries are answered", "\(yap.events("candidate").count)", "2")
    yap.send("{\"capture\":null}"); fresh(); tapKey(0); check("after choosing, typing goes on", text(), "a")

    // Somebody else has the keys.
    let shot = checked(21, CMD | SHIFT), free = checked(40, CTL | OPT)
    check("Command + Shift + 4 belongs to macOS", ((shot["system"] as? [Int])?.contains(30)) == true, "\(shot)"); check("Control + Option + K is free", (free["system"] as? [Int])?.isEmpty == true && free["app"] is NSNull, "\(free)")
    let owner = Program(arguments[0], ["owner", "38", "\(controlKey | optionKey)"])
    key("{\"keyCode\":null,\"flags\":\(FN)}"); fresh(); owner.clear(); hold(100, 59, 58, 38); usleep(300000); check("control: another app hears its keys", owner.all().contains("owner fired"), owner.all().joined(separator: "|"))
    key("{\"keyCode\":38,\"flags\":\(CTL | OPT)}"); fresh(); owner.clear(); hold(500, 59, 58, 38); usleep(300000); check("taken for Yap all the same, Yap hears them", yap.gestures(), "start stop"); check("and the other app does not", !owner.all().contains("owner fired"), "it fired"); idle(); owner.process.terminate()
    key("{\"keyCode\":49,\"flags\":\(CMD)}"); fresh(); hold(500, 55, 49); check("Command + Space taken from Spotlight dictates", yap.gestures(), "start stop"); usleep(600000); check("and Spotlight stays closed then too", onMain { app.isActive }, "another app came to the front"); idle()

    // The keys that worked before work as before.
    key("{\"keyCode\":null,\"flags\":\(FN)}"); fresh(); hold(400, 63); check("Fn dictates", yap.gestures(), "start stop"); idle(); fresh(); tapKey(50); tapKey(6); check("and the other keys type at once", text(), "`z")
    key("{\"keyCode\":96,\"flags\":0}"); fresh(); hold(400, 96); check("F5 dictates", yap.gestures(), "start stop"); idle(); fresh(); hold(200, 59, 96); check("Control + F5 stays another shortcut", yap.gestures(), "")
    for (what, code) in [("the right arrow", Int64(124)), ("F5", 96)] { // stored by older versions with the mark macOS puts on them
        key("{\"keyCode\":\(code),\"flags\":\(FN)}"); fresh(); hold(400, code); check("\(what) saved by an older version dictates", yap.gestures(), "start stop"); idle(); fresh(); hold(400, 56, code); check("and with Shift held too (\(what))", yap.gestures(), "start stop"); idle()
        fresh(); post(63, true); post(code, true); usleep(400000); post(63, false); check("letting go of Fn ends it (\(what))", yap.gestures(), "start stop"); post(code, false); idle()
    }
    key("{\"keyCode\":1,\"flags\":\(CTL),\"leader\":0}"); fresh(); post(0, true); usleep(150000); again(0, 3); post(0, false); check("with Control + A + S chosen, plain A types and repeats", text(), "aaaa"); check("and starts nothing (A)", yap.gestures(), "")
    fresh(); hold(400, 59, 0, 1); check("Control + A + S dictates", yap.gestures(), "start stop"); idle(); fresh(); hold(400, 59, 1, 0); check("in either order", yap.gestures(), "start stop"); idle()
    key("{\"keyCode\":null,\"flags\":\(CTL | OPT)}"); fresh(); hold(400, 59, 58); check("Control + Option dictates", yap.gestures(), "start stop"); idle()
    yap.process.terminate(); usleep(300000)

    // The App Store edition: Carbon's own shortcuts.
    let store = Program(arguments[3])
    func storeKey(_ code: Int64, _ flags: UInt64) { store.send("{\"hold\":{\"keyCode\":\(code),\"flags\":\(flags)},\"state\":\"idle\"}") }
    for (what, code, flags, keys) in [("Control + the key left of 1", Int64(50), CTL, [Int64(59), 50]), ("F5", 96, UInt64(0), [96]), ("Control + Option + ;", 41, CTL | OPT, [59, 58, 41])] {
        storeKey(code, flags); store.clear(); for k in keys { post(k, true) }; usleep(600000); for k in keys.reversed() { post(k, false) }; check("\(what) dictates (App Store edition)", store.gestures(), "start stop"); store.send("{\"state\":\"idle\"}")
    }
    store.clear(); store.send("{\"check\":{\"keyCode\":21,\"flags\":\(CMD | SHIFT)},\"id\":7}"); let answer = store.events("checked").last ?? [:]; check("Command + Shift + 4 belongs to macOS (App Store edition)", answer["systemUses"] as? Bool == true, "\(answer)")
    store.process.terminate(); say(failed == 0 ? "ALL PASS" : "\(failed) FAILED"); exit(failed == 0 ? 0 : 1)
}
DispatchQueue.global().asyncAfter(deadline: .now() + 1.5) { run() }
app.run()
