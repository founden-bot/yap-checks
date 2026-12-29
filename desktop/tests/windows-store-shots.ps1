# Microsoft Store screenshots of the real Store package (run after windows-msix.ps1, which
# signs the package with a throwaway certificate and trusts it): installs it, dictates the
# sentences in tests\fixtures\screenshots into Notepad (Chromium's fake capture device plays
# each one in place of a microphone), photographs the screen while Yap listens and once the
# words are typed, then the app's own History and Settings screens, and frames each
# capture on a 1920 x 1080 canvas with one headline (the Store's desktop screenshot size).
# Colours come from theme.css (scripts/sync-brand.cjs). Output: ci-results\store-shots\*.png.
# Run with Windows PowerShell (the Appx cmdlets).
param([string]$Package = '')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$raw = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results\store-raw')
$out = New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot '..\ci-results\store-shots')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, System.IO.Compression.FileSystem
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace YapStoreShots {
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
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attribute, out RECT value, int size);

    /* The app window: the largest visible window titled Yap owned by a Yap process (the
       floating microphone is a small window with the same title). */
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
      /* The visible frame (DWMWA_EXTENDED_FRAME_BOUNDS), not the window rectangle, whose invisible
         resize borders would show the desktop behind the window. */
      RECT r; if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(h, out r);
      using (Bitmap b = new Bitmap(r.Right - r.Left, r.Bottom - r.Top)) {
        using (Graphics g = Graphics.FromImage(b)) g.CopyFromScreen(r.Left, r.Top, 0, 0, b.Size);
        b.Save(path, System.Drawing.Imaging.ImageFormat.Png);
        return path + " " + b.Width + "x" + b.Height;
      }
    }

    /* One Store screenshot: the headline and its line on the brand's wash, the capture below,
       never enlarged, in a thin frame. */
    public static void Frame(string capture, string path, string title, string subtitle, string wash, string ink, string muted, string line) {
      const int W = 1920, H = 1080, top = 250, pad = 60;
      using (Bitmap canvas = new Bitmap(W, H))
      using (Graphics g = Graphics.FromImage(canvas))
      using (Image shot = Image.FromFile(capture)) {
        g.SmoothingMode = SmoothingMode.AntiAlias; g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
        g.Clear(ColorTranslator.FromHtml(wash));
        StringFormat center = new StringFormat(); center.Alignment = StringAlignment.Center;
        using (Font big = new Font("Segoe UI Semibold", 54, FontStyle.Regular, GraphicsUnit.Pixel))
        using (Font small = new Font("Segoe UI", 30, FontStyle.Regular, GraphicsUnit.Pixel))
        using (Brush inkBrush = new SolidBrush(ColorTranslator.FromHtml(ink)))
        using (Brush mutedBrush = new SolidBrush(ColorTranslator.FromHtml(muted))) {
          g.DrawString(title, big, inkBrush, new RectangleF(0, 78, W, 80), center);
          g.DrawString(subtitle, small, mutedBrush, new RectangleF(0, 160, W, 50), center);
        }
        double scale = Math.Min(1.0, Math.Min((W - 2.0 * pad) / shot.Width, (H - top - pad) / (double)shot.Height));
        int w = (int)Math.Round(shot.Width * scale), h = (int)Math.Round(shot.Height * scale);
        int x = (W - w) / 2, y = top + (H - top - pad - h) / 2;
        using (Brush shade = new SolidBrush(Color.FromArgb(28, 15, 23, 42))) g.FillRectangle(shade, x - 2, y + 6, w + 4, h + 4);
        g.DrawImage(shot, new Rectangle(x, y, w, h));
        using (Pen frame = new Pen(ColorTranslator.FromHtml(line), 2)) g.DrawRectangle(frame, x - 1, y - 1, w + 1, h + 1);
        canvas.Save(path, System.Drawing.Imaging.ImageFormat.Png);
      }
    }
  }
}
'@
function Stop-Yap { Get-Process Yap, hotkeys, speech -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Seconds 2 }
function Wait-Yap([int]$seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) { if (Get-Process hotkeys -ErrorAction SilentlyContinue) { return $true }; Start-Sleep -Seconds 1 }
  return $false
}

# 0. A full HD screen, the size the Store shows desktop screenshots at.
try { Set-DisplayResolution -Width 1920 -Height 1080 -Force; Start-Sleep -Seconds 3 } catch { Write-Host "Display resolution unchanged: $($_.Exception.Message)" }
$screen = [System.Windows.Forms.SystemInformation]::VirtualScreen
Write-Host "Screen: $($screen.Width)x$($screen.Height)"

# 1. The Store package, as windows-msix.ps1 signed it.
if (-not $Package) { $Package = Get-ChildItem (Join-Path $PSScriptRoot '..\dist-win') -Filter '*-store-x64.appx' | Select-Object -First 1 -ExpandProperty FullName }
Add-AppxPackage -Path $Package
$zip = [IO.Compression.ZipFile]::OpenRead($Package)
$manifest = [xml](New-Object IO.StreamReader ($zip.GetEntry('AppxManifest.xml').Open())).ReadToEnd()
$zip.Dispose()
$pkg = Get-AppxPackage -Name $manifest.Package.Identity.Name
$pfn = $pkg.PackageFamilyName
$exe = Join-Path $pkg.InstallLocation 'app\Yap.exe'
Write-Host "Installed $($pkg.PackageFullName)"

# 2. One dictation per sentence; the last one is photographed while Yap listens and once typed.
$driver = Join-Path $PSScriptRoot 'windows-desktop.ps1'
$clips = @(Get-ChildItem (Join-Path $PSScriptRoot 'fixtures\screenshots') -Filter '*.wav' | Sort-Object Name)
foreach ($clip in $clips) {
  Stop-Yap
  Invoke-CommandInDesktopPackage -PackageFamilyName $pfn -AppId 'Yap' -Command $exe -Args "--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=$($clip.FullName)%noloop"
  if (-not (Wait-Yap 90)) { throw 'The packaged app did not start its hotkey helper' }
  Start-Sleep -Seconds 10
  $holdMs = [int](($clip.Length - 44) / 32) + 1500
  $arguments = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $driver, '-Scenario', 'dictate', '-HoldMs', $holdMs, '-WaitMs', 240000)
  if ($clip -eq $clips[-1]) { $arguments += @('-ShotDir', $raw.FullName) }
  $output = & powershell.exe @arguments 2>&1 | Out-String
  $line = ($output -split "`r?`n") | Where-Object { $_.StartsWith('RESULT ') } | Select-Object -First 1
  Write-Host "$($clip.Name): $line"
}
Stop-Yap

# 3. The app window: History and Settings (sidebar rows as the app lays them out).
Start-Process "shell:AppsFolder\$pfn!Yap"
$deadline = (Get-Date).AddSeconds(60)
do { Start-Sleep -Seconds 2; $window = [YapStoreShots.W]::Find() } while ($window -eq [IntPtr]::Zero -and (Get-Date) -lt $deadline)
if ($window -eq [IntPtr]::Zero) { throw 'The Yap window did not open' }
Start-Sleep -Seconds 3
[YapStoreShots.W]::Front($window)
foreach ($shot in @(@{ name = 'history'; y = 194 }, @{ name = 'settings'; y = 235 })) {
  [YapStoreShots.W]::Click($window, 80, $shot.y)
  Start-Sleep -Seconds 1
  Write-Host ([YapStoreShots.W]::Capture($window, (Join-Path $raw "$($shot.name).png")))
}
Stop-Yap
Remove-AppxPackage -Package $pkg.PackageFullName

# 4. Framed at 1920 x 1080 with one headline each.
$theme = Get-Content (Join-Path $PSScriptRoot '..\theme.css') -Raw
function Color([string]$name) { if ($theme -match "--$name\s*:\s*(#[0-9A-Fa-f]{6})") { return $Matches[1] } throw "theme.css has no --$name" }
$wash = Color 'wash'; $ink = Color 'ink'; $muted = Color 'muted'; $line = '#DCE4F5'
$frames = @(
  @{ file = '1-dictate-anywhere.png'; capture = 'typed.png'; title = 'Dictate into any app on your PC.'; subtitle = 'Hold Ctrl + Win, speak, let go. Yap types your words where your cursor is.' },
  @{ file = '2-listening.png'; capture = 'listening.png'; title = 'Speak while you hold the shortcut.'; subtitle = 'A small microphone shows when Yap is listening.' },
  @{ file = '3-history.png'; capture = 'history.png'; title = 'Every dictation stays on your PC.'; subtitle = 'Search, copy or delete your history. Nothing is uploaded.' },
  @{ file = '4-private.png'; capture = 'settings.png'; title = 'Private by design.'; subtitle = 'Speech recognition runs on your PC. Your voice is never uploaded.' }
)
foreach ($f in $frames) {
  $capture = Join-Path $raw $f.capture
  if (-not (Test-Path $capture)) { Write-Host "missing capture $($f.capture)"; continue }
  [YapStoreShots.W]::Frame($capture, (Join-Path $out $f.file), $f.title, $f.subtitle, $wash, $ink, $muted, $line)
  Write-Host "framed $($f.file)"
}
