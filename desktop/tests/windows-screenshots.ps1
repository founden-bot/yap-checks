# Real screenshots of a released Yap for Windows (for listings): installs the published
# installer exactly as customers get it, dictates the sentences in tests\fixtures\screenshots
# (Chromium's fake capture device plays each one in place of a microphone; licensing is
# switched to preview in the installed copy so no subscription is needed), then photographs
# the app's own History and Settings screens. Run on a Windows desktop session:
#   powershell -File tests\windows-screenshots.ps1 -Version 0.7.37
param([string]$Version = '0.7.37')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$results = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results\shots')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace YapShots {
  public static class W {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool on);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);

    /* The control center: the largest visible window titled Yap owned by a Yap process. */
    public static IntPtr Find() {
      List<uint> pids = new List<uint>();
      foreach (Process p in Process.GetProcessesByName("Yap")) pids.Add((uint)p.Id);
      IntPtr best = IntPtr.Zero; int area = 0;
      EnumWindows(delegate (IntPtr h, IntPtr l) {
        uint pid; GetWindowThreadProcessId(h, out pid);
        if (!pids.Contains(pid) || !IsWindowVisible(h)) return true;
        StringBuilder t = new StringBuilder(64); GetWindowText(h, t, 64);
        RECT r; GetWindowRect(h, out r);
        int a = (r.Right - r.Left) * (r.Bottom - r.Top);
        if (t.ToString() == "Yap" && a > area && r.Right - r.Left > 500) { best = h; area = a; }
        return true;
      }, IntPtr.Zero);
      return best;
    }
    public static void Front(IntPtr h) {
      SetForegroundWindow(h); Thread.Sleep(200);
      if (GetForegroundWindow() == h) return;
      uint pid; uint other = GetWindowThreadProcessId(GetForegroundWindow(), out pid), self = GetCurrentThreadId();
      AttachThreadInput(self, other, true); BringWindowToTop(h); SetForegroundWindow(h); AttachThreadInput(self, other, false);
      Thread.Sleep(300);
    }
    /* A left click at a point given relative to the window's top-left corner. */
    public static void Click(IntPtr h, int x, int y) {
      RECT r; GetWindowRect(h, out r);
      int sx = r.Left + x, sy = r.Top + y, w = GetSystemMetrics(0), hgt = GetSystemMetrics(1);
      INPUT[] input = new INPUT[3];
      for (int i = 0; i < 3; i++) { input[i].type = 0; input[i].u.mi.dx = sx * 65535 / (w - 1); input[i].u.mi.dy = sy * 65535 / (hgt - 1); }
      input[0].u.mi.dwFlags = 0x8001; /* move, absolute */
      input[1].u.mi.dwFlags = 0x8002; /* left down */
      input[2].u.mi.dwFlags = 0x8004; /* left up */
      SendInput(3, input, Marshal.SizeOf(typeof(INPUT)));
      Thread.Sleep(900);
    }
    public static string Capture(IntPtr h, string path) {
      RECT r; GetWindowRect(h, out r);
      using (Bitmap b = new Bitmap(r.Right - r.Left, r.Bottom - r.Top)) {
        using (Graphics g = Graphics.FromImage(b)) g.CopyFromScreen(r.Left, r.Top, 0, 0, b.Size);
        b.Save(path, System.Drawing.Imaging.ImageFormat.Png);
        return path + " " + b.Width + "x" + b.Height;
      }
    }
  }
}
'@

# 1. The released installer, exactly as customers download it.
$installer = Join-Path $env:TEMP "Yap-$Version-win-x64.exe"
Invoke-WebRequest -UseBasicParsing "https://github.com/founden-bot/yap-releases/releases/download/v$Version/Yap-$Version-win-x64.exe" -OutFile $installer
$setup = Start-Process $installer -ArgumentList '/S' -Wait -PassThru
Write-Host "Installed $Version (installer exit $($setup.ExitCode))"
$deadline = (Get-Date).AddSeconds(90)
do { $exe = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Programs') -Filter 'Yap.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName; if (-not $exe) { Start-Sleep 2 } } while (-not $exe -and (Get-Date) -lt $deadline)
if (-not $exe) { throw 'Yap.exe was not installed' }
$config = Join-Path (Split-Path $exe) 'resources\app\license-config.json'
$license = Get-Content $config -Raw | ConvertFrom-Json
$license.launched = $false
[IO.File]::WriteAllText($config, ($license | ConvertTo-Json -Depth 5))

# 2. One dictation per sentence, each played into a fresh launch.
$driver = Join-Path $PSScriptRoot 'windows-desktop.ps1'
foreach ($clip in Get-ChildItem (Join-Path $PSScriptRoot 'fixtures\screenshots') -Filter '*.wav' | Sort-Object Name) {
  Get-Process Yap, hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2
  Start-Process $exe -ArgumentList '--use-fake-device-for-media-stream', "--use-file-for-fake-audio-capture=$($clip.FullName)%noloop" | Out-Null
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline -and -not (Get-Process hotkeys -ErrorAction SilentlyContinue)) { Start-Sleep 1 }
  Start-Sleep -Seconds 8
  $holdMs = [int](($clip.Length - 44) / 32) + 1500
  $output = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $driver -Scenario dictate -HoldMs $holdMs -WaitMs 240000 2>&1 | Out-String
  $line = ($output -split "`r?`n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
  Write-Host "$($clip.Name): $line"
}

# 3. Open the window and photograph History and Settings (sidebar rows as the app lays them out).
Start-Process $exe | Out-Null
Start-Sleep -Seconds 4
$window = [YapShots.W]::Find()
if ($window -eq [IntPtr]::Zero) { throw 'The Yap window did not open' }
[YapShots.W]::Front($window)
foreach ($shot in @(@{ name = 'history'; y = 194 }, @{ name = 'settings'; y = 235 })) {
  [YapShots.W]::Click($window, 80, $shot.y)
  Start-Sleep -Seconds 1
  Write-Host ([YapShots.W]::Capture($window, (Join-Path $results "$($shot.name).png")))
}
Get-Process Yap, hotkeys -ErrorAction SilentlyContinue | Stop-Process -Force
