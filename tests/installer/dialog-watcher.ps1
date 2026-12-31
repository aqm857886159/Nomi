# 安装器场景用的对话框记录器（只在 Windows 安装作业里跑，由 tests/installer/windows-installer-scenarios.mjs 启动）。
#
# 为什么要它：静默安装（/S）下，build/installer.nsh 的中止框故意不带 /SD，用户也看得见原因；
# 测试要证明「框真的弹了、写的是哪个条目」，同时不能让它挂住安装程序。
# 做法：每 200ms 枚举一次顶层窗口，类名 #32770（标准对话框 / MessageBox）的记下标题、正文、所属进程，然后发 WM_CLOSE。
# 软件里点「重启以更新」起的安装程序不是静默的，会开出真的安装向导：带 -PressThrough 时，向导窗口不关，
# 主按钮（下一步 / 完成）一亮就按，像用户那样一路点过去，每按一下也记一行（pressed = 按钮上的字）。
# 一行一个 JSON 追加到 -OutFile；-StopFile 出现就退出。读别的进程的控件文字要发 WM_GETTEXT（GetWindowText 跨进程读不到控件）。
param(
  [Parameter(Mandatory = $true)][string]$OutFile,
  [Parameter(Mandatory = $true)][string]$ReadyFile,
  [Parameter(Mandatory = $true)][string]$StopFile,
  [switch]$PressThrough
)
. (Join-Path $PSScriptRoot 'powershell-boundary.ps1')
Invoke-NomiHarnessScript {

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class NomiDialogs {
  public delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc callback, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr hwnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd, StringBuilder name, int size);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr hwnd, int id);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr wParam, StringBuilder lParam, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);

  public static List<IntPtr> Dialogs() {
    var found = new List<IntPtr>();
    EnumWindows((hwnd, lParam) => {
      if (IsWindowVisible(hwnd)) {
        var name = new StringBuilder(64);
        GetClassName(hwnd, name, name.Capacity);
        if (name.ToString() == "#32770") found.Add(hwnd);
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static string Text(IntPtr hwnd) {
    if (hwnd == IntPtr.Zero) return "";
    IntPtr length;
    SendMessageTimeout(hwnd, 0x000E, IntPtr.Zero, IntPtr.Zero, 0x0002, 1000, out length);
    var text = new StringBuilder(length.ToInt32() + 2);
    IntPtr copied;
    SendMessageTimeout(hwnd, 0x000D, (IntPtr)text.Capacity, text, 0x0002, 1000, out copied);
    return text.ToString();
  }

  public static uint ProcessOf(IntPtr hwnd) {
    uint processId;
    GetWindowThreadProcessId(hwnd, out processId);
    return processId;
  }

  public static void Close(IntPtr hwnd) {
    PostMessage(hwnd, 0x0010, IntPtr.Zero, IntPtr.Zero);
  }

  public static void Press(IntPtr hwnd, IntPtr button) {
    PostMessage(hwnd, 0x0111, (IntPtr)1, button);
  }
}
'@

$utf8 = New-Object System.Text.UTF8Encoding($false)
$handled = @{}
$lastPress = @{}
function Write-DialogRecord([IntPtr]$Hwnd, [string]$Title, [string]$Text, [string]$Pressed) {
  $processId = [NomiDialogs]::ProcessOf($Hwnd)
  $processName = ''
  try { $processName = (Get-Process -Id $processId -ErrorAction Stop).ProcessName } catch { $processName = '' }
  $record = [ordered]@{ processId = $processId; process = $processName; title = $Title; text = $Text; at = (Get-Date).ToString('o') }
  if ($Pressed) { $record.pressed = $Pressed }
  [System.IO.File]::AppendAllText($OutFile, (([pscustomobject]$record | ConvertTo-Json -Compress) + "`n"), $utf8)
}
[System.IO.File]::WriteAllText($ReadyFile, 'ready', $utf8)
while (-not (Test-Path -LiteralPath $StopFile)) {
  foreach ($hwnd in [NomiDialogs]::Dialogs()) {
    $key = $hwnd.ToInt64()
    if ($handled.ContainsKey($key)) { continue }
    # 1018 是 NSIS 向导放每一页内容的那个框，提示框里没有；1 是主按钮，1037 是页标题。
    if ($PressThrough -and [NomiDialogs]::GetDlgItem($hwnd, 1018) -ne [IntPtr]::Zero) {
      $button = [NomiDialogs]::GetDlgItem($hwnd, 1)
      if (-not ([NomiDialogs]::IsWindowVisible($button) -and [NomiDialogs]::IsWindowEnabled($button))) { continue }
      $page = [NomiDialogs]::Text([NomiDialogs]::GetDlgItem($hwnd, 1037))
      $label = [NomiDialogs]::Text($button)
      # 同一页按一下就等它翻页；三秒还在原地才再按，不然会把下一页的按钮也一起按了。
      if ($lastPress[$key] -and $lastPress[$key].page -eq "$page|$label" -and ((Get-Date) - $lastPress[$key].at).TotalSeconds -lt 3) { continue }
      $lastPress[$key] = @{ page = "$page|$label"; at = (Get-Date) }
      Write-DialogRecord $hwnd ([NomiDialogs]::Text($hwnd)) $page $label
      [NomiDialogs]::Press($hwnd, $button)
      continue
    }
    $title = [NomiDialogs]::Text($hwnd)
    $text = [NomiDialogs]::Text([NomiDialogs]::GetDlgItem($hwnd, 0xFFFF))
    # NSIS CRC verification progress window uses class #32770 even under /S on slower runners
    # (e.g. "verifying installer: 92%" with empty MessageBox text control 0xFFFF); do not log or close it.
    # "unpacking data: 40%" is the same window one step later.
    if ($text -eq '' -and $title -match '^(?:verifying installer|unpacking data):\s*\d+%$') { continue }
    $handled[$key] = $true
    Write-DialogRecord $hwnd $title $text ''
    [NomiDialogs]::Close($hwnd)
  }
  Start-Sleep -Milliseconds 200
}

}
