# Desktop driver for tests/windows-helpers.cjs (Windows only). Owns a small window so it may
# bring Notepad to the front, sends keys the way other software does, and reports what
# Windows shows afterwards as one line: RESULT {json}.
#   -Scenario typing  -InputExe <input.exe> -TextBase64 <utf-8 text>
#       capture, insertion read back from Notepad, a changed target, an open menu, a password field
#   -Scenario hotkeys -Keys win|alt
#       Ctrl+Win (or Ctrl+Alt) gestures while hotkeys.exe runs; the caller checks its events
#   -Scenario dictate -HoldMs <ms> -WaitMs <ms> [-ShotDir <folder>]
#       holds Ctrl+Win over Notepad while the running app records, then waits for its text;
#       with -ShotDir it also photographs the screen halfway through the hold (listening.png)
#       and once the text has arrived (typed.png), for the Store listing
#   -Scenario long -HoldMs <ms recorded> -ExtendMs <ms, 0 never> -End key|limit|kill -WaitMs <ms> [-ShotDir <folder>]
#       a hands-free dictation (Ctrl+Win, Space) that Long record in the bar extends by a real click, ended by the key,
#       by Yap itself at its limit, or by ending Yap's processes in the middle of it
#   -Scenario press -Buttons 'History|Retry'
#       clicks these buttons of Yap's windows one after the other, found by their names as a screen reader finds them
param([string]$Scenario, [string]$InputExe = '', [string]$TextBase64 = '', [string]$Keys = 'win', [int]$HoldMs = 9000, [int]$WaitMs = 180000, [string]$ShotDir = '',
  [int]$ExtendMs = 0, [string]$End = 'key', [string]$Buttons = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

namespace YapDesk {
  public static class D {
    [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct GUITHREADINFO { public int cbSize; public int flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret; public RECT caretRect; }
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int command);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint attach, uint to, bool on);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc callback, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, StringBuilder l);
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);

    static Form anchor; static TextBox anchorBox;
    static Process notepad; static IntPtr notepadWindow = IntPtr.Zero;

    static string Q(string s) {
      if (s == null) return "null";
      StringBuilder b = new StringBuilder("\"");
      foreach (char c in s) {
        if (c == '"' || c == '\\') b.Append('\\').Append(c);
        else if (c < 0x20) b.Append("\\u").Append(((int)c).ToString("x4"));
        else b.Append(c);
      }
      return b.Append('"').ToString();
    }
    static string B(bool v) { return v ? "true" : "false"; }
    static void Pump(int ms) {
      DateTime end = DateTime.Now.AddMilliseconds(ms);
      do { Application.DoEvents(); Thread.Sleep(10); } while (DateTime.Now < end);
    }
    // Windows limits which process may take the foreground (stricter on Windows 11 than on
    // Server). Joining the current foreground thread's input, as a click would, lets this test
    // window and then Notepad come to the front.
    static bool TakeForeground(IntPtr window) {
      SetForegroundWindow(window); Pump(150);
      if (GetForegroundWindow() == window) return true;
      uint pid; uint current = GetWindowThreadProcessId(GetForegroundWindow(), out pid), self = GetCurrentThreadId();
      AttachThreadInput(self, current, true);
      BringWindowToTop(window); SetForegroundWindow(window);
      AttachThreadInput(self, current, false);
      Pump(250);
      return GetForegroundWindow() == window;
    }
    static void ShowAnchor(bool password) {
      if (anchor == null) {
        anchor = new Form(); anchor.Text = "Yap test driver"; anchor.Width = 360; anchor.Height = 120;
        anchor.StartPosition = FormStartPosition.Manual; anchor.Left = 640; anchor.Top = 10;
        anchorBox = new TextBox(); anchorBox.Dock = DockStyle.Top; anchor.Controls.Add(anchorBox);
        anchor.Show(); Pump(300);
      }
      anchorBox.UseSystemPasswordChar = password;
      anchor.Activate(); TakeForeground(anchor.Handle); anchorBox.Focus(); Pump(300);
    }
    static bool Front(IntPtr window) { TakeForeground(window); Pump(250); return GetForegroundWindow() == window; }
    // Classic Notepad (Windows Server, Windows 10) owns its window. Windows 11's Notepad is an
    // app whose launcher exits at once, so find the new Notepad window by process name.
    static void StartNotepad() {
      DateTime started = DateTime.Now.AddSeconds(-2);
      Process.Start("notepad.exe");
      for (int i = 0; i < 150 && notepadWindow == IntPtr.Zero; i++) {
        Pump(100);
        foreach (Process candidate in Process.GetProcessesByName("notepad")) {
          try {
            if (candidate.MainWindowHandle != IntPtr.Zero && candidate.StartTime >= started) { notepad = candidate; notepadWindow = candidate.MainWindowHandle; break; }
          } catch (Exception) {}
        }
      }
      if (notepadWindow == IntPtr.Zero) throw new Exception("Notepad did not open a window");
    }
    static string ProcessName(IntPtr window) {
      if (window == IntPtr.Zero) return "";
      uint pid; GetWindowThreadProcessId(window, out pid);
      try { return Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch (Exception) { return "?"; }
    }
    static bool InMenu(IntPtr window) {
      if (window == IntPtr.Zero) return false;
      uint pid; uint thread = GetWindowThreadProcessId(window, out pid);
      GUITHREADINFO info = new GUITHREADINFO(); info.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
      return GetGUIThreadInfo(thread, ref info) && (info.flags & 0x1C) != 0;
    }
    static string ReadNotepad() {
      string found = null;
      EnumChildWindows(notepadWindow, delegate (IntPtr h, IntPtr l) {
        StringBuilder c = new StringBuilder(256); GetClassName(h, c, 256); string name = c.ToString();
        if (name == "Edit" || name.StartsWith("RichEdit")) {
          int n = (int)SendMessage(h, 0x000E, IntPtr.Zero, IntPtr.Zero);
          StringBuilder t = new StringBuilder(n + 1); SendMessage(h, 0x000D, (IntPtr)(n + 1), t); found = t.ToString(); return false;
        }
        return true;
      }, IntPtr.Zero);
      return found;
    }
    static string Helper(string exe, string args, string stdin) {
      ProcessStartInfo s = new ProcessStartInfo(exe, args);
      s.UseShellExecute = false; s.CreateNoWindow = true; s.RedirectStandardOutput = true; s.RedirectStandardInput = true;
      s.StandardOutputEncoding = Encoding.UTF8;
      Process h = Process.Start(s);
      if (stdin != null) { byte[] bytes = new UTF8Encoding(false).GetBytes(stdin); h.StandardInput.BaseStream.Write(bytes, 0, bytes.Length); }
      h.StandardInput.Close();
      string output = h.StandardOutput.ReadToEnd().Trim(); h.WaitForExit(20000);
      return output.StartsWith("{") ? output : Q(output);
    }
    // Triplets: virtual key, 1 for release, milliseconds to wait afterwards. Sent unmarked,
    // as another program (a key remapper, a mouse utility) would send them.
    static void Keys(int[] steps) {
      for (int i = 0; i + 2 < steps.Length; i += 3) {
        ushort vk = (ushort)steps[i];
        INPUT k = new INPUT(); k.type = 1; k.u.ki.wVk = vk; k.u.ki.wScan = (ushort)MapVirtualKey(vk, 0);
        k.u.ki.dwFlags = (steps[i + 1] != 0 ? 2u : 0u) | ((vk == 0x5B || vk == 0x5C || vk == 0xA3 || vk == 0xA5) ? 1u : 0u);
        // 2: a key-up carrying Yap's own input mark (native/win/marker.h), which the hotkey hook skips unheard: Windows
        // applies it, but the hook never hears it, like a release made on the secure desktop or in an admin's window.
        if (steps[i + 1] == 2) k.u.ki.dwExtraInfo = (IntPtr)0x59415021;
        SendInput(1, new INPUT[] { k }, Marshal.SizeOf(typeof(INPUT)));
        Pump(steps[i + 2]);
      }
    }
    // A button of Yap's windows whose name begins with these words, once it is on the screen.
    static AutomationElement FindButton(string name, int waitMs) {
      DateTime end = DateTime.Now.AddMilliseconds(waitMs);
      do {
        foreach (Process p in Process.GetProcessesByName("Yap")) {
          foreach (AutomationElement window in AutomationElement.RootElement.FindAll(TreeScope.Children, new PropertyCondition(AutomationElement.ProcessIdProperty, p.Id))) {
            try {
              foreach (AutomationElement b in window.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button)))
                if (b.Current.Name.StartsWith(name) && !b.Current.IsOffscreen && b.Current.BoundingRectangle.Width > 0) return b;
            } catch (ElementNotAvailableException) {}
          }
        }
        Pump(300);
      } while (DateTime.Now < end);
      return null;
    }
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    // A person's click: the pointer goes there, then the left button goes down and up.
    static string ClickButton(string name, int waitMs) {
      AutomationElement button = FindButton(name, waitMs);
      if (button == null) return null;
      System.Windows.Rect at = button.Current.BoundingRectangle;
      SetCursorPos((int)(at.X + at.Width / 2) - 3, (int)(at.Y + at.Height / 2)); Pump(200);
      SetCursorPos((int)(at.X + at.Width / 2), (int)(at.Y + at.Height / 2)); Pump(400);
      foreach (uint flag in new uint[] { 0x0002, 0x0004 }) {
        INPUT m = new INPUT(); m.type = 0; m.u.mi.dwFlags = flag;
        SendInput(1, new INPUT[] { m }, Marshal.SizeOf(typeof(INPUT))); Pump(80);
      }
      return at.ToString();
    }
    static bool Down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }
    static string Observe() {
      return "{\"win\":" + B(Down(0x5B) || Down(0x5C)) + ",\"ctrl\":" + B(Down(0x11)) + ",\"alt\":" + B(Down(0x12))
        + ",\"foreground\":" + Q(ProcessName(GetForegroundWindow())) + ",\"notepadMenu\":" + B(InMenu(notepadWindow))
        + ",\"notepadText\":" + Q(ReadNotepad()) + "}";
    }
    static void Cleanup() {
      try { if (notepad != null) notepad.Kill(); } catch (Exception) {}
      if (anchor != null) { anchor.Close(); anchor.Dispose(); }
    }

    public static string Typing(string inputExe, string text) {
      List<string> r = new List<string>();
      try {
        ShowAnchor(false);
        r.Add("\"anchorFront\":" + B(GetForegroundWindow() == anchor.Handle));
        StartNotepad();
        r.Add("\"notepad\":" + notepad.Id);
        r.Add("\"notepadFront\":" + B(Front(notepadWindow)));
        r.Add("\"capture\":" + Helper(inputExe, "capture", null));
        r.Add("\"typed\":" + Helper(inputExe, "", "{\"text\":" + Q(text) + ",\"target\":" + notepad.Id + "}"));
        Pump(600);
        r.Add("\"notepadText\":" + Q(ReadNotepad()));
        r.Add("\"moved\":" + Helper(inputExe, "", "{\"text\":\"x\",\"target\":" + (notepad.Id + 1) + "}"));
        // An Alt tap opens Notepad's menu bar; typed keys would be menu commands there.
        Keys(new int[] { 0xA4, 0, 40, 0xA4, 1, 400 });
        r.Add("\"menuOpened\":" + B(InMenu(notepadWindow)));
        r.Add("\"menu\":" + Helper(inputExe, "", "{\"text\":\"Hello\",\"target\":" + notepad.Id + "}"));
        Keys(new int[] { 0x1B, 0, 30, 0x1B, 1, 150, 0x1B, 0, 30, 0x1B, 1, 300 });
        r.Add("\"afterMenu\":" + Q(ReadNotepad()));
        r.Add("\"menuClosed\":" + B(!InMenu(notepadWindow)));
        // A password box in front.
        ShowAnchor(true);
        r.Add("\"passwordFront\":" + B(GetForegroundWindow() == anchor.Handle));
        r.Add("\"password\":" + Helper(inputExe, "", "{\"text\":\"secret\",\"target\":" + Process.GetCurrentProcess().Id + "}"));
        r.Add("\"passwordText\":" + Q(anchorBox.Text));
      } catch (Exception e) { r.Add("\"error\":" + Q(e.ToString())); }
      Cleanup();
      return "{" + string.Join(",", r.ToArray()) + "}";
    }

    static void Shot(string shotDir, string name) {
      if (shotDir == null || shotDir.Length == 0) return;
      Rectangle bounds = SystemInformation.VirtualScreen;
      using (Bitmap b = new Bitmap(bounds.Width, bounds.Height)) {
        using (Graphics g = Graphics.FromImage(b)) g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size);
        b.Save(System.IO.Path.Combine(shotDir, name), System.Drawing.Imaging.ImageFormat.Png);
      }
    }

    // Holds Ctrl+Win over Notepad for holdMs, then waits until Notepad's text stops changing. With backup, taps the
    // backup key Ctrl+Alt+Space instead (main.js syncBackupKey: Yap's key watcher is not running), holdMs apart.
    public static string Dictate(int holdMs, int waitMs, string shotDir, bool backup) {
      List<string> r = new List<string>();
      try {
        ShowAnchor(false);
        StartNotepad();
        if (shotDir != null && shotDir.Length > 0) {
          // A photograph shows Notepad alone: the driver's own window off screen, Notepad maximized
          // over the desktop, its text zoomed (Ctrl + numpad plus, six steps) so the words read.
          anchor.Left = -2000; Pump(200);
          ShowWindow(notepadWindow, 3); Front(notepadWindow); Pump(500);
          List<int> zoom = new List<int> { 0xA2, 0, 60 };
          for (int i = 0; i < 6; i++) zoom.AddRange(new int[] { 0x6B, 0, 30, 0x6B, 1, 120 });
          zoom.AddRange(new int[] { 0xA2, 1, 400 });
          Keys(zoom.ToArray());
        }
        r.Add("\"notepadFront\":" + B(Front(notepadWindow)));
        int[] tap = { 0xA2, 0, 40, 0xA4, 0, 40, 0x20, 0, 40, 0x20, 1, 40, 0xA4, 1, 40, 0xA2, 1, 200 };
        if (backup) Keys(tap); else Keys(new int[] { 0xA2, 0, 80, 0x5B, 0, holdMs / 2 });
        Shot(shotDir, "listening.png");
        Pump(backup ? holdMs : holdMs - holdMs / 2);
        if (backup) Keys(tap); else Keys(new int[] { 0x5B, 1, 60, 0xA2, 1, 200 });
        r.Add("\"afterRelease\":" + Observe());
        DateTime started = DateTime.Now, changed = DateTime.Now;
        string text = ReadNotepad() ?? "";
        while ((DateTime.Now - started).TotalMilliseconds < waitMs) {
          Pump(500);
          string now = ReadNotepad() ?? "";
          if (now != text) { text = now; changed = DateTime.Now; }
          if (text.Length > 0 && (DateTime.Now - changed).TotalMilliseconds > 3000) break;
        }
        r.Add("\"waitedMs\":" + (int)(DateTime.Now - started).TotalMilliseconds);
        r.Add("\"text\":" + Q(text));
        r.Add("\"foreground\":" + Q(ProcessName(GetForegroundWindow())));
        Shot(shotDir, "typed.png");
      } catch (Exception e) { r.Add("\"error\":" + Q(e.ToString())); }
      Cleanup();
      return "{" + string.Join(",", r.ToArray()) + "}";
    }

    // A hands-free dictation over Notepad: Ctrl+Win with Space, let go. Extended by a click on Long record after extendMs.
    public static string Long(int recordMs, int extendMs, string end, int waitMs, string shotDir) {
      List<string> r = new List<string>();
      try {
        ShowAnchor(false);
        StartNotepad();
        r.Add("\"notepadFront\":" + B(Front(notepadWindow)));
        Keys(new int[] { 0xA2, 0, 80, 0x5B, 0, 300, 0x20, 0, 40, 0x20, 1, 100, 0x5B, 1, 60, 0xA2, 1, 200 });
        DateTime began = DateTime.Now;
        if (extendMs > 0) {
          Pump(extendMs);
          Shot(shotDir, "long-" + end + "-hands-free.png");
          r.Add("\"button\":" + Q(ClickButton("Long record", 20000)));
          Pump(2500);
          r.Add("\"frontAfterClick\":" + Q(ProcessName(GetForegroundWindow())));
          Shot(shotDir, "long-" + end + "-extended.png");
        } else {
          // From 3:30 the bar says when the dictation stops.
          Pump(Math.Min(recordMs, 215000));
          Shot(shotDir, "long-" + end + "-warned.png");
          r.Add("\"offered\":" + B(FindButton("Long record", 3000) != null));
        }
        while ((DateTime.Now - began).TotalMilliseconds < recordMs) Pump(200);
        r.Add("\"recordedMs\":" + (int)(DateTime.Now - began).TotalMilliseconds);
        Shot(shotDir, "long-" + end + "-before-end.png");
        if (end == "kill") {
          foreach (string name in new string[] { "Yap", "hotkeys", "speech" })
            foreach (Process p in Process.GetProcessesByName(name)) try { p.Kill(); } catch (Exception) {}
          Pump(2000);
        } else {
          if (end == "key") Keys(new int[] { 0xA2, 0, 60, 0x5B, 0, 200, 0x5B, 1, 60, 0xA2, 1, 200 });
          DateTime stopped = DateTime.Now, changed = DateTime.Now;
          string text = ReadNotepad() ?? "";
          while ((DateTime.Now - stopped).TotalMilliseconds < waitMs) {
            Pump(500);
            string now = ReadNotepad() ?? "";
            if (now != text) { text = now; changed = DateTime.Now; }
            if (text.Length > 0 && (DateTime.Now - changed).TotalMilliseconds > 4000) break;
          }
          r.Add("\"waitedMs\":" + (int)(DateTime.Now - stopped).TotalMilliseconds);
          r.Add("\"typed\":" + text.Length);
          Shot(shotDir, "long-" + end + "-after.png");
        }
      } catch (Exception e) { r.Add("\"error\":" + Q(e.ToString())); }
      Cleanup();
      return "{" + string.Join(",", r.ToArray()) + "}";
    }

    public static string Press(string names, string shotDir) {
      List<string> r = new List<string>();
      try {
        foreach (string name in names.Split('|')) { r.Add(Q(name) + ":" + Q(ClickButton(name, 20000))); Pump(1500); Shot(shotDir, "press-" + name + ".png"); }
      } catch (Exception e) { r.Add("\"error\":" + Q(e.ToString())); }
      return "{" + string.Join(",", r.ToArray()) + "}";
    }

    public static string Hotkeys(string which) {
      List<string> r = new List<string>();
      try {
        ShowAnchor(false);
        StartNotepad();
        r.Add("\"notepadFront\":" + B(Front(notepadWindow)));
        int mod = which == "alt" ? 0xA4 : 0x5B;
        // Hold the shortcut and let go of the second key first, then of Ctrl first.
        Keys(new int[] { 0xA2, 0, 60, mod, 0, 400, mod, 1, 60, 0xA2, 1, 700 });
        r.Add("\"hold\":" + Observe());
        Keys(new int[] { 0xA2, 0, 60, mod, 0, 400, 0xA2, 1, 60, mod, 1, 700 });
        r.Add("\"holdCtrlFirst\":" + Observe());
        if (which != "alt") {
          // Space locks (and never reaches Notepad); a fresh press stops.
          Keys(new int[] { 0xA2, 0, 60, mod, 0, 300, 0x20, 0, 40, 0x20, 1, 100, mod, 1, 60, 0xA2, 1, 500, 0xA2, 0, 60, mod, 0, 200, mod, 1, 60, 0xA2, 1, 700 });
          r.Add("\"lock\":" + Observe());
        }
        if (which == "alt") {
          // Alt pressed and let go, its release never heard by the hook, then Ctrl alone: no dictation (Nov 12 2026).
          Front(notepadWindow);
          Keys(new int[] { 0xA4, 0, 60, 0xA4, 2, 200, 0xA2, 0, 400, 0xA2, 1, 700 });
          r.Add("\"lostRelease\":" + Observe());
          // The lone Alt opened Notepad's menu bar: close it before the control below.
          Keys(new int[] { 0x1B, 0, 30, 0x1B, 1, 150, 0x1B, 0, 30, 0x1B, 1, 300 });
        }
        // Control: the same key tapped on its own still does what Windows does with it.
        Front(notepadWindow);
        Keys(new int[] { mod, 0, 60, mod, 1, 1500 });
        r.Add("\"plainTap\":" + Observe());
        Keys(new int[] { 0x1B, 0, 30, 0x1B, 1, 150, 0x1B, 0, 30, 0x1B, 1, 300 });
      } catch (Exception e) { r.Add("\"error\":" + Q(e.ToString())); }
      Cleanup();
      return "{" + string.Join(",", r.ToArray()) + "}";
    }
  }
}
'@
if ($Scenario -eq 'typing') {
  $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TextBase64))
  $result = [YapDesk.D]::Typing($InputExe, $text)
} elseif ($Scenario -eq 'hotkeys') {
  $result = [YapDesk.D]::Hotkeys($Keys)
} elseif ($Scenario -eq 'dictate') {
  $result = [YapDesk.D]::Dictate($HoldMs, $WaitMs, $ShotDir, $Keys -eq 'backup')
} elseif ($Scenario -eq 'long') {
  $result = [YapDesk.D]::Long($HoldMs, $ExtendMs, $End, $WaitMs, $ShotDir)
} elseif ($Scenario -eq 'press') {
  $result = [YapDesk.D]::Press($Buttons, $ShotDir)
} else { throw "Unknown scenario $Scenario" }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[Console]::Out.WriteLine('RESULT ' + $result)
