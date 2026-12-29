#Requires -Version 7.2
# Disposable GitHub-hosted Windows only. Derived from tests/installer/verify-rc-install.ps1.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('pre','post')][string]$Phase,
    [Parameter(Mandatory)][string]$Stage,
    [string]$PublishedSha256,
    [int]$NewPid
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if (!$IsWindows -or ![Environment]::Is64BitProcess -or $env:GITHUB_ACTIONS -cne 'true' -or
    $env:GITHUB_EVENT_NAME -cne 'workflow_dispatch' -or $env:RUNNER_OS -cne 'Windows' -or
    $env:RUNNER_ARCH -cne 'X64' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:GITHUB_RUN_ATTEMPT -cne '1' -or $env:GITHUB_RUN_ID -notmatch '^[1-9][0-9]+$' -or
    $env:GITHUB_REPOSITORY -cne 'aqm857886159/Nomi' -or $env:CI -cne 'true' -or
    $env:ImageOS -notin @('win25','win25-vs2026')) { throw 'Expected a fresh windows-2025 manual hosted job.' }
foreach ($key in 'GH_TOKEN','GITHUB_TOKEN','NODE_OPTIONS','NODE_PATH','ELECTRON_RUN_AS_NODE','ELECTRON_OVERRIDE_DIST_PATH','NOMI_SPEND_OK') {
    if ([Environment]::GetEnvironmentVariable($key)) { throw 'Refusing ambient credentials or launch overrides.' }
}
# RC reference only. The caller must first authenticate the PUBLIC, final v0.25.2 release asset.
$legacyHash = 'a0b517070cbcc684ea574aec674d41c2a85717fd8e7481574e67d1842c58a683'
$targetHash = 'eb9b440df91b8c0ca96b6c923943c6a3f920aee545df4d67bc3ab263d005fbf4'
$oldExe = '9a17d1097ea7e68e599341a0b2fbb66575d71ba9b64b8d42cb813098b4154404'
$oldAsar = '1ae5a3747cc48ae44188e9fff26a2c97e707ca2679b4b97bbc2d96631aa025ed'
$newExe = 'a4bb602e258af4cde0ac662923d31f4e3b4ee2f8c9877014d8e88c384cf3f39f'
$newAsar = 'aff659a821b0ec39782b96763c9feb8f8a022c127ed38d14cb7234409f2190dd'
function Resolve-LocalPath([string]$Path) {
    if ($Path -notmatch '^[a-z]:[\\/]' -or $Path.Substring(2) -match '[:*?"<>|\x00-\x1f]' -or
        $Path -match '(^|[\\/])\.{1,2}([\\/]|$)|[. ]([\\/]|$)') { throw 'Expected an absolute local path.' }
    return [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetFullPath($Path))
}

function Assert-LocalItem([string]$Path, [switch]$Directory) {
    $item = Get-Item -LiteralPath $Path -Force
    if (($item -is [IO.DirectoryInfo]) -ne $Directory.IsPresent) { throw 'Unexpected item type.' }
    while ($null -ne $item) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing a redirected path.' }
        if ($item -is [IO.DirectoryInfo]) { $item = $item.Parent } else { $item = $item.Directory }
    }
}

function Get-ProofHash([string]$Path) {
    Assert-LocalItem $Path
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

# electron-builder's NSIS id is UUIDv5(50e065bc-3134-11e6-9bab-38c9862bdaf3, com.nomi.app).
# Check orphan InstallLocation keys too: build/installer.nsh consults them before installation.
$installId = '7563d27e-cd02-59cc-9bb2-43a5301bba37'
function Get-NomiRegistration {
    foreach ($hive in 'HKCU', 'HKLM') {
        foreach ($prefix in 'Software', 'Software\WOW6432Node') {
            $base = "$($hive):\$prefix"
            $installKey = "$base\$installId"
            $uninstall = "$base\Microsoft\Windows\CurrentVersion\Uninstall"
            $found = $false
            if (Test-Path -LiteralPath $uninstall) {
                foreach ($key in (Get-ChildItem -LiteralPath $uninstall)) {
                    if ($key.PSChildName -ne $installId -and $key.GetValue('DisplayName') -notlike 'Nomi*') { continue }
                    $found = $found -or ($key.PSChildName -eq $installId)
                    [pscustomobject]@{
                        hive = $hive; prefix = $prefix; id = $key.PSChildName
                        displayName = $key.GetValue('DisplayName'); version = $key.GetValue('DisplayVersion')
                        command = $key.GetValue('UninstallString')
                    }
                }
            }
            if (!$found -and (Test-Path -LiteralPath $installKey)) { throw 'Found an orphan Nomi registration.' }
        }
    }
}

function Assert-CleanRunner {
    if (Get-Process | Where-Object { $_.ProcessName -match '^(Nomi($|-)|Uninstall Nomi$)' }) {
        throw 'Another Nomi process is present.'
    }
    if (@(Get-NomiRegistration).Count) { throw 'Nomi is already registered.' }
    foreach ($path in @(
        "$env:APPDATA\Nomi", "$env:LOCALAPPDATA\Nomi", "$env:LOCALAPPDATA\nomi-updater",
        "$env:LOCALAPPDATA\Programs\Nomi", "$env:ProgramFiles\Nomi", "$([Environment]::GetFolderPath('ProgramFilesX86'))\Nomi",
        "$([Environment]::GetFolderPath('MyDocuments'))\Nomi Projects", "$env:USERPROFILE\.nomi"
    )) {
        if (Test-Path -LiteralPath $path) { throw 'Found existing Nomi files or data.' }
    }
    foreach ($folder in 'Desktop', 'Programs', 'CommonDesktopDirectory', 'CommonPrograms') {
        $dir = [Environment]::GetFolderPath($folder)
        if ($dir -and (Test-Path -LiteralPath (Join-Path $dir 'Nomi.lnk'))) { throw 'Found an existing shortcut.' }
    }
    foreach ($name in 'NOMI_SETTINGS_DIR','NOMI_PROJECTS_DIR','NOMI_ELECTRON_USER_DATA_DIR','NOMI_CAPABILITY_DIR') {
        if ([Environment]::GetEnvironmentVariable($name)) { throw 'Refusing a preconfigured Nomi profile.' }
    }
}

function Get-NomiPayload([string]$Folder, [string]$Version, [string]$ExpectExe, [string]$ExpectAsar) {
    $exe = Join-Path $Folder 'Nomi.exe'
    $asar = Join-Path $Folder 'resources\app.asar'
    $exeHash = Get-ProofHash $exe
    $asarHash = Get-ProofHash $asar
    if ($exeHash -cne $ExpectExe -or $asarHash -cne $ExpectAsar) { throw 'Installed files did not match the verified reference.' }
    $versionInfo = [Diagnostics.FileVersionInfo]::GetVersionInfo($exe)
    $product = "$($versionInfo.ProductMajorPart).$($versionInfo.ProductMinorPart).$($versionInfo.ProductBuildPart)"
    if ($product -cne $Version) { throw 'Unexpected Nomi.exe product version.' }
    # Resolve @electron/asar from the repository, never via the unpacked application.
    $inspect = @'
const { createRequire } = require('node:module')
const read = createRequire(process.argv[1])('@electron/asar').extractFile
const info = JSON.parse(read(process.argv[2], 'package.json').toString('utf8'))
if (info.name !== 'nomi' || info.version !== process.argv[3]) throw Error('Unexpected Nomi asar identity')
const repoRequire = createRequire(process.argv[1])
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
if (info.version === '0.25.2') {
  for (const dir of ['dist','dist-electron']) {
    const stamp=JSON.parse(read(process.argv[2],path.join(dir,'build-stamp.json')).toString('utf8'))
    assert.deepEqual(stamp,{version:2,tree:'745ccbe10ef25348f75d8977020cebe0f8ea5fb8'})
  }
} else {
  const config=repoRequire('js-yaml').load(fs.readFileSync(path.join(path.dirname(process.argv[2]),'app-update.yml'),'utf8'))
  if (config.provider !== 'github' || config.owner !== 'aqm857886159' || config.repo !== 'Nomi' ||
      config.updaterCacheDirName !== 'nomi-updater' || config.private || config.token ||
      (config.host && config.host !== 'github.com') || (config.protocol && config.protocol !== 'https') ||
      (config.channel && config.channel !== 'latest')) throw Error('Unexpected official update channel or cache')
}
'@
    & $node -e $inspect $repoManifest $asar $Version
    if ($LASTEXITCODE -ne 0) { throw 'Cannot verify Nomi app.asar.' }
    return [pscustomobject]@{ exe = $exe; exeSha256 = $exeHash; asarSha256 = $asarHash; version = $product }
}


function Write-Proof([string]$Name,$Data) {
    $file = Join-Path $Stage $Name
    $tmp = "$file.partial"
    if ((Test-Path -LiteralPath $file) -or (Test-Path -LiteralPath $tmp)) { throw 'Refusing an existing receipt.' }
    [IO.File]::WriteAllText($tmp, ($Data | ConvertTo-Json -Depth 5), [Text.UTF8Encoding]::new($false))
    [IO.File]::Move($tmp,$file)
}
function Assert-Version([string]$Version,[string]$ExeHash,[string]$AsarHash) {
    $entries = @(Get-NomiRegistration)
    if ($entries.Count -ne 1 -or $entries[0].hive -ne 'HKCU' -or $entries[0].prefix -ne 'Software' -or
        $entries[0].id -ne $installId -or $entries[0].displayName -notlike 'Nomi*' -or $entries[0].version -cne $Version) {
        throw 'Expected one current-user installation of the requested version.'
    }
    $key = Get-Item -LiteralPath "HKCU:\Software\$installId"
    $uninstaller = Join-Path $installedDir 'Uninstall Nomi.exe'
    Assert-LocalItem $uninstaller
    if (([string]$key.GetValue('InstallLocation')).TrimEnd('\') -ne $installedDir -or
        $key.GetValue('RemovesOnlyOwnFiles') -cne $Version -or $entries[0].command -ne ('"' + $uninstaller + '" /currentuser')) {
        throw 'Unexpected install location, scope, uninstaller target or safe-uninstall marker.'
    }
    if ($Version -ceq '0.25.1') { Assert-LocalItem (Join-Path $installedDir 'resources\app-update.yml') }
    return (Get-NomiPayload $installedDir $Version $ExeHash $AsarHash)
}

$Stage = Resolve-LocalPath $Stage
$temp = Resolve-LocalPath $env:RUNNER_TEMP
Assert-LocalItem $temp -Directory
if ([IO.Path]::GetDirectoryName($Stage) -ne $temp -or
    [IO.Path]::GetFileName($Stage) -cnotmatch '^stable-upgrade-[a-zA-Z0-9_-]+$') { throw 'Use a fresh stable-upgrade-* child of RUNNER_TEMP.' }
$installedDir = Join-Path $Stage 'Nomi'
$installedExe = Join-Path $installedDir 'Nomi.exe'
$oldProof = Join-Path $Stage 'old.json'
$repoManifest = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\package.json'))
Assert-LocalItem $repoManifest
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
if ((& $node -p 'parseInt(process.versions.node, 10)') -ne '24' -or $LASTEXITCODE -ne 0) { throw 'Node 24 required.' }

if ($Phase -eq 'pre') {
    if ($PublishedSha256 -cne $targetHash -or $NewPid -or (Test-Path -LiteralPath $Stage)) {
        throw 'Require an independently verified, fully published installer matching the approved release.'
    }
    Assert-CleanRunner
    $null = New-Item -ItemType Directory -Path $Stage
    Assert-LocalItem $Stage -Directory
    $legacy = Join-Path $Stage 'legacy-0251.exe'
    # No authentication, no external input URL, no retry, no unsigned fallback.
    try {
        Invoke-WebRequest -Uri 'https://github.com/aqm857886159/Nomi/releases/download/v0.25.1/Nomi-win-x64.exe' -OutFile $legacy -MaximumRetryCount 0 -MaximumRedirection 5 -TimeoutSec 600
    } catch { throw 'The official public 0.25.1 download failed.' }
    Assert-CleanRunner
    if ((Test-Path -LiteralPath $installedDir) -or (Get-Item -LiteralPath $legacy).Length -ne 235458577 -or
        (Get-ProofHash $legacy) -cne $legacyHash) { throw 'Unexpected legacy asset or occupied destination.' }
    # Only install 0.25.1; /D is the final switch, unquoted. No forced launch.
    $install = Start-Process -FilePath $legacy -ArgumentList "/S /currentuser /D=$installedDir" -WorkingDirectory $Stage -WindowStyle Hidden -PassThru
    if (!$install.WaitForExit(1200000) -or $install.ExitCode -ne 0) { throw 'Legacy installation did not complete normally.' }
    if (Get-Process -Name 'Nomi' -ErrorAction SilentlyContinue) { throw 'Old installer started the app.' }
    $installed = Assert-Version '0.25.1' $oldExe $oldAsar
    # This name was checked against the actual app-update.yml above. Launch uses Stage\local as LOCALAPPDATA.
    $pendingDir = Join-Path $Stage 'local\nomi-updater\pending'
    Write-Proof 'old.json' ([ordered]@{
        runId=$env:GITHUB_RUN_ID; installedExe=$installed.exe; pendingDir=$pendingDir
        pendingExe=(Join-Path $pendingDir 'Nomi-win-x64.exe'); settingsDir=(Join-Path $Stage 'profile\settings')
        legacyInstallerSha256=$legacyHash; publishedSha256=$PublishedSha256; registryHive='HKCU'
        version=$installed.version; exeSha256=$installed.exeSha256; asarSha256=$installed.asarSha256
        installationExitCode=$install.ExitCode; updateSourceVerified=$true
    })
    return
}
if ($NewPid -le 0 -or $PublishedSha256) { throw 'Post requires only the PID of the newly observed real Nomi window.' }
Assert-LocalItem $oldProof
$before = Get-Content -LiteralPath $oldProof -Raw | ConvertFrom-Json
if ($before.runId -cne $env:GITHUB_RUN_ID -or $before.installedExe -ne $installedExe -or
    $before.publishedSha256 -cne $targetHash -or $before.legacyInstallerSha256 -cne $legacyHash -or
    $before.exeSha256 -cne $oldExe -or $before.asarSha256 -cne $oldAsar -or $before.version -cne '0.25.1' -or
    $before.registryHive -cne 'HKCU' -or $before.installationExitCode -ne 0 -or !$before.updateSourceVerified) { throw 'Invalid initial installation evidence.' }
$ledger = Join-Path $Stage 'ui\stages.jsonl'
Assert-LocalItem $ledger
$events = @(Get-Content -LiteralPath $ledger | ForEach-Object { $_ | ConvertFrom-Json })
$sequence = @($events.stage | Where-Object { $_ -in 'old-process','check-intent','view-intent','download-intent','payload-verified','restart-intent' })
if (($sequence -join ',') -cne 'old-process,check-intent,view-intent,download-intent,payload-verified,restart-intent') {
    throw 'Missing or repeated manual update action.'
}
$first = $events | Where-Object stage -eq 'old-process'
$payload = $events | Where-Object stage -eq 'payload-verified'
$intent = $events | Where-Object stage -eq 'restart-intent'
$oldPid = [int]$first.pid
if ($oldPid -le 0 -or $oldPid -eq $NewPid -or $first.version -cne '0.25.1' -or
    $payload.sha256 -cne $targetHash -or $payload.version -cne '0.25.2' -or
    (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { throw 'No verified handoff or old process still exists.' }
$observed = Get-Process -Id $NewPid -ErrorAction Stop
$requested = ([datetimeoffset]$intent.time).UtcDateTime
if ($observed.ProcessName -ine 'Nomi' -or $observed.Path -ne $installedExe -or
    $observed.StartTime.ToUniversalTime() -lt $requested -or $observed.MainWindowHandle -eq [IntPtr]::Zero -or
    $observed.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId) { throw 'Unverified post-update window owner.' }
$new = Assert-Version '0.25.2' $newExe $newAsar
$observed.Refresh()
if ($observed.HasExited -or $observed.MainWindowHandle -eq [IntPtr]::Zero) { throw 'New window exited during verification.' }
Write-Proof 'post.json' ([ordered]@{
    runId=$env:GITHUB_RUN_ID; oldVersion='0.25.1'; oldProcessGone=$true; oldPid=$oldPid; newPid=$NewPid
    newProductVersion=$new.version; registryHive='HKCU'; registrationMatches=$true; sameInstalledLocation=$true
    publishedSha256=$targetHash; oldInstallerSha256=$legacyHash; oldExeSha256=$oldExe; oldAsarSha256=$oldAsar
    newExeSha256=$new.exeSha256; newAsarSha256=$new.asarSha256; stampTree='745ccbe10ef25348f75d8977020cebe0f8ea5fb8'
    launchAfterRestartIntent=$true; identityOnly=$true
})
