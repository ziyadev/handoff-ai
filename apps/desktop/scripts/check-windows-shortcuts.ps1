# Installs the released Handoff, then the new installer over it, and checks
# that every shortcut a person clicks has the current logo.
#   check-windows-shortcuts.ps1 -Installer <new setup.exe> -Old <released setup.exe> -Out <folder>
param(
  [Parameter(Mandatory)][string]$Installer,
  [Parameter(Mandatory)][string]$Old,
  [Parameter(Mandatory)][string]$Out
)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -AssemblyName System.Drawing
Add-Type -Namespace Win -Name Shell -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct SHFILEINFO {
  public IntPtr hIcon; public int iIcon; public uint dwAttributes;
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szDisplayName;
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 80)] public string szTypeName;
}
[DllImport("shell32.dll", CharSet = CharSet.Unicode)]
public static extern IntPtr SHGetFileInfo(string path, uint attributes, ref SHFILEINFO info, uint size, uint flags);
'@

$desktop = Join-Path ([Environment]::GetFolderPath("Desktop")) "Handoff.lnk"
$start = Join-Path ([Environment]::GetFolderPath("Programs")) "Handoff.lnk"
$taskbar = Join-Path $env:APPDATA "Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\Handoff.lnk"
$shell = New-Object -ComObject WScript.Shell

function Install([string]$Path) {
  $process = Start-Process $Path -ArgumentList "/S" -Wait -PassThru
  if ($process.ExitCode -ne 0) { throw "$Path failed with exit code $($process.ExitCode)" }
}

# What Explorer itself draws for a file, saved as a picture.
function Save-Icon([string]$Path, [string]$Name) {
  $info = New-Object Win.Shell+SHFILEINFO
  $size = [Runtime.InteropServices.Marshal]::SizeOf($info)
  [void][Win.Shell]::SHGetFileInfo($Path, 0, [ref]$info, $size, 0x100)
  if ($info.hIcon -eq [IntPtr]::Zero) { throw "Windows draws no icon for $Path" }
  $bitmap = [Drawing.Icon]::FromHandle($info.hIcon).ToBitmap()
  $bitmap.Save((Join-Path $Out "$Name.png"))
}

Install $Old
New-Item -ItemType Directory -Force (Split-Path $taskbar) | Out-Null
Copy-Item $start $taskbar -Force
$target = $shell.CreateShortcut($desktop).TargetPath
Save-Icon $desktop "before-desktop"

Install $Installer
$links = [ordered]@{ desktop = $desktop; start = $start; taskbar = $taskbar }
foreach ($name in $links.Keys) {
  $link = $shell.CreateShortcut($links[$name])
  Write-Host "$name -> $($link.TargetPath) | icon $($link.IconLocation)"
  $icon = $link.IconLocation -replace ",\d+$", ""
  if ($icon -notmatch "\\handoff-\d+\.ico$") { throw "The $name shortcut has the wrong icon: $icon" }
  if (-not (Test-Path $icon)) { throw "The $name icon file is missing: $icon" }
  if ($link.TargetPath -ne $target) { throw "The $name shortcut lost its target." }
  $expected = Join-Path $PSScriptRoot "..\src-tauri\icons\handoff.ico"
  if ((Get-FileHash $icon).Hash -ne (Get-FileHash $expected).Hash) { throw "$icon is not the current logo." }
  Save-Icon $links[$name] "after-$name"
}
Save-Icon $Installer "installer"
Write-Host "Every shortcut has the current logo."
