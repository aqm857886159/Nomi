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
function Get-UpgradeReceipt([object[]]$Rows) {
    $actions = @($Rows | Where-Object { $_.stage -ceq 'restart-intent' })
    if (!$actions.Count) {
        if ($Rows | Where-Object { $_.stage -ceq 'stop' }) { throw 'Stopped before restart.' }
        return
    }
    $payload = @($Rows | Where-Object { $_.stage -ceq 'payload-verified' })
    $prior = @($Rows | Where-Object { $_.stage -ceq 'old-process' })
    $names = [string[]]@($Rows | ForEach-Object { $_.stage })
    if ($actions.Count -ne 1 -or $payload.Count -ne 1 -or $prior.Count -ne 1 -or
        $prior[0].version -cne '0.25.1' -or [int]$prior[0].pid -le 0 -or
        $payload[0].version -cne '0.25.2' -or $payload[0].sha256 -cne $expected -or
        [array]::IndexOf($names,'old-process') -ge [array]::IndexOf($names,'payload-verified') -or
        [array]::IndexOf($names,'payload-verified') -ge [array]::IndexOf($names,'restart-intent')) { throw 'Unexpected update receipt.' }
    $utc = [DateTimeOffset]::Parse($actions[0].time, [Globalization.CultureInfo]::InvariantCulture).UtcDateTime
    return [PSCustomObject]@{ OldProcess = [int]$prior[0].pid; RequestedUtc = $utc }
}
function Get-NomiProcess([string]$ProcessName,[string]$ExpectedPath,[datetime]$MinTime,[switch]$Window) {
    foreach ($item in [Diagnostics.Process]::GetProcessesByName($ProcessName)) {
        try {
            $item.Refresh()
            if ($item.HasExited -or $item.SessionId -ne $sessionId) { continue }
            if ($Window -and $item.MainWindowHandle -eq [IntPtr]::Zero) { continue }
            if ($item.StartTime.ToUniversalTime() -lt $MinTime -or $item.MainModule.FileName -ine $ExpectedPath) { continue }
            $item
        } catch {
            # A process can exit between enumeration and reading its module. Never act on that object.
            if (!$item.HasExited) { throw }
        }
    }
}
if ((Test-Path -LiteralPath $journal) -or (Test-Path -LiteralPath $doneFile)) { throw 'Reused attempt.' }
$phase = 'receipt-parser'
try {
    # Verify the PS 5.1 conversion and selection before the UI driver can click anything.
    $probe = @(
        '{"time":"2026-12-29T15:37:03.327Z","stage":"old-process","pid":17,"version":"0.25.1"}' | ConvertFrom-Json
        ('{"time":"2026-12-29T15:37:11.370Z","stage":"payload-verified","version":"0.25.2","sha256":"' + $expected + '"}') | ConvertFrom-Json
        '{"time":"2026-12-29T15:37:11.386Z","stage":"restart-intent"}' | ConvertFrom-Json
    )
    $parsed = Get-UpgradeReceipt $probe
    if ($parsed.OldProcess -ne 17 -or $parsed.RequestedUtc.ToString('o') -cne '2026-12-29T15:37:11.3860000Z') {
        throw 'Receipt parser preflight failed.'
    }
    Write-UpgradeStep 'watching'
    $phase = 'read-receipt'
    $deadline = [DateTime]::UtcNow.AddMinutes(20)
    $receipt = $null
    while ([DateTime]::UtcNow -lt $deadline) {
        Start-Sleep -Milliseconds 500
        if (!(Test-Path -LiteralPath $uiEvents)) { continue }
        $raw = Get-Content -Raw -LiteralPath $uiEvents -Encoding UTF8
        if (!$raw -or !$raw.EndsWith([string][char]10)) { continue }
        $rows = @($raw -split '\r?\n' | Where-Object { $_ } | ForEach-Object { $_ | ConvertFrom-Json })
        $receipt = Get-UpgradeReceipt $rows
        if ($receipt) { break }
    }
    if (!$receipt) { throw 'No user-initiated restart.' }
    Write-UpgradeStep 'receipt-verified'
    $oldPid = $receipt.OldProcess
    $start = $receipt.RequestedUtc
    $deadline = $start.AddMinutes(6)
    $installerId = 0
    $installerStarted = $null
    $newWindow = $null
    $phase = 'installer-scan'
    while ([DateTime]::UtcNow -lt $deadline) {
        Start-Sleep -Milliseconds 350
        $wizard = @(Get-NomiProcess 'Nomi-win-x64' $old.pendingExe $start)
        if ($wizard.Count -gt 1) { throw 'Ambiguous installer.' }
        if ($wizard.Count -eq 1) {
            $setup = $wizard[0]
            if (!$installerId) {
                $phase = 'installer-hash'
                Write-UpgradeStep 'installer-found'
                $installerStarted = $setup.StartTime.ToUniversalTime()
                if ((Get-FileHash -LiteralPath $old.pendingExe -Algorithm SHA256).Hash -ine $expected) { throw 'Unexpected installer.' }
                $installerId = $setup.Id
                Write-UpgradeStep 'installer-identified'
            }
            $phase = 'installer-window'
            $setup.Refresh()
            if ($setup.HasExited) { continue }
            if ($setup.Id -ne $installerId -or $setup.StartTime.ToUniversalTime() -ne $installerStarted -or
                $setup.MainModule.FileName -ine $old.pendingExe) { throw 'Installer identity changed.' }
            if ($setup.MainWindowHandle -eq [IntPtr]::Zero) { continue }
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
        $phase = 'relaunch-scan'
        $apps = @(Get-NomiProcess 'Nomi' $old.installedExe $start -Window)
        if ($apps.Count -gt 1) { throw 'Ambiguous app window.' }
        if ($apps.Count -eq 1 -and $apps[0].Id -ne $oldPid) {
            $newWindow = $apps[0]
            break
        }
    }
    if (!$newWindow) { throw 'No observed native update and restart.' }
    $phase = 'relaunch-hash'
    if ((Get-FileHash -LiteralPath $old.installedExe -Algorithm SHA256).Hash -ine 'a4bb602e258af4cde0ac662923d31f4e3b4ee2f8c9877014d8e88c384cf3f39f') { throw 'New process is not the approved application.' }
    Write-UpgradeStep 'verified-relaunched-process'
    $deadline = [DateTime]::UtcNow.AddSeconds(95)
    $phase = 'relaunch-settings'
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
} catch {
    # Keep the exception location, never the raw message, path, account, UI tree or command line.
    $failure = [ordered]@{
        stage='observer-failed'; time=[DateTime]::UtcNow.ToString('o'); phase=$phase
        line=[int]$_.InvocationInfo.ScriptLineNumber; exception=$_.Exception.GetType().Name; hresult=$_.Exception.HResult
    } | ConvertTo-Json -Compress
    [IO.File]::AppendAllText($journal, ($failure + [Environment]::NewLine), $logEncoding)
    exit 1
}
