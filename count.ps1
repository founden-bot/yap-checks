# What Windows reports when text is entered with SendInput as Unicode key events (KEYEVENTF_UNICODE), the way
# dictation programs type: key events seen by a low-level keyboard hook, how many carry the "injected" flag, whether
# raw input names a keyboard for them, and whether the system's idle clock is reset.
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Windows.Forms; using System.Threading;
public class Count : Form {
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit, Size = 40)] struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint size, time; }
  [StructLayout(LayoutKind.Sequential)] struct KBD { public uint vk, scan, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct RID { public ushort page, usage; public uint flags; public IntPtr target; }
  [StructLayout(LayoutKind.Sequential)] struct RIH { public uint type, size; public IntPtr device, wParam; }
  delegate IntPtr Hook(int code, IntPtr w, IntPtr l);
  [DllImport("user32", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int id, Hook h, IntPtr m, uint t);
  [DllImport("user32")] static extern IntPtr CallNextHookEx(IntPtr h, int c, IntPtr w, IntPtr l);
  [DllImport("user32")] static extern bool GetLastInputInfo(ref LASTINPUTINFO i);
  [DllImport("user32", SetLastError = true)] static extern bool RegisterRawInputDevices(RID[] d, uint n, uint size);
  [DllImport("user32")] static extern uint GetRawInputData(IntPtr h, uint cmd, out RIH d, ref uint size, uint header);
  [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("kernel32")] static extern IntPtr GetModuleHandle(string n);
  [DllImport("kernel32")] static extern uint GetTickCount();
  static int down, injected, raw, rawNoDevice; static Hook keep; TextBox box = new TextBox { Multiline = true, Dock = DockStyle.Fill };
  static uint Idle() { var i = new LASTINPUTINFO { size = 8 }; GetLastInputInfo(ref i); return GetTickCount() - i.time; }
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0xFF) { RIH h; uint s = (uint)Marshal.SizeOf(typeof(RIH)); GetRawInputData(m.LParam, 0x10000005, out h, ref s, s); if (h.type == 1) { raw++; if (h.device == IntPtr.Zero) rawNoDevice++; } }
    base.WndProc(ref m);
  }
  static void Pump(int ms) { var end = Environment.TickCount + ms; while (Environment.TickCount < end) { Application.DoEvents(); Thread.Sleep(1); } }
  static int Send(string text, int batch, bool plain) {
    int sent = 0;
    for (int at = 0; at < text.Length; at += batch) {
      int n = Math.Min(batch, text.Length - at); var e = new INPUT[n * 2];
      for (int k = 0; k < n; k++) { e[2*k].type = e[2*k+1].type = 1; e[2*k].ki.scan = e[2*k+1].ki.scan = text[at + k]; e[2*k].ki.flags = 4; e[2*k+1].ki.flags = 6; if (plain) { e[2*k].ki.vk = e[2*k+1].ki.vk = 0x41; e[2*k].ki.scan = e[2*k+1].ki.scan = 30; e[2*k].ki.flags = 0; e[2*k+1].ki.flags = 2; } }
      sent += (int)SendInput((uint)e.Length, e, Marshal.SizeOf(typeof(INPUT))); Pump(5);
    }
    return sent;
  }
  public static void Run() {
    var f = new Count(); f.Controls.Add(f.box); f.Show(); f.Activate(); SetForegroundWindow(f.Handle); f.box.Focus(); Pump(800);
    keep = (c, w, l) => { if (c >= 0 && ((int)w == 0x100 || (int)w == 0x104)) { var k = (KBD)Marshal.PtrToStructure(l, typeof(KBD)); down++; if ((k.flags & 0x10) != 0) injected++; } return CallNextHookEx(IntPtr.Zero, c, w, l); };
    IntPtr hook = IntPtr.Zero; int why = 0; var ready = new ManualResetEvent(false);
    var watcher = new Thread(() => { hook = SetWindowsHookEx(13, keep, GetModuleHandle(null), 0); why = Marshal.GetLastWin32Error(); ready.Set(); Application.Run(); }); watcher.IsBackground = true; watcher.SetApartmentState(ApartmentState.STA); watcher.Start(); ready.WaitOne(5000);
    if (hook == IntPtr.Zero) throw new Exception("no hook " + why);
    string text = ""; while (text.Length < 530) text += "Response B is better because it answers the question. "; text = text.Substring(0, 530);
    for (int round = 1; round <= 8; round++) { bool plain = round <= 2 || round == 6; if (round == 6) {
    if (!RegisterRawInputDevices(new[] { new RID { page = 1, usage = 6, flags = 0x100, target = f.Handle } }, 1, (uint)Marshal.SizeOf(typeof(RID)))) throw new Exception("no raw " + Marshal.GetLastWin32Error()); }
      f.box.Clear(); down = injected = raw = rawNoDevice = 0; Pump(3000); uint before = Idle(); var t = System.Diagnostics.Stopwatch.StartNew();
      int sent = Send(text, 400, plain); long took = t.ElapsedMilliseconds; uint after = Idle(); Pump(500);
      Console.WriteLine("round " + round + (round < 6 ? " [hook only]" : " [raw input on]") + (plain ? " CONTROL (ordinary A key)" : " text as Unicode events") + ": sent " + sent + " events in " + took + " ms; in the box " + f.box.Text.Length + " of 530 (same: " + (f.box.Text == text) + "); hook saw " + down + " key presses, injected " + injected + "; raw input " + raw + ", with no keyboard named " + rawNoDevice + "; idle before " + before + " ms, right after " + after + " ms");
    }
  }
}
'@
[Count]::Run()
