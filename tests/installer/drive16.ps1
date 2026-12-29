#Requires -Version 7.2
# Only used by the single, manual stable-update-proof job on a fresh Microsoft-hosted VM.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_REF -cne 'refs/heads/test/windows-assistant-scenarios' -or
    $env:GITHUB_EVENT_NAME -ne 'workflow_dispatch' -or $env:GITHUB_REPOSITORY -ne 'aqm857886159/Nomi') { throw 'Only the approved test environment.' }
$live = Invoke-RestMethod -Uri 'https://api.github.com/repos/aqm857886159/Nomi/releases/latest'
$matching = @($live.assets | Where-Object { $_.name -cin 'Nomi-win-x64.exe','Nomi-windows-setup.exe' })
$signedOff = 'sha256:eb9b440df91b8c0ca96b6c923943c6a3f920aee545df4d67bc3ab263d005fbf4'
if ($live.tag_name -cne 'v0.25.2' -or $live.draft -or $live.prerelease -or !$live.published_at -or
    $matching.Count -ne 2 -or @($matching | Where-Object { $_.digest -cne $signedOff -or $_.size -ne 264561993 -or $_.state -ne 'uploaded' }).Count) {
    throw 'Required public installer is not live or its identity differs.'
}
$stage = Join-Path $env:RUNNER_TEMP 'stable-upgrade-0251'
& "$PSScriptRoot/stable16.ps1" -Phase pre -Stage $stage -PublishedSha256 ($matching[0].digest.Substring(7))
$native = Join-Path $PSScriptRoot 'native16.ps1'
$ps51 = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$observer = Start-Process -FilePath $ps51 -ArgumentList @('-NoProfile','-STA','-NonInteractive','-File',('"'+$native+'"'),'-Stage',('"'+$stage+'"')) -WindowStyle Hidden -PassThru -RedirectStandardError "$stage/native.err"
$journal = Join-Path $stage 'native.jsonl'
$end = [DateTime]::UtcNow.AddSeconds(40)
while (!(Test-Path -LiteralPath $journal) -or !(Get-Content -LiteralPath $journal -TotalCount 1)) {
    if ($observer.HasExited -or [DateTime]::UtcNow -gt $end) { throw 'No native observer.' }
    Start-Sleep -Milliseconds 200
}
$firstLine = Get-Content -LiteralPath $journal -Encoding UTF8 -TotalCount 1 | ConvertFrom-Json
if ($firstLine.stage -cne 'watching' -or $observer.HasExited) { throw 'Native observer did not pass preflight.' }
$driver = Join-Path $PSScriptRoot 'start16.mjs'
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$proc = Start-Process -FilePath $node -ArgumentList @(('"'+$driver+'"'),'--stage',('"'+$stage+'"')) -WorkingDirectory (Get-Location).Path -WindowStyle Hidden -PassThru -RedirectStandardOutput "$stage/app.out" -RedirectStandardError "$stage/app.err"
$end = [DateTime]::UtcNow.AddMinutes(28)
while (!$observer.HasExited -and [DateTime]::UtcNow -lt $end) {
    if ($proc.HasExited -and !(Test-Path -LiteralPath "$stage/ui/stages.jsonl")) { throw 'Old version did not open.' }
    if ($proc.HasExited -and !(Select-String -LiteralPath "$stage/ui/stages.jsonl" -SimpleMatch 'restart-intent' -Quiet)) { throw 'Stopped before restart.' }
    $result = Join-Path $stage 'driver\status.json'
    if ((Test-Path -LiteralPath $result) -and !(Test-Path -LiteralPath "$stage/ui/stages.jsonl")) { throw 'No settings UI.' }
    Start-Sleep -Seconds 1
}
if (!$observer.HasExited) { throw 'Native observer timed out.' }
if ($observer.ExitCode -ne 0) {
    $failure = [ordered]@{
        stage='observer-exit'; time=[DateTime]::UtcNow.ToString('o'); code=$observer.ExitCode
    } | ConvertTo-Json -Compress
    Add-Content -LiteralPath $journal -Value $failure -Encoding utf8
    throw 'Native confirmation not complete. See saved stages.'
}
$new = Get-Content -Raw -LiteralPath "$stage/window.json" | ConvertFrom-Json
if ($new.observedVersion -cne '0.25.2' -or !$new.installerIdentified -or !$new.versionReadFromSettings -or $new.runId -ne $env:GITHUB_RUN_ID) { throw 'No verified app window.' }
& "$PSScriptRoot/stable16.ps1" -Phase post -Stage $stage -NewPid $new.newPid
