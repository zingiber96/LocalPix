# Installs, upgrades and uninstalls LocalPix for real on Windows, and checks
# that files belonging to the user are never touched (see build/installer.nsh).
#
# Runs in CI (.github/workflows/windows-installer.yml). Don't run it on a PC
# where you use LocalPix: it removes the installed copy.
#
#   pwsh scripts/test-windows-installer.ps1 -Installer <new.exe> -OldInstaller <v1.4.3.exe>

param(
  [Parameter(Mandatory)] [string] $Installer,
  [Parameter(Mandatory)] [string] $OldInstaller,
  [string] $ScreenshotDir = 'installer-screenshots'
)
$ErrorActionPreference = 'Stop'
$Installer = (Resolve-Path $Installer).Path
$OldInstaller = (Resolve-Path $OldInstaller).Path
New-Item -ItemType Directory -Force $ScreenshotDir | Out-Null
$ScreenshotDir = (Resolve-Path $ScreenshotDir).Path

$script:failed = 0
function Check([string] $name, [bool] $ok, [string] $detail = '') {
  $tag = if ($ok) { 'PASS' } else { 'FAIL'; }
  Write-Host "$tag  $name$(if ($detail) { " - $detail" })"
  if (-not $ok) { $script:failed++ }
}

# --- Driving the installer window -------------------------------------------
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Win {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static IntPtr Dialog(uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      var c = new StringBuilder(64); GetClassName(h, c, 64);
      if (p == pid && IsWindowVisible(h) && c.ToString() == "#32770") { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  // Visible, enabled control with this id anywhere inside the dialog.
  public static IntPtr Control(IntPtr dlg, int id) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(dlg, (h, l) => {
      if (GetDlgCtrlID(h) == id && IsWindowVisible(h) && IsWindowEnabled(h)) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  // Everything visible in the dialog, for the log when something goes wrong.
  public static string Describe(IntPtr dlg) {
    var lines = new List<string>();
    EnumChildWindows(dlg, (h, l) => {
      if (IsWindowVisible(h)) lines.Add(GetDlgCtrlID(h) + (IsWindowEnabled(h) ? "" : " (disabled)") + ": " + Text(h).Replace("\r\n", " "));
      return true;
    }, IntPtr.Zero);
    return Text(dlg) + "\n    " + string.Join("\n    ", lines);
  }
  public static string Text(IntPtr h) { var s = new StringBuilder(1024); SendMessage(h, 0x000D, (IntPtr)1024, s); return s.ToString(); }
  public static void SetText(IntPtr h, string t) { SendMessage(h, 0x000C, IntPtr.Zero, t); }
  // What the dialog receives when a button is pressed. Unlike BM_CLICK this
  // also works while the installer isn't the active window.
  public static void Press(IntPtr dlg, int id) { PostMessage(dlg, 0x0111, (IntPtr)id, Control(dlg, id)); }
  public static void Untick(IntPtr h) { SendMessage(h, 0x00F1, IntPtr.Zero, (string)null); }
}
'@

function Save-Screenshot([string] $name) {
  try {
    $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
    [System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
    $bmp.Save((Join-Path $ScreenshotDir "$name.png"))
  } catch { Write-Host "(no screenshot: $_)" }
}

# Click through the setup screens. $Dir is typed into the folder page.
# Returns the folder the page offered before we changed it.
function Install-WithWizard([string] $Dir, [string] $shot) {
  # Control ids. PowerShell ignores case in names, so $NEXT and $next would clash.
  $idNext = 1; $idFolder = 1019; $idRunApp = 1203
  $offered = $null
  $p = Start-Process $Installer -PassThru
  $deadline = (Get-Date).AddMinutes(2)
  $seen = ''
  while (-not $p.HasExited) {
    if ((Get-Date) -gt $deadline) {
      Write-Host "stuck at: $(if ($dlg) { [Win]::Describe($dlg) } else { 'no window' })"
      Save-Screenshot "$shot-stuck"; $p.Kill(); throw "Installer got stuck ($shot)"
    }
    Start-Sleep -Milliseconds 700
    $dlg = [Win]::Dialog($p.Id)
    if ($dlg -eq [IntPtr]::Zero) { continue }
    $page = [Win]::Describe($dlg)
    if ($page -ne $seen) { Write-Host "  page: $page"; $seen = $page }
    $next = [Win]::Control($dlg, $idNext)
    if ($next -eq [IntPtr]::Zero) { continue }   # copying files
    $folder = [Win]::Control($dlg, $idFolder)
    $run = [Win]::Control($dlg, $idRunApp)
    if ($folder -ne [IntPtr]::Zero) {
      if ($null -eq $offered) { $offered = [Win]::Text($folder) }
      if ($Dir) { [Win]::SetText($folder, $Dir) }
      Save-Screenshot "$shot-folder"
    } elseif ($run -ne [IntPtr]::Zero) {
      Save-Screenshot "$shot-finish"
      [Win]::Untick($run)                        # "Run LocalPix"
    } else {
      Save-Screenshot "$shot-other"
    }
    [Win]::Press($dlg, $idNext)
  }
  return $offered
}

function Install-Silent([string] $exe, [string] $Dir, [string] $Mode) {
  # /D must come last and must not be quoted, even with spaces.
  $a = "/S $Mode$(if ($Dir) { " /D=$Dir" })"
  $p = Start-Process $exe -ArgumentList $a -PassThru -Wait
  return $p.ExitCode
}

function Get-InstallDir {
  $k = Get-ChildItem 'HKCU:\Software' -ErrorAction SilentlyContinue |
    ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
    Where-Object { $_.PSObject.Properties['InstallLocation'] -and $_.InstallLocation -like '*LocalPix*' }
  return $(if ($k) { @($k)[0].InstallLocation } else { $null })
}

function Uninstall([string] $dir, [string] $Mode) {
  # _?= makes the uninstaller run in place, so -Wait really waits. The
  # uninstaller can't delete itself that way, so run a copy.
  $copy = Join-Path $env:TEMP 'localpix-uninstall.exe'
  Copy-Item (Join-Path $dir 'Uninstall LocalPix.exe') $copy -Force
  Start-Process $copy -ArgumentList "/S $Mode _?=$dir" -Wait
}

function Test-Installed([string] $dir) {
  (Test-Path "$dir\LocalPix.exe") -and (Test-Path "$dir\resources\app.asar")
}

# Start the installed app, run $action with its server's address, and close it.
function Use-App([string] $dir, [scriptblock] $action) {
  $app = Start-Process "$dir\LocalPix.exe" -PassThru
  try {
    foreach ($i in 1..30) {
      Start-Sleep 1
      if ($app.HasExited) { return $false }
      $pids = @(Get-Process LocalPix -ErrorAction SilentlyContinue).Id
      $port = Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -ErrorAction SilentlyContinue |
        Where-Object { $_.OwningProcess -in $pids } | Select-Object -First 1
      if ($port) { return & $action "http://127.0.0.1:$($port.LocalPort)" }
    }
    return $false
  } finally {
    Get-Process LocalPix -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep 2
  }
}

function Test-AppStarts([string] $dir) {
  Use-App $dir { param($url) [bool] (Invoke-RestMethod "$url/api/config").version }
}

# One small file for each decoder and encoder that the installed app has to
# find in its own folder: RAW, PDF, animated AVIF and ImageMagick. Returns
# whether the app started.
function Test-AppConverts([string] $dir) {
  $samples = "$root\samples"
  New-Item -ItemType Directory $samples | Out-Null
  node -e @'
    const fs = require('fs'), path = require('path'), sharp = require('sharp');
    const { buildDng } = require('./test/raw-sample.cjs');
    const save = (name) => path.join(process.argv[1], name);
    fs.writeFileSync(save('photo.dng'), buildDng());
    fs.writeFileSync(save('page.pdf'), '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n'
      + '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
      + '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 72 72]>>endobj\ntrailer<</Root 1 0 R>>\n');
    const frames = Buffer.concat([0, 120, 240].map((v) => Buffer.alloc(32 * 32 * 3, v)));
    sharp(frames, { raw: { width: 32, height: 96, channels: 3, pageHeight: 32 } }).gif().toFile(save('clip.gif'));
    sharp(frames, { raw: { width: 32, height: 96, channels: 3 } }).png().toFile(save('picture.png'));
'@ $samples
  Use-App $dir {
    param($url)
    foreach ($case in ('photo.dng', 'jpeg'), ('page.pdf', 'png'), ('clip.gif', 'avif'), ('picture.png', 'jp2')) {
      $file, $target = $case
      try {
        $r = Invoke-RestMethod "$url/api/convert" -Method Post -Form @{
          image = Get-Item "$samples\$file"; targetFormat = $target; animation = '{"mode":"keep"}'
        }
        $ok = ($r.convertedSize -gt 0) -and ($file -ne 'clip.gif' -or $r.frameCount -eq 3)
        Check "installed app converts $file to $target" $ok "$($r.convertedSize) bytes"
      } catch {
        Check "installed app converts $file to $target" $false "$_"
      }
    }
    $true
  }
}

$root = 'C:\lp-installer-test'
if (Test-Path $root) { Remove-Item -Recurse -Force $root }
New-Item -ItemType Directory $root | Out-Null

Write-Host "`n== Upgrading a v1.4.3 install keeps it where it was"
Install-Silent $OldInstaller | Out-Null
$oldDir = Get-InstallDir
Check 'v1.4.3 installed' (Test-Installed $oldDir) $oldDir
$offered = Install-WithWizard '' 'upgrade'
Check 'folder page offers the current folder' ($offered -eq $oldDir) $offered
Check 'installed in the same folder' ((Get-InstallDir) -eq $oldDir) (Get-InstallDir)
Check 'app starts' (Test-AppStarts $oldDir)

Write-Host "`n== Moving it into a folder that already holds photos"
$photos = "$root\LocalPix Photos"
New-Item -ItemType Directory "$photos\resources" | Out-Null
Set-Content "$photos\holiday.jpg" 'photo'
Set-Content "$photos\resources\nested.jpg" 'photo'
Install-WithWizard $photos 'photos' | Out-Null
$dir = Get-InstallDir
Check 'app gets its own subfolder' ($dir -eq "$photos\LocalPix") $dir
Check 'app installed there' (Test-Installed $dir)
Check 'old copy removed' (-not (Test-Path "$oldDir\LocalPix.exe"))
Check 'app starts from the new folder' (Test-AppConverts $dir)

Write-Host "`n== Silent upgrade with the user's files inside the app folder"
$mine = 'converted.webp', 'My exports\a.png', 'locales\paris.jpg', 'resources\nested.jpg'
New-Item -ItemType Directory "$dir\My exports" | Out-Null
foreach ($f in $mine) { Set-Content "$dir\$f" 'output' }
function Test-Mine { @($mine | Where-Object { -not (Test-Path "$dir\$_") }).Count -eq 0 }
$code = Install-Silent $Installer
Check 'upgrade succeeds' ($code -eq 0) "exit $code"
Check 'stays in the same folder' ((Get-InstallDir) -eq $dir) (Get-InstallDir)
Check 'app still installed' (Test-Installed $dir)
Check 'files in the app folder kept' (Test-Mine)

Write-Host "`n== A folder that can't be written to"
$locked = "$root\locked"
New-Item -ItemType Directory $locked | Out-Null
icacls $locked /deny "$($env:USERNAME):(OI)(CI)(W)" | Out-Null
$code = Install-Silent $Installer $locked
Check 'installer refuses' ($code -ne 0) "exit $code"
Check 'existing install untouched' ((Test-Installed $dir) -and ((Get-InstallDir) -eq $dir))
icacls $locked /remove:d $env:USERNAME | Out-Null

Write-Host "`n== Uninstall"
Uninstall $dir
Check 'app removed' (-not (Test-Path "$dir\LocalPix.exe"))
Check 'photos kept' ((Test-Path "$photos\holiday.jpg") -and (Test-Path "$photos\resources\nested.jpg"))
Check 'files in the app folder kept' (Test-Mine)
$extra = @(Get-ChildItem $dir -Recurse -File -Force -ErrorAction SilentlyContinue |
  ForEach-Object { $_.FullName.Substring($dir.Length + 1) } | Where-Object { $_ -notin $mine })
Check 'nothing of the app left behind' ($extra.Count -eq 0) ($extra -join ', ')

Write-Host "`n== Silent install into a used folder, then a clean uninstall"
$used = "$root\LocalPix"
New-Item -ItemType Directory $used | Out-Null
Set-Content "$used\photo.png" 'photo'
$code = Install-Silent $Installer $used
Check 'app gets its own subfolder' (($code -eq 0) -and (Test-Installed "$used\LocalPix")) (Get-InstallDir)
Uninstall "$used\LocalPix"
Check 'app folder gone' (-not (Test-Path "$used\LocalPix"))
Check 'photo kept' (Test-Path "$used\photo.png")

Write-Host "`n== Silent all-users install into a folder that already holds photos"
$shared = "$root\Shared Photos"
New-Item -ItemType Directory "$shared\resources", "$shared\locales" | Out-Null
Set-Content "$shared\resources\nested.jpg" 'photo'
Set-Content "$shared\locales\paris.jpg" 'photo'
$code = Install-Silent $Installer $shared '/allusers'
Check 'app gets its own subfolder' (($code -eq 0) -and (Test-Installed "$shared\LocalPix")) "exit $code"
$code = Install-Silent $Installer '' '/allusers'
Check 'upgrade stays in the same folder' (($code -eq 0) -and (Test-Installed "$shared\LocalPix")) "exit $code"
Uninstall "$shared\LocalPix" '/allusers'
Check 'app folder gone' (-not (Test-Path "$shared\LocalPix"))
Check 'photos kept' ((Test-Path "$shared\resources\nested.jpg") -and (Test-Path "$shared\locales\paris.jpg"))

Remove-Item -Recurse -Force $root
Write-Host "`n$(if ($script:failed) { "$($script:failed) check(s) failed" } else { 'All checks passed' })"
exit [int]($script:failed -gt 0)
