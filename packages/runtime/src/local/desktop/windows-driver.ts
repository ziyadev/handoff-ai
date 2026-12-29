/**
 * The Windows helper (docs/desktop.md): one Windows PowerShell run per
 * command, through UI Automation (`System.Windows.Automation`, what
 * Narrator uses; part of every Windows), with SendKeys and a real click
 * when an element has no pattern for it. Reads one JSON command from stdin
 * and prints one JSON answer. local/desktop.ts writes it to
 * `<dataDir>/desktop/windows-driver.ps1`.
 */
export const WINDOWS_DRIVER = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing

$MaxNodes = 700
$MaxText = 4000
$script:Native = $false

function Send-Answer($value) {
  [Console]::Out.Write((ConvertTo-Json -InputObject $value -Depth 8 -Compress))
  exit 0
}

function Fail($message) { Send-Answer @{ ok = $false; error = $message } }

function Use-Native {
  if ($script:Native) { return }
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class HandoffInput {
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
  public static long IdleMs() {
    LASTINPUTINFO info = new LASTINPUTINFO();
    info.cbSize = (uint)Marshal.SizeOf(info);
    if (!GetLastInputInfo(ref info)) { return -1; }
    return (long)(uint)((uint)Environment.TickCount - info.dwTime);
  }
  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }
  public static void Front(IntPtr hWnd) {
    if (IsIconic(hWnd)) { ShowWindow(hWnd, 9); }
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(hWnd);
  }
}
"@
  $script:Native = $true
}

# Top-level windows on this desktop, from UI Automation: Process.MainWindowHandle
# only knows one window per process and misses packaged apps (the Windows 11
# Notepad, Calculator, Settings), whose frame belongs to ApplicationFrameHost.
$SkipClasses = @('Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Progman', 'WorkerW', 'NotifyIconOverflowWindow')

function Get-Windows {
  $found = New-Object System.Collections.ArrayList
  $names = @{}
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($window in $all) {
    try {
      $current = $window.Current
      $title = ("" + $current.Name).Trim()
      if (-not $title -or $SkipClasses -contains $current.ClassName -or $current.NativeWindowHandle -eq 0) { continue }
      $box = $current.BoundingRectangle
      if (-not $box.IsEmpty -and $box.Width -le 1 -and $box.Height -le 1) { continue }
      $id = $current.ProcessId
      if (-not $names.ContainsKey($id)) { $names[$id] = (Get-Process -Id $id -ErrorAction SilentlyContinue).ProcessName }
      if ($names[$id] -eq 'ApplicationFrameHost') {
        # A packaged app's frame: the app itself is the child from another process.
        $child = [System.Windows.Automation.TreeWalker]::RawViewWalker.GetFirstChild($window)
        while ($null -ne $child) {
          if ($child.Current.ProcessId -ne $current.ProcessId) { $id = $child.Current.ProcessId; break }
          $child = [System.Windows.Automation.TreeWalker]::RawViewWalker.GetNextSibling($child)
        }
        if (-not $names.ContainsKey($id)) { $names[$id] = (Get-Process -Id $id -ErrorAction SilentlyContinue).ProcessName }
      }
      if (-not $names[$id]) { continue }
      [void]$found.Add(@{ name = $names[$id]; pid = $id; title = $title; element = $window; hwnd = [IntPtr]$current.NativeWindowHandle })
    } catch { }
  }
  return ,$found
}

function Get-Apps {
  $apps = [ordered]@{}
  foreach ($window in (Get-Windows)) {
    $key = $window.name.ToLowerInvariant()
    if (-not $apps.Contains($key)) { $apps[$key] = @{ name = $window.name; pid = $window.pid; windows = @() } }
    $apps[$key].windows += $window.title
  }
  return ,@($apps.Values)
}

function Find-App($wanted) {
  $wanted = ("" + $wanted).Trim().ToLowerInvariant()
  if (-not $wanted) { Fail 'Say which app (its name from desktop_apps).' }
  $windows = Get-Windows
  foreach ($w in $windows) { if ($w.name.ToLowerInvariant() -eq $wanted) { return $w } }
  foreach ($w in $windows) {
    if ($w.name.ToLowerInvariant().Contains($wanted) -or $w.title.ToLowerInvariant().Contains($wanted)) { return $w }
  }
  Fail ('No app called "' + $wanted + '" is open. desktop_apps lists the open ones; desktop_open_app opens one.')
}

function Get-Root($window) {
  return $window.element
}

function Get-Role($element) {
  $type = $element.Current.ControlType.ProgrammaticName -replace '^ControlType\.', ''
  return (($type -creplace '([a-z])([A-Z])', '$1 $2').ToLowerInvariant())
}

function Get-Pattern($element, $pattern) {
  $found = $null
  if ($element.TryGetCurrentPattern($pattern, [ref]$found)) { return $found }
  return $null
}

function Get-Value($element) {
  $value = Get-Pattern $element ([System.Windows.Automation.ValuePattern]::Pattern)
  if ($value) {
    $text = "" + $value.Current.Value
    if ($text.Length -gt $MaxText) { $text = $text.Substring(0, $MaxText) }
    return $text
  }
  $range = Get-Pattern $element ([System.Windows.Automation.RangeValuePattern]::Pattern)
  if ($range) { return "" + $range.Current.Value }
  # Rich text areas (Notepad, WordPad, Word) have no value, only text.
  $type = $element.Current.ControlType
  if ($type -eq [System.Windows.Automation.ControlType]::Document -or $type -eq [System.Windows.Automation.ControlType]::Edit) {
    $text = Get-Pattern $element ([System.Windows.Automation.TextPattern]::Pattern)
    if ($text) { return "" + $text.DocumentRange.GetText($MaxText) }
  }
  return $null
}

function Get-States($element) {
  $states = @()
  if ($element.Current.HasKeyboardFocus) { $states += 'focused' }
  if (-not $element.Current.IsEnabled) { $states += 'disabled' }
  $toggle = Get-Pattern $element ([System.Windows.Automation.TogglePattern]::Pattern)
  if ($toggle -and $toggle.Current.ToggleState -eq 'On') { $states += 'checked' }
  $selection = Get-Pattern $element ([System.Windows.Automation.SelectionItemPattern]::Pattern)
  if ($selection -and $selection.Current.IsSelected) { $states += 'selected' }
  return ,$states
}

function Get-Tree($root) {
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $nodes = New-Object System.Collections.ArrayList
  $stack = New-Object System.Collections.Stack
  $stack.Push(@($root, @(), 0))
  while ($stack.Count -gt 0 -and $nodes.Count -lt $MaxNodes) {
    $entry = $stack.Pop()
    $element = $entry[0]; $path = $entry[1]; $depth = $entry[2]
    try {
      $node = @{ path = $path; depth = $depth; role = (Get-Role $element); name = ("" + $element.Current.Name).Trim(); states = (Get-States $element) }
      $value = Get-Value $element
      if ($null -ne $value -and $value -ne '') { $node.value = $value }
      [void]$nodes.Add($node)
      $children = @()
      $child = $walker.GetFirstChild($element)
      $index = 0
      while ($null -ne $child) {
        if (-not $child.Current.IsOffscreen) { $children += ,@($child, ($path + $index), ($depth + 1)) }
        $index += 1
        $child = $walker.GetNextSibling($child)
      }
      for ($i = $children.Count - 1; $i -ge 0; $i--) { $stack.Push($children[$i]) }
    } catch { }
  }
  return ,$nodes
}

function Get-Node($root, $target) {
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $element = $root
  foreach ($index in $target.path) {
    $child = $walker.GetFirstChild($element)
    for ($i = 0; $i -lt $index -and $null -ne $child; $i++) { $child = $walker.GetNextSibling($child) }
    $element = $child
    if ($null -eq $element) { break }
  }
  if ($null -eq $element -or (Get-Role $element) -ne $target.role -or ("" + $element.Current.Name).Trim() -ne $target.name) {
    Fail 'The app changed since your last look: take a new desktop_snapshot and use its refs.'
  }
  return $element
}

function Set-Front($process) {
  Use-Native
  [HandoffInput]::Front($process.hwnd)
  Start-Sleep -Milliseconds 150
}

function Invoke-Click($process, $element) {
  $invoke = Get-Pattern $element ([System.Windows.Automation.InvokePattern]::Pattern)
  if ($invoke) { $invoke.Invoke(); return @{ ok = $true; how = 'invoke'; input = $false } }
  $toggle = Get-Pattern $element ([System.Windows.Automation.TogglePattern]::Pattern)
  if ($toggle) { $toggle.Toggle(); return @{ ok = $true; how = 'toggle'; input = $false } }
  $select = Get-Pattern $element ([System.Windows.Automation.SelectionItemPattern]::Pattern)
  if ($select) { $select.Select(); return @{ ok = $true; how = 'select'; input = $false } }
  $expand = Get-Pattern $element ([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
  if ($expand) { $expand.Expand(); return @{ ok = $true; how = 'expand'; input = $false } }
  $box = $element.Current.BoundingRectangle
  if ($box.IsEmpty -or $box.Width -le 0) { Fail "That element can't be clicked (no pattern and no place on screen)." }
  Set-Front $process
  [HandoffInput]::Click([int]($box.X + $box.Width / 2), [int]($box.Y + $box.Height / 2))
  return @{ ok = $true; how = 'mouse'; input = $true }
}

function ConvertTo-SendKeys($text) {
  $out = New-Object System.Text.StringBuilder
  foreach ($c in $text.ToCharArray()) {
    if ('+^%~(){}[]'.Contains([string]$c)) { [void]$out.Append('{' + $c + '}') }
    elseif ($c -eq [char]10) { [void]$out.Append('{ENTER}') }
    elseif ($c -ne [char]13) { [void]$out.Append($c) }
  }
  return $out.ToString()
}

function Send-Text($process, $element, $text, $submit) {
  if ($element) {
    $value = Get-Pattern $element ([System.Windows.Automation.ValuePattern]::Pattern)
    if ($value -and -not $value.Current.IsReadOnly) {
      try {
        $value.SetValue($text)
        if (-not $submit) { return @{ ok = $true; how = 'value'; input = $false } }
        $element.SetFocus()
        Set-Front $process
        [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
        return @{ ok = $true; how = 'value'; input = $true }
      } catch { }
    }
    try { $element.SetFocus() } catch { }
    Set-Front $process
    [System.Windows.Forms.SendKeys]::SendWait('^a')
  } else {
    Set-Front $process
  }
  [System.Windows.Forms.SendKeys]::SendWait((ConvertTo-SendKeys $text))
  if ($submit) { [System.Windows.Forms.SendKeys]::SendWait('{ENTER}') }
  return @{ ok = $true; how = 'keyboard'; input = $true }
}

$KeyNames = @{
  enter = '{ENTER}'; return = '{ENTER}'; escape = '{ESC}'; esc = '{ESC}'; tab = '{TAB}'
  backspace = '{BACKSPACE}'; delete = '{DELETE}'; space = ' '; up = '{UP}'; down = '{DOWN}'
  left = '{LEFT}'; right = '{RIGHT}'; home = '{HOME}'; end = '{END}'; pageup = '{PGUP}'; pagedown = '{PGDN}'
  f1 = '{F1}'; f2 = '{F2}'; f3 = '{F3}'; f4 = '{F4}'; f5 = '{F5}'; f6 = '{F6}'; f7 = '{F7}'; f8 = '{F8}'
  f9 = '{F9}'; f10 = '{F10}'; f11 = '{F11}'; f12 = '{F12}'
}

function Send-Keys($process, $keys) {
  $modifiers = ''
  $key = ''
  foreach ($part in ($keys -split '\+')) {
    $word = $part.Trim().ToLowerInvariant()
    if (-not $word) { continue }
    if ($word -in @('ctrl', 'control', 'cmd', 'command')) { $modifiers += '^' }
    elseif ($word -eq 'shift') { $modifiers += '+' }
    elseif ($word -in @('alt', 'option')) { $modifiers += '%' }
    elseif ($word -in @('win', 'meta', 'super')) { Fail 'The Windows key is not available to agents.' }
    elseif ($KeyNames.ContainsKey($word)) { $key = $KeyNames[$word] }
    elseif ($word.Length -eq 1) { $key = ConvertTo-SendKeys $word }
    else { Fail ('Unknown key "' + $word + '".') }
  }
  if (-not $key) { Fail 'Say which key (enter, tab, ctrl+s...).' }
  Set-Front $process
  [System.Windows.Forms.SendKeys]::SendWait($modifiers + $key)
  return @{ ok = $true; input = $true }
}

# Opens an app by name. Only a real program on PATH (an extension in PATHEXT)
# counts: a PATH can hold same-named scripts Windows can't run (Git's
# usr\bin\notepad, a shell script), which Start-Process would hand to
# "Open with". Else Windows resolves the name itself (App Paths: chrome,
# winword...). Shown normally even though this helper runs hidden.
function Open-App($name) {
  $name = ("" + $name).Trim()
  if (-not $name) { Fail 'Say which app to open.' }
  $runnable = @(("" + $env:PATHEXT).ToLowerInvariant() -split ';' | Where-Object { $_ })
  if ($runnable.Count -eq 0) { $runnable = @('.exe', '.com', '.bat', '.cmd') }
  $program = Get-Command -Name $name -CommandType Application -All -ErrorAction SilentlyContinue |
    Where-Object { $runnable -contains ([System.IO.Path]::GetExtension($_.Source)).ToLowerInvariant() } |
    Select-Object -First 1
  $file = if ($program) { $program.Source } else { $name }
  Start-Process -FilePath $file -WindowStyle Normal
  return @{ ok = $true; path = $file }
}

function Save-Screenshot($process, $path) {
  if ($process) {
    $box = (Get-Root $process).Current.BoundingRectangle
    $x = [int]$box.X; $y = [int]$box.Y; $width = [int]$box.Width; $height = [int]$box.Height
  } else {
    $screen = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $x = $screen.X; $y = $screen.Y; $width = $screen.Width; $height = $screen.Height
  }
  if ($width -le 0 -or $height -le 0) { Fail "That window isn't on screen." }
  $bitmap = New-Object System.Drawing.Bitmap $width, $height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.CopyFromScreen($x, $y, 0, 0, $bitmap.Size)
  $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $graphics.Dispose(); $bitmap.Dispose()
  return @{ ok = $true; path = $path }
}

try {
  $command = [Console]::In.ReadToEnd() | ConvertFrom-Json
  switch ($command.cmd) {
    'probe' { Send-Answer @{ ok = $true } }
    'idle' {
      Use-Native
      $idle = [HandoffInput]::IdleMs()
      if ($idle -lt 0) { Send-Answer @{ ok = $true; idleMs = $null } }
      Send-Answer @{ ok = $true; idleMs = $idle }
    }
    'apps' { Send-Answer @{ ok = $true; apps = (Get-Apps) } }
    'settings' { Send-Answer @{ ok = $true } }
    'open' { Send-Answer (Open-App $command.name) }
    'screenshot' {
      $process = $null
      if ($command.app) { $process = Find-App $command.app }
      Send-Answer (Save-Screenshot $process $command.path)
    }
  }
  $process = Find-App $command.app
  $root = Get-Root $process
  switch ($command.cmd) {
    'tree' { Send-Answer @{ ok = $true; app = $process.name; nodes = (Get-Tree $root) } }
    'click' { Send-Answer (Invoke-Click $process (Get-Node $root $command.target)) }
    'type' {
      $element = $null
      if ($command.target) { $element = Get-Node $root $command.target }
      Send-Answer (Send-Text $process $element ("" + $command.text) ([bool]$command.submit))
    }
    'key' { Send-Answer (Send-Keys $process ("" + $command.keys)) }
  }
  Fail 'Unknown command.'
} catch {
  Fail ("" + $_.Exception.Message)
}
`;
