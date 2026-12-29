# Windows PowerShell 5.1, STA. Only the selected hosted Windows job, never a user desktop.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Stage)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:GITHUB_REPOSITORY -cne 'aqm857886159/Nomi' -or $env:GITHUB_EVENT_NAME -cne 'workflow_dispatch' -or
    $env:GITHUB_RUN_ATTEMPT -cne '1' -or $env:ImageOS -notin @('win25','win25-vs2026') -or $env:RUNNER_ARCH -ne 'X64' -or
    $Stage -ne (Join-Path $env:RUNNER_TEMP 'stable-upgrade-0251') -or
    (Get-Item -LiteralPath $Stage).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Hosted runner required.' }
$old = Get-Content -Raw -LiteralPath (Join-Path $Stage 'old.json') -Encoding UTF8 | ConvertFrom-Json
$expected = 'eb9b440df91b8c0ca96b6c923943c6a3f920aee545df4d67bc3ab263d005fbf4'
if ($old.runId -ne $env:GITHUB_RUN_ID -or $old.publishedSha256 -cne $expected -or
    $old.pendingExe -ine (Join-Path $Stage 'local\nomi-updater\pending\Nomi-win-x64.exe') -or
    $old.installedExe -ine (Join-Path $Stage 'Nomi\Nomi.exe') -or $old.version -cne '0.25.1' -or
    $old.registryHive -cne 'HKCU' -or !$old.updateSourceVerified) { throw 'Old installation not identified.' }
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$journal = Join-Path $Stage 'native.jsonl'
$uiEvents = Join-Path $Stage 'ui\stages.jsonl'
$doneFile = Join-Path $Stage 'window.json'
$sessionId = [Diagnostics.Process]::GetCurrentProcess().SessionId
$seen = [Collections.Generic.HashSet[string]]::new()
$logEncoding = [Text.UTF8Encoding]::new($false)
function Write-UpgradeStep([string]$Name) {
    $line = [ordered]@{stage=$Name; time=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json -Compress
    [IO.File]::AppendAllText($journal, ($line + [Environment]::NewLine), $logEncoding)
}
function Get-VisibleElements($Root, $Kind) {
    $filter = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $Kind)
    foreach ($item in $Root.FindAll([Windows.Automation.TreeScope]::Descendants, $filter)) {
        if (!$item.Current.IsOffscreen -and $item.Current.IsEnabled) { $item }
    }
}
function Invoke-VisibleAction($Owner, $Button, [string]$Action) {
    $Owner.Refresh()
    if ($Owner.HasExited -or !$Owner.MainWindowHandle.ToInt64() -or $Owner.Id -ne $Button.Current.ProcessId -or
        !$Button.Current.IsEnabled -or $Button.Current.IsOffscreen) { throw 'Lost the intended control.' }
    $pattern = $Button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern)
    if (!$seen.Add($Action)) { throw 'Refusing repeated operation.' }
    Write-UpgradeStep $Action
    $pattern.Invoke()
}
function Get-WindowRoot($Owner) {
    $win = [Windows.Automation.AutomationElement]::FromHandle($Owner.MainWindowHandle)
    if ($win.Current.ProcessId -ne $Owner.Id -or $Owner.SessionId -ne $sessionId) { throw 'Different window owner.' }
    return $win
}
function Get-NomiWindow([string]$ProcessName,[string]$Path,[datetime]$MinTime) {
    Get-Process -Name $ProcessName -ErrorAction SilentlyContinue | Where-Object {
        $_.SessionId -eq $sessionId -and $_.Path -ieq $Path -and $_.MainWindowHandle -ne [IntPtr]::Zero -and
        $_.StartTime.ToUniversalTime() -ge $MinTime
    }
}
if ((Test-Path -LiteralPath $journal) -or (Test-Path -LiteralPath $doneFile)) { throw 'Reused attempt.' }
Write-UpgradeStep 'watching'
$deadline = [DateTime]::UtcNow.AddMinutes(20)
$event = $null
while ([DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 500
    if (!(Test-Path -LiteralPath $uiEvents)) { continue }
    try { $rows = @(Get-Content -LiteralPath $uiEvents -Encoding UTF8 | ForEach-Object { $_ | ConvertFrom-Json }) }
    catch { continue } # Last line may still be appending.
    $actions = @($rows | Where-Object stage -eq 'restart-intent')
    if (!$actions.Count) {
        if ($rows | Where-Object stage -eq 'stop') { throw 'Update stopped before restart.' }
        continue
    }
    $payload = @($rows | Where-Object stage -eq 'payload-verified')
    $prior = @($rows | Where-Object stage -eq 'old-process')
    if ($actions.Count -ne 1 -or $payload.Count -ne 1 -or $prior.Count -ne 1 -or
        $payload[0].sha256 -cne $expected -or $prior[0].version -cne '0.25.1') { throw 'Missing update receipt.' }
    $event = $actions[0]
    $oldPid = [int]$prior[0].pid
    break
}
if (!$event) { throw 'No user-initiated restart.' }
$start = ([DateTimeOffset]$event.time).UtcDateTime
$deadline = $start.AddMinutes(6)
$installerId = 0
$newWindow = $null
while ([DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 350
    $wizard = @(Get-NomiWindow 'Nomi-win-x64' $old.pendingExe $start)
    if ($wizard.Count -gt 1) { throw 'Ambiguous installer.' }
    if ($wizard.Count -eq 1) {
        $setup = $wizard[0]
        if (!$installerId) {
            if ((Get-FileHash -LiteralPath $setup.Path -Algorithm SHA256).Hash -ine $expected) { throw 'Unexpected installer.' }
            $installerId = $setup.Id
            Write-UpgradeStep 'installer-identified'
        }
        if ($setup.Id -ne $installerId) { throw 'Installer identity changed.' }
        $view = Get-WindowRoot $setup
        if ($view.Current.ClassName -ne '#32770' -or $view.Current.Name -notmatch '(?i)Nomi') { continue }
        $buttons = @(Get-VisibleElements $view ([Windows.Automation.ControlType]::Button))
        $proceed = @($buttons | Where-Object { $_.Current.Name -match '^&?(Install|Next)(\s*>+)?$' })
        if ($proceed.Count -eq 1 -and !$seen.Contains('per-user-install')) {
            $choices = @(Get-VisibleElements $view ([Windows.Automation.ControlType]::RadioButton))
            $me = @($choices | Where-Object { $_.Current.Name -match '^Only for &?me\b' })
            if ($me.Count -ne 1) { continue }
            $choice = $me[0].GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
            if (!$choice.Current.IsSelected) { throw 'Update must stay per-user.' }
            Invoke-VisibleAction $setup $proceed[0] 'per-user-install'
            continue
        }
        $finish = @($buttons | Where-Object { $_.Current.Name -match '^&?Finish$' })
        if ($finish.Count -eq 1 -and !$seen.Contains('finish-with-launch')) {
            $runs = @(Get-VisibleElements $view ([Windows.Automation.ControlType]::CheckBox) |
                Where-Object { $_.Current.Name -match '^&?(Run|Launch)\s+Nomi\b' })
            if ($runs.Count -ne 1) { continue }
            $toggle = $runs[0].GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern)
            if ($toggle.Current.ToggleState -ne [Windows.Automation.ToggleState]::On) { throw 'Relaunch not selected.' }
            Invoke-VisibleAction $setup $finish[0] 'finish-with-launch'
        }
        continue
    }
    if (!$installerId -or (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { continue }
    $apps = @(Get-NomiWindow 'Nomi' $old.installedExe $start)
    if ($apps.Count -gt 1) { throw 'Ambiguous app window.' }
    if ($apps.Count -eq 1 -and $apps[0].Id -ne $oldPid) {
        $newWindow = $apps[0]
        break
    }
}
if (!$newWindow) { throw 'No observed native update and restart.' }
if ((Get-FileHash -LiteralPath $newWindow.Path -Algorithm SHA256).Hash -ine 'a4bb602e258af4cde0ac662923d31f4e3b4ee2f8c9877014d8e88c384cf3f39f') { throw 'New process is not the approved application.' }
Write-UpgradeStep 'verified-relaunched-process'
$deadline = [DateTime]::UtcNow.AddSeconds(95)
$aboutRead = $false
while ([DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 700
    $newWindow.Refresh()
    if ($newWindow.HasExited -or $newWindow.Path -ine $old.installedExe) { throw 'Application process changed.' }
    $root = Get-WindowRoot $newWindow
    $buttons = @(Get-VisibleElements $root ([Windows.Automation.ControlType]::Button))
    $labels = @(Get-VisibleElements $root ([Windows.Automation.ControlType]::Text) | ForEach-Object { $_.Current.Name })
    if ($seen.Contains('open-settings') -and (($labels -join ' ') -match '(?:^|\s)(当前版本|Version)\s+0\.25\.2\s+·\s+Windows\s+·\s+x64(?=\s|$)')) {
        $aboutRead = $true
        break
    }
    $welcome = @($buttons | Where-Object { $_.Current.Name -match '^(开始创作|Start creating)$' })
    if (!$seen.Contains('dismiss-update-notes') -and $welcome.Count -eq 1 -and
        (($labels -join ' ') -match '(Updated (from 0\.25\.1 )?to|已更新到|从 0\.25\.1 更新到)\s+0\.25\.2\b')) {
        Invoke-VisibleAction $newWindow $welcome[0] 'dismiss-update-notes'
        continue
    }
    if (!$seen.Contains('open-settings')) {
        $settings = @($buttons | Where-Object { $_.Current.Name -match '^(Settings|设置)$' })
        if ($settings.Count -eq 1) { Invoke-VisibleAction $newWindow $settings[0] 'open-settings' }
        continue
    }
    $about = @($buttons | Where-Object { $_.Current.Name -match '^(About|关于)$' })
    if (!$seen.Contains('open-about') -and $about.Count -eq 1) { Invoke-VisibleAction $newWindow $about[0] 'open-about' }
}
if (!$aboutRead) { throw 'The installed application version was not observed on screen.' }
Write-UpgradeStep 'version-visible'
$summary = [ordered]@{
    installerIdentified=$true; setupPid=$installerId; oldPid=$oldPid; newPid=$newWindow.Id
    observedVersion='0.25.2'; runId=$env:GITHUB_RUN_ID; versionReadFromSettings=$true
}
[IO.File]::WriteAllText($doneFile, ($summary | ConvertTo-Json), $logEncoding)
