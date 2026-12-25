// A plain app whose one window fills a desktop of its own, as a remote-desktop viewer's does. Test machine only.
import AppKit
class Delegate: NSObject, NSApplicationDelegate {
    var window: NSWindow!
    func applicationDidFinishLaunching(_ n: Notification) {
        window = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 700, height: 500), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "Viewer"
        window.backgroundColor = NSColor(calibratedHue: CGFloat(abs(window.title.hashValue % 100)) / 100, saturation: 0.4, brightness: 0.7, alpha: 1)
        window.collectionBehavior = [.fullScreenPrimary]
        let text = NSTextView(frame: NSRect(x: 0, y: 0, width: 700, height: 500)); text.autoresizingMask = [.width, .height]; text.string = window.title; text.font = .systemFont(ofSize: 40)
        window.contentView = text
        window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
        if ProcessInfo.processInfo.environment["PLAIN"] == nil && !CommandLine.arguments.contains("plain") { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.window.toggleFullScreen(nil) } }
    }
}
let app = NSApplication.shared, delegate = Delegate()
app.delegate = delegate; app.setActivationPolicy(.regular); app.run()
