#Requires -Version 7.2
# One disposable windows-2025 job, after the workflow has authenticated both inputs.
# Do not invoke the scenario runner here: it resets registrations and uninstalls.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Candidate,
    [Parameter(Mandatory)][string]$LegacyInstaller,
    [Parameter(Mandatory)][string]$Stage
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or ![Environment]::Is64BitProcess -or $env:GITHUB_ACTIONS -cne 'true' -or
    $env:GITHUB_EVENT_NAME -cne 'workflow_dispatch' -or $env:RUNNER_OS -cne 'Windows' -or
    $env:RUNNER_ARCH -cne 'X64' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') {
    throw 'Only a manually dispatched job on a fresh GitHub-hosted Windows x64 runner may install.'
}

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

# Treat the NSIS prefix as data. Never execute the legacy package or expand arbitrary NSIS sections.
function Expand-NomiPayload([string]$Installer, [string]$Destination, [switch]$IdentityOnly) {
    $listing = & $sevenZip l -t7z -slt -ba -sccUTF-8 $Installer
    if ($LASTEXITCODE -ne 0) { throw "7z payload inventory failed (exit $LASTEXITCODE)." }
    $paths = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($line in $listing) {
        if ($line -match '^(Symbolic Link|Hard Link|Alternate Stream|Anti) = (?!-$).+') { throw 'Unsupported archive member.' }
        if ($line -cnotmatch '^Path = (.*)$') { continue }
        $entry = $Matches[1].Replace('/', '\')
        foreach ($part in $entry.Split('\')) {
            if (!$part -or $part -match '[<>:"|?*\x00-\x1f]|[. ]$|^(aux|prn|nul|con|lpt[1-9]|com[1-9])(\.|$)') {
                throw 'Unsafe archive member.'
            }
        }
        if (!$paths.Add($entry)) { throw 'Duplicate archive member.' }
    }
    $identity = @('Nomi.exe', 'resources\app.asar')
    foreach ($file in $identity) {
        if (!$paths.Contains($file)) { throw "Missing $file in NSIS payload." }
    }
    $null = New-Item -ItemType Directory -Path $Destination
    $select = @()
    if ($IdentityOnly) { $select = $identity }
    & $sevenZip x -t7z -aos -bso0 -bsp0 "-o$Destination" $Installer @select
    if ($LASTEXITCODE -ne 0) { throw "7z payload extraction failed (exit $LASTEXITCODE)." }
    if (Get-ChildItem -LiteralPath $Destination -Force -Recurse -Attributes ReparsePoint) {
        throw 'Unexpected reparse point in expanded package.'
    }
}

function Get-NomiPayload([string]$Folder, [string]$Version) {
    $exe = Join-Path $Folder 'Nomi.exe'
    $asar = Join-Path $Folder 'resources\app.asar'
    $exeHash = Get-ProofHash $exe
    $asarHash = Get-ProofHash $asar
    $versionInfo = [Diagnostics.FileVersionInfo]::GetVersionInfo($exe)
    $product = "$($versionInfo.ProductMajorPart).$($versionInfo.ProductMinorPart).$($versionInfo.ProductBuildPart)"
    if ($product -cne $Version) { throw 'Unexpected Nomi.exe product version.' }
    # Resolve @electron/asar from the repository, never via the unpacked application.
    $inspect = @'
const { createRequire } = require('node:module')
const read = createRequire(process.argv[1])('@electron/asar').extractFile
const info = JSON.parse(read(process.argv[2], 'package.json').toString('utf8'))
if (info.name !== 'nomi' || info.version !== process.argv[3]) throw Error('Unexpected Nomi asar identity')
'@
    & $node -e $inspect $repoManifest $asar $Version
    if ($LASTEXITCODE -ne 0) { throw 'Cannot verify Nomi app.asar.' }
    return [pscustomobject]@{ exe = $exe; exeSha256 = $exeHash; asarSha256 = $asarHash; version = $product }
}

$Candidate = Resolve-LocalPath $Candidate
$LegacyInstaller = Resolve-LocalPath $LegacyInstaller
$Stage = Resolve-LocalPath $Stage
$temp = Resolve-LocalPath $env:RUNNER_TEMP
if (!$Stage.StartsWith("$temp\", [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $Stage)) {
    throw 'Use a new directory below RUNNER_TEMP.'
}
Assert-LocalItem ([IO.Path]::GetDirectoryName($Stage)) -Directory
if ([IO.Path]::GetFileName($Candidate) -cne 'Nomi-win-x64.exe') { throw 'Unexpected candidate name.' }
$repoManifest = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\package.json'))
$sevenZip = (Get-Command 7z.exe -CommandType Application | Select-Object -First 1).Source
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$legacyHash = Get-ProofHash $LegacyInstaller
$candidateHash = Get-ProofHash $Candidate
if ($legacyHash -cne 'a0b517070cbcc684ea574aec674d41c2a85717fd8e7481574e67d1842c58a683' -or
    $candidateHash -eq $legacyHash) { throw 'Expected distinct RC and official 0.25.1 installer inputs.' }
$null = New-Item -ItemType Directory -Path $Stage
Assert-LocalItem $Stage -Directory
$legacyDir = Join-Path $Stage 'legacy'
$referenceDir = Join-Path $Stage 'payload'
$installedDir = Join-Path $Stage 'installed'
Expand-NomiPayload $LegacyInstaller $legacyDir
$old = Get-NomiPayload $legacyDir '0.25.1'
if ($old.exeSha256 -cne '9a17d1097ea7e68e599341a0b2fbb66575d71ba9b64b8d42cb813098b4154404' -or
    $old.asarSha256 -cne '1ae5a3747cc48ae44188e9fff26a2c97e707ca2679b4b97bbc2d96631aa025ed') {
    throw 'The released Nomi 0.25.1 payload does not match.'
}
Expand-NomiPayload $Candidate $referenceDir -IdentityOnly
$expected = Get-NomiPayload $referenceDir '0.25.2'
Assert-CleanRunner
if ((Test-Path -LiteralPath $installedDir) -or (Get-ProofHash $Candidate) -cne $candidateHash) {
    throw 'The installation input or destination changed.'
}

# Assisted NSIS requires the /D switch last and unquoted, even when it contains spaces.
# No --force-run, --updated, elevation request, uninstall, reset or process termination.
$install = Start-Process -FilePath $Candidate -ArgumentList "/S /currentuser /D=$installedDir" -WorkingDirectory $Stage -WindowStyle Hidden -PassThru
if (!$install.WaitForExit(1200000) -or $install.ExitCode -ne 0) { throw 'Silent candidate installation failed or timed out.' }
if (Get-Process -Name 'Nomi' -ErrorAction SilentlyContinue) { throw 'The installer started the application.' }
$entries = @(Get-NomiRegistration)
if ($entries.Count -ne 1 -or $entries[0].hive -ne 'HKCU' -or $entries[0].prefix -ne 'Software' -or
    $entries[0].id -ne $installId -or $entries[0].displayName -notlike 'Nomi*' -or $entries[0].version -cne '0.25.2') {
    throw 'Expected exactly one 0.25.2 current-user registration.'
}
$info = Get-Item -LiteralPath "HKCU:\Software\$installId"
$uninstaller = Join-Path $installedDir 'Uninstall Nomi.exe'
if (([string]$info.GetValue('InstallLocation')).TrimEnd('\') -ne $installedDir -or
    $info.GetValue('RemovesOnlyOwnFiles') -cne '0.25.2' -or $entries[0].command -ne ('"' + $uninstaller + '" /currentuser')) {
    throw 'Unexpected registration, uninstaller target or safe-uninstall marker.'
}
$actual = Get-NomiPayload $installedDir '0.25.2'
if ($actual.exeSha256 -ne $expected.exeSha256 -or $actual.asarSha256 -ne $expected.asarSha256) {
    throw 'Installed Nomi.exe or app.asar differs from the RC payload.'
}
$receipt = [ordered]@{
    app = $actual.exe; appVersion = $actual.version
    appExeSha256 = $actual.exeSha256; appAsarSha256 = $actual.asarSha256
    legacy = $old.exe; legacyVersion = $old.version
    legacyExeSha256 = $old.exeSha256; legacyAsarSha256 = $old.asarSha256
    installerSha256 = $candidateHash; legacyInstallerSha256 = $legacyHash
    installationExitCode = $install.ExitCode; registryHive = $entries[0].hive
    registryId = $entries[0].id; displayVersion = $entries[0].version
    location = $info.GetValue('InstallLocation'); removesOnlyOwnFiles = $info.GetValue('RemovesOnlyOwnFiles')
    uninstallerSha256 = Get-ProofHash $uninstaller
}
$json = $receipt | ConvertTo-Json
$pending = Join-Path $Stage 'receipt.json.partial'
[IO.File]::WriteAllText($pending, $json, [Text.UTF8Encoding]::new($false))
[IO.File]::Move($pending, (Join-Path $Stage 'receipt.json'))
