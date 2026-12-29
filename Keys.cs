// Real key presses on a real Windows desktop against the compiled key helper (hotkeys.exe): what is typed must reach the
// text box in order, what is held must start a dictation, and every key pressed while choosing must be answered.
//   Keys.exe owner            another app that registered Ctrl + Alt + J
//   Keys.exe <hotkeys.exe>    the test; prints PASS or FAIL lines, exit code 1 when one failed
using System; using System.Collections.Generic; using System.Diagnostics; using System.Drawing; using System.Runtime.InteropServices; using System.Text; using System.Threading; using System.Windows.Forms;
static class Program {
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint vk);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadKeyboardLayout(string id, uint flags);
  [DllImport("user32.dll")] static extern IntPtr ActivateKeyboardLayout(IntPtr layout, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int how);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  // Something of the test machine's own can come to the front (a welcome window): it is named, put away, and the box gets the keyboard back.
  static void Front() {
    for (int i = 0; i < 20 && GetForegroundWindow() != handle; i++) {
      IntPtr other = GetForegroundWindow(); var a = new StringBuilder(200); var b = new StringBuilder(200); GetWindowText(other, a, 200); GetClassName(other, b, 200);
      if (i == 0) Console.WriteLine("note: [" + a + "] (" + b + ") was in front"); if (i > 1 && other != IntPtr.Zero) { ShowWindow(other, 6); uint id; GetWindowThreadProcessId(other, out id); try { var p = Process.GetProcessById((int)id); if (p.ProcessName != "explorer" && p.Id != Process.GetCurrentProcess().Id) { Console.WriteLine("note: ended " + p.ProcessName); p.Kill(); } } catch { } }
      form.Invoke((Action)(() => { form.WindowState = FormWindowState.Minimized; form.WindowState = FormWindowState.Normal; form.Activate(); box.Focus(); })); SetForegroundWindow(handle); Thread.Sleep(250);
    }
  }
  const ushort CTRL = 0x1D, SHIFT = 0x2A, ALT = 0x38, WIN = 0x15B, CORNER = 0x29, Z = 0x2C, A = 0x1E, SPACE = 0x39, J = 0x24, K = 0x25, F5 = 0x3F, Q = 0x10;
  static Form form; static TextBox box; static readonly List<string> seenKeys = new List<string>(); static Process helper; static int failed; static double slowest, pause; // the longest a key took to be answered by every listener, and the longest this process stood still, since the last Fresh
  static readonly List<string> events = new List<string>();
  static void Out(INPUT[] i) { var w = Stopwatch.StartNew(); SendInput(1, i, Marshal.SizeOf(typeof(INPUT))); if (w.Elapsed.TotalMilliseconds > slowest) slowest = w.Elapsed.TotalMilliseconds; }
  static string Pace() { return " (the slowest key was answered in " + slowest.ToString("0") + " ms, this program stood still for " + pause.ToString("0") + " ms)"; }
  static void Send(ushort scan, bool down) {
    var i = new INPUT[1]; i[0].type = 1; i[0].u.ki.wScan = (ushort)(scan & 0xFF);
    i[0].u.ki.dwFlags = 8u | (scan > 0xFF ? 1u : 0u) | (down ? 0u : 2u); Out(i);
  }
  static void Pad(ushort vk, ushort scan, bool down) { var i = new INPUT[1]; i[0].type = 1; i[0].u.ki.wVk = vk; i[0].u.ki.wScan = scan; i[0].u.ki.dwFlags = down ? 0u : 2u; Out(i); }
  static void HoldPad(int ms, ushort vk, ushort scan, params ushort[] with) { foreach (var k in with) { Send(k, true); Thread.Sleep(30); } Pad(vk, scan, true); Thread.Sleep(ms); Pad(vk, scan, false); Thread.Sleep(30); for (int i = with.Length - 1; i >= 0; i--) { Send(with[i], false); Thread.Sleep(30); } }
  static void Vk(ushort vk, bool down) { var i = new INPUT[1]; i[0].type = 1; i[0].u.ki.wVk = vk; i[0].u.ki.dwFlags = down ? 0u : 2u; SendInput(1, i, Marshal.SizeOf(typeof(INPUT))); }
  static void Tap(ushort scan, int ms = 30) { Send(scan, true); Thread.Sleep(ms); Send(scan, false); Thread.Sleep(30); }
  static void Hold(int ms, params ushort[] keys) { foreach (var k in keys) { Send(k, true); Thread.Sleep(30); } Thread.Sleep(ms); for (int i = keys.Length - 1; i >= 0; i--) { Send(keys[i], false); Thread.Sleep(30); } }
  static void Say(string json) { helper.StandardInput.WriteLine(json); helper.StandardInput.Flush(); Thread.Sleep(150); }
  static string Text() { Thread.Sleep(250); string t = null; form.Invoke((Action)(() => { t = box.Text; })); return t; }
  static string[] Seen(string name) { Thread.Sleep(150); lock (events) { return events.FindAll(e => name == null ? e.Contains("\"gesture\"") : e.Contains("\"event\":\"" + name + "\"")).ToArray(); } }
  static string Gestures() { var list = new List<string>(); foreach (var e in Seen(null)) { int a = e.IndexOf("\"event\":\"") + 9; list.Add(e.Substring(a, e.IndexOf('"', a) - a)); } return string.Join(" ", list.ToArray()); }
  static void Fresh() { Thread.Sleep(100); Front(); lock (events) events.Clear(); lock (seenKeys) seenKeys.Clear(); slowest = 0; pause = 0; form.Invoke((Action)(() => { box.Clear(); box.Focus(); })); }
  static IntPtr handle;
  static void Check(string what, string got, string want) { bool ok = got == want; if (!ok) failed++; Console.WriteLine((ok ? "PASS " : "FAIL ") + what + (ok ? "" : ": got [" + got + "], expected [" + want + "]" + Pace())); }
  static void Check(string what, bool ok, string detail) { if (!ok) failed++; Console.WriteLine((ok ? "PASS " : "FAIL ") + what + (ok ? "" : ": " + detail + Pace())); }
  static void HoldKey(string spec) { Say("{\"hold\":" + spec + ",\"lock\":{\"keyCode\":49,\"flags\":0},\"state\":\"idle\"}"); }
  static void Idle() { Say("{\"state\":\"idle\"}"); }
  // Another window coming to the front can put the keyboard back: the layout is looked at, never assumed.
  static void Layout(string id) { long want = Convert.ToInt64(id, 16) & 0xFFFF; for (int i = 0; i < 10; i++) { Front(); form.Invoke((Action)(() => { ActivateKeyboardLayout(LoadKeyboardLayout(id, 1), 0); })); Front(); Thread.Sleep(500); uint p; if (GetForegroundWindow() == handle && ((long)GetKeyboardLayout(GetWindowThreadProcessId(handle, out p)) & 0xFFFF) == want) return; } Console.WriteLine("note: the keyboard " + id + " did not stay"); }
  static string Checked(int id, int key, long flags) { Say("{\"check\":{\"keyCode\":" + key + ",\"flags\":" + flags + "},\"id\":" + id + "}"); Thread.Sleep(150); foreach (var e in Seen("checked")) if (e.Contains("\"id\":" + id + ",")) return e; return "no answer"; }
  static string LastCandidate() { var c = Seen("candidate"); return c.Length == 0 ? "none" : c[c.Length - 1]; }

  class Owner : Form { protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); Console.WriteLine("registered " + RegisterHotKey(Handle, 1, 3, 0x4A)); Console.Out.Flush(); }
    protected override void WndProc(ref Message m) { if (m.Msg == 0x312) { Console.WriteLine("owner fired"); Console.Out.Flush(); } base.WndProc(ref m); } }

  static void Typing(string layout, string corner, string shifted) {
    string on = " (" + layout + ")";
    HoldKey("{\"keyCode\":50,\"flags\":0,\"typed\":true}");
    Fresh(); Tap(CORNER); Tap(A); Check("a tap of the key left of 1 types it" + on, Text(), corner + (layout == "French" ? "q" : "a")); Check("and starts nothing" + on, Gestures(), "");
    Fresh(); Hold(600, CORNER); Check("held, it dictates" + on, Gestures(), "start stop"); Check("and types nothing" + on, Text(), ""); Idle();
    Fresh(); Send(CORNER, true); Thread.Sleep(40); Send(A, true); Thread.Sleep(40); Send(CORNER, false); Thread.Sleep(20); Send(A, false); Check("typed quickly before another letter, both arrive in order" + on, Text(), corner + (layout == "French" ? "q" : "a")); Check("without starting" + on, Gestures(), "");
    if (shifted != null) { Fresh(); Send(SHIFT, true); Tap(CORNER); Send(SHIFT, false); Check("with Shift it is its other sign" + on, Text(), shifted); }
    Fresh(); Send(CORNER, true); Thread.Sleep(400); Tap(SPACE); Send(CORNER, false); Thread.Sleep(300); Tap(CORNER); Check("hands-free, then pressed again to finish" + on, Gestures(), "start lock stop"); Check("no key of it is typed" + on, Text(), ""); Idle();
    HoldKey("{\"keyCode\":6,\"flags\":0,\"leader\":50,\"typed\":true}");
    ushort z = (ushort)(layout == "French" ? 0x11 : layout == "German" ? 0x15 : 0x2C); // where this keyboard has its Z
    Fresh(); Tap(z); Tap(CORNER); Tap(A); Check("with Z chosen beside it, each still types" + on, Text(), "z" + corner + (layout == "French" ? "q" : "a")); Check("and starts nothing alone" + on, Gestures(), "");
    Fresh(); Hold(600, CORNER, z); Check("held together they dictate" + on, Gestures(), "start stop"); Check("and type nothing" + on, Text(), ""); Idle();
    // Two fingers never land at the same moment: Z may be the first, by a little or by a lot.
    Fresh(); Hold(600, z, CORNER); Check("held together with Z a moment earlier they dictate too" + on, Gestures(), "start stop"); Check("and type nothing then" + on, Text(), ""); Idle();
    // A test machine can stand still longer than the moment two keys may be apart, and then they did land together: four of five are asked for, and never a second Z.
    int apart = 0, twice = 0, silent = 0; for (int i = 0; i < 5; i++) { Fresh(); Send(z, true); Thread.Sleep(300); Send(CORNER, true); Thread.Sleep(300); Send(CORNER, false); Thread.Sleep(30); Send(z, false); if (Gestures() != "start stop") silent++; string t = Text(); if (t == "z") apart++; else if (t != "") twice++; Idle(); }
    Check("with Z long before it they still dictate, five times" + on, silent == 0, silent + " did not"); Check("and Z was typed once each time" + on, apart >= 4 && twice == 0, apart + " of 5 once, " + twice + " more than once");
    Fresh(); Send(z, true); Thread.Sleep(250); for (int i = 0; i < 4; i++) { Send(z, true); Thread.Sleep(35); } Send(z, false); Thread.Sleep(30); Tap(A); Check("Z held alone types and repeats" + on, Text(), "zzzzz" + (layout == "French" ? "q" : "a")); Check("and never dictates" + on, Gestures(), "");
    Fresh(); Send(z, true); Thread.Sleep(30); Send(CORNER, true); Thread.Sleep(30); Send(z, false); Thread.Sleep(30); Send(CORNER, false); Check("Z and then the other key typed quickly arrive in order" + on, Text(), "z" + corner); Check("without starting (Z first)" + on, Gestures(), "");
    Fresh(); Send(CORNER, true); Thread.Sleep(30); Send(z, true); Thread.Sleep(30); Send(CORNER, false); Thread.Sleep(30); Send(z, false); Check("typed after each other they arrive in order" + on, Text(), corner + "z"); Check("without starting (pair)" + on, Gestures(), "");
  }
  static void Run(string exe) {
    new Thread(() => { var w = Stopwatch.StartNew(); double last = 0; while (true) { Thread.Sleep(5); double now = w.Elapsed.TotalMilliseconds; if (now - last > pause) pause = now - last; last = now; } }) { IsBackground = true, Priority = ThreadPriority.Highest }.Start();
    var p = new ProcessStartInfo(exe) { UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true, CreateNoWindow = true };
    helper = Process.Start(p); helper.OutputDataReceived += (s, e) => { if (e.Data != null) lock (events) events.Add(e.Data); }; helper.BeginOutputReadLine(); Thread.Sleep(800);
    var o = new ProcessStartInfo(Application.ExecutablePath, "owner") { UseShellExecute = false, RedirectStandardOutput = true, CreateNoWindow = true };
    var heard = new List<string>(); var owner = Process.Start(o); owner.OutputDataReceived += (s, e) => { if (e.Data != null) lock (heard) heard.Add(e.Data); }; owner.BeginOutputReadLine(); Thread.Sleep(1200);
    SetForegroundWindow(handle);
    Fresh(); Tap(A); Check("control: the text box hears keys", Text(), "a");
    Layout("00000409"); Typing("US", "`", "~"); 
    Layout("0000040C"); Typing("French", "\u00B2", null);
    HoldKey("{\"keyCode\":50,\"flags\":0,\"typed\":true}"); Fresh(); Tap(0x28, 600); Check("the French key that has the American name of it only types", Text().Replace("\u00F9", "u").TrimEnd('u') + (Text().Length > 0 ? "u" : ""), "u"); Check("and never dictates (French)", Gestures(), "");
    string at = Checked(101, 29, (1 << 18) | (1 << 19)); Check("Ctrl + Alt + 0 writes @ on a French keyboard, and it is said", at.Contains("\"writes\":\"\\u0040\""), at);
    Layout("00000407"); HoldKey("{\"keyCode\":50,\"flags\":0,\"typed\":true}"); Fresh(); Tap(CORNER); Tap(SPACE); Check("the German key left of 1 writes ^", Text(), "^"); Fresh(); Hold(600, CORNER); Check("and dictates when held", Gestures(), "start stop"); Idle();
    Fresh(); Tap(0x29); Tap(0x12); Check("and still puts its accent on the next letter", Text(), "\u00EA");
    string label = ""; Layout("0000040C"); Layout("00000407"); foreach (var e in Seen("layout")) label = e; Check("the names follow the keyboard", label.Contains("\"50\":\"\\u005e\"") && label.Contains("\"42\":\"\\u00f6\""), label);
    Layout("00000409");
    // Choosing: every key of a full keyboard is answered once and stays with Yap.
    HoldKey("{\"keyCode\":null,\"flags\":1310720}");
    var scans = new List<ushort>(); for (ushort s = 2; s <= 0x58; s++) if (s != CTRL && s != SHIFT && s != 0x36 && s != ALT && s != 0x54 && s != 0x55 && s != 0x57 - 1) scans.Add(s);
    foreach (ushort s in new ushort[] { 0x57, 0x58, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6A, 0x6B, 0x6C, 0x6D, 0x6E, 0x76, 0x147, 0x148, 0x149, 0x14B, 0x14D, 0x14F, 0x150, 0x151, 0x152, 0x153, 0x15D, 0x137, 0x135, 0x11C, 0x120, 0x12E, 0x130 }) if (!scans.Contains(s)) scans.Add(s);
    scans.Remove(0x01); Say("{\"capture\":\"hold\"}"); Fresh(); int answered = 0; string silent = "", nameless = "";
    foreach (var s in scans) { lock (events) events.Clear(); Send(s, true); Thread.Sleep(15); Send(s, false); Thread.Sleep(35); int n; lock (events) n = events.FindAll(e => e.Contains("\"event\":\"candidate\"")).Count; lock (events) if (events.Exists(e => e.Contains("\"event\":\"candidate\"") && e.Contains("[-1]"))) nameless += " " + s.ToString("x"); if (n == 1) answered++; else silent += " " + s.ToString("x") + "(" + n + ")"; }
    Check("and each by its name", nameless == "", "without one:" + nameless);
    Check("every one of " + scans.Count + " keys pressed while choosing is answered once", silent == "", "not:" + silent); Check("and none is typed", Text(), "");
    Layout("00000409");
    Fresh(); Hold(60, CORNER, Z); Check("the key left of 1 with Z is one choice", LastCandidate(), "{\"event\":\"candidate\",\"kind\":\"hold\",\"flags\":0,\"keys\":[50,6]}"); Check("one, not two", Seen("candidate").Length.ToString(), "1");
    Fresh(); Hold(60, CTRL, ALT, K); Check("Ctrl + Alt + K", LastCandidate(), "{\"event\":\"candidate\",\"kind\":\"hold\",\"flags\":786432,\"keys\":[40]}"); Check("one, not its last modifier too", Seen("candidate").Length.ToString(), "1");
    Fresh(); Hold(60, CTRL, WIN); Check("Ctrl + Win alone", LastCandidate(), "{\"event\":\"candidate\",\"kind\":\"hold\",\"flags\":1310720,\"keys\":[]}");
    Fresh(); Hold(60, WIN); Check("the Windows key alone", LastCandidate(), "{\"event\":\"candidate\",\"kind\":\"hold\",\"flags\":1048576,\"keys\":[]}"); Thread.Sleep(600); Check("and Start stays closed", GetForegroundWindow() == handle, "another window came to the front");
    Fresh(); Tap(F5); Check("F5 is F5", LastCandidate(), "{\"event\":\"candidate\",\"kind\":\"hold\",\"flags\":0,\"keys\":[96]}");
    Fresh(); Send(CTRL, true); Tap(0x2E); Say("{\"capture\":\"hold\"}"); Tap(J); Send(CTRL, false); Check("Ctrl kept down after a refused key: the next key counts", LastCandidate(), "{\"event\":\"candidate\",\"kind\":\"hold\",\"flags\":262144,\"keys\":[38]}"); Check("both tries are answered", Seen("candidate").Length.ToString(), "2");
    Say("{\"capture\":null}"); Fresh(); Tap(A); Check("after choosing, typing goes on", Text(), "a");
    // Somebody else has the keys.
    string taken = Checked(1, 38, (1 << 18) | (1 << 19)), free = Checked(2, 40, (1 << 18) | (1 << 19));
    Check("Ctrl + Alt + J is taken by another app", taken.Contains("\"taken\":true"), taken); Check("Ctrl + Alt + K is free", free.Contains("\"taken\":false") && free.Contains("\"writes\":null"), free);
    HoldKey("{\"keyCode\":null,\"flags\":1310720}"); Fresh(); lock (heard) heard.Clear(); Hold(100, CTRL, ALT, J); Thread.Sleep(300); lock (heard) Check("control: that app hears its keys", heard.Contains("owner fired"), string.Join("|", heard.ToArray()));
    HoldKey("{\"keyCode\":38,\"flags\":786432}"); Fresh(); lock (heard) heard.Clear(); Hold(500, CTRL, ALT, J); Thread.Sleep(300); Check("taken for Yap all the same, Yap hears them", Gestures(), "start stop"); lock (heard) Check("and the other app does not", !heard.Contains("owner fired"), string.Join("|", heard.ToArray())); Idle();
    // The default key is as it was.
    HoldKey("{\"keyCode\":null,\"flags\":1310720}"); Fresh(); Hold(400, CTRL, WIN); Check("Ctrl + Win dictates", Gestures(), "start stop"); Check("no key stays down or is typed", Text(), "");
    Layout("00000409");
    Idle(); Fresh(); Tap(CORNER); Tap(Z); Check("and the other keys type at once", Text(), "`z");
    HoldKey("{\"keyCode\":96,\"flags\":0}"); Fresh(); Hold(400, F5); Check("F5 dictates", Gestures(), "start stop"); Idle(); Fresh(); Hold(200, CTRL, F5); Check("Ctrl + F5 stays another shortcut", Gestures(), "");
    HoldKey("{\"keyCode\":1,\"flags\":262144,\"leader\":0}"); Fresh(); Send(A, true); Thread.Sleep(150); for (int i = 0; i < 3; i++) { Send(A, true); Thread.Sleep(35); } Send(A, false); Check("with Ctrl + A + S chosen, plain A types and repeats", Text(), "aaaa"); Check("and starts nothing (A)", Gestures(), "");
    Fresh(); Hold(400, CTRL, A, 0x1F); Check("Ctrl + A + S dictates", Gestures(), "start stop"); Idle(); Fresh(); Hold(400, CTRL, 0x1F, A); Check("in either order", Gestures(), "start stop"); Idle();
    // A number pad key is one key, whatever Num Lock says. A pressed scan code arrives as the digit here in both states, so each
    // state is sent as a real keyboard sends it: the digit's code, or the arrow's (5: Clear), from the same place on the keyboard.
    foreach (bool digits in new[] { true, false }) {
      string on = digits ? ", Num Lock on" : ", Num Lock off"; ushort four = (ushort)(digits ? 0x64 : 0x25), five = (ushort)(digits ? 0x65 : 0x0C);
      HoldKey("{\"keyCode\":null,\"flags\":1310720}"); Fresh(); Pad(four, 0x4B, true); Thread.Sleep(30); Pad(four, 0x4B, false); Check("control: the pad's 4 types" + on, Text(), digits ? "4" : "");
      Say("{\"capture\":\"hold\"}"); Fresh(); HoldPad(60, five, 0x4C, CTRL); Check("Ctrl + number pad 5 is that key" + on, LastCandidate(), "{\"event\":\"candidate\",\"kind\":\"hold\",\"flags\":262144,\"keys\":[87]}"); Say("{\"capture\":null}");
      HoldKey("{\"keyCode\":87,\"flags\":262144}"); Fresh(); HoldPad(400, five, 0x4C, CTRL); Check("and dictates" + on, Gestures(), "start stop"); Idle();
      HoldKey("{\"keyCode\":86,\"flags\":262144}"); Fresh(); HoldPad(400, four, 0x4B, CTRL); Check("Ctrl + number pad 4 dictates" + on, Gestures(), "start stop"); Idle(); Fresh(); Hold(200, CTRL, 0x14B); Check("while Ctrl + Left stays another shortcut" + on, Gestures(), "");
      // An arrow key chosen before still works on the pad when Num Lock makes it one, and is a digit's key otherwise.
      HoldKey("{\"keyCode\":123,\"flags\":786432}"); Fresh(); HoldPad(900, four, 0x4B, CTRL, ALT); Check("Ctrl + Alt + Left on number pad 4" + on, Gestures(), digits ? "" : "start stop"); Check("and the key is not said to be unheard" + on, Seen("unheard").Length.ToString(), "0"); Idle();
      Fresh(); Hold(400, CTRL, ALT, 0x14B); Check("on the arrow key itself" + on, Gestures(), "start stop"); Idle();
    }
    try { owner.Kill(); } catch { } helper.StandardInput.Close(); if (!helper.WaitForExit(3000)) helper.Kill();
  }
  [STAThread] static int Main(string[] args) {
    if (args[0] == "owner") { Application.Run(new Owner { ShowInTaskbar = false, WindowState = FormWindowState.Minimized }); return 0; }
    form = new Form { Width = 700, Height = 300, Text = "keys", TopMost = true, StartPosition = FormStartPosition.CenterScreen }; box = new TextBox { Dock = DockStyle.Fill, Multiline = true, AcceptsTab = true, AcceptsReturn = true }; form.Controls.Add(box); box.KeyDown += (a, e) => { lock (seenKeys) seenKeys.Add(e.KeyValue.ToString()); };
    form.Shown += (s, e) => { form.Activate(); box.Focus(); handle = form.Handle; new Thread(() => { try { Run(args[0]); } catch (Exception x) { failed++; Console.WriteLine("FAIL " + x); } Console.Out.Flush(); form.BeginInvoke((Action)(() => form.Close())); }) { IsBackground = true }.Start(); };
    Application.Run(form); return failed == 0 ? 0 : 1;
  }
}
