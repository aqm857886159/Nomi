$RunOnTestVolume = {
  param([string]$location)
  $base = Join-Path $env:RUNNER_TEMP ('asset-' + [Guid]::NewGuid().ToString('N'))
  if (Test-Path -LiteralPath $base) { throw 'Fixture location in use' }
  foreach ($dir in 'home','tmp','app','local') { [void][IO.Directory]::CreateDirectory((Join-Path $base $dir)) }
  $env:USERPROFILE = $env:HOME = Join-Path $base 'home'
  $env:TMPDIR = $env:TMP = $env:TEMP = Join-Path $base 'tmp'
  $env:APPDATA = Join-Path $base 'app'
  $env:LOCALAPPDATA = Join-Path $base 'local'
  $env:NOMI_INTAKE_ENDPOINT = $env:NOMI_INTAKE_TOKEN = ''
  $env:NOMI_EXFAT_FIXTURE = $location
  $raw = Join-Path $base 'vitest.json'
  & node node_modules/vitest/vitest.mjs run $testFile --no-cache --maxWorkers=1 --retry=0 --reporter=json "--outputFile=$raw"
  $exitCode = $LASTEXITCODE
  if (!(Test-Path -LiteralPath $raw -PathType Leaf)) { throw 'Missing Vitest results' }
  $summary = Get-Content -Raw -LiteralPath $raw | ConvertFrom-Json
  $cases = @($summary.testResults[0].assertionResults)
  $measurement = Join-Path $location 'rename.json'
  if (Test-Path -LiteralPath $measurement -PathType Leaf) {
    $receipt.rename = Get-Content -Raw -LiteralPath $measurement | ConvertFrom-Json
  }
  $diagnostics = Join-Path $location 'diagnostics.log'
  if (Test-Path -LiteralPath $diagnostics -PathType Leaf) {
    $receipt.diagnostics = @(Get-Content -LiteralPath $diagnostics | ForEach-Object { $_ | ConvertFrom-Json })
  }
  $receipt.cases = @($cases | ForEach-Object {
    $messages = $_.failureMessages -join ' '
    $reason = if ($_.status -eq 'passed') { 'ok' }
      elseif ($messages -match 'no-disk-space|unreadable-photo|broken-video|unsupported-type') { $Matches[0] }
      elseif ($messages -match 'Video scratch output changed') { 'video-output-changed' }
      elseif ($messages -match 'project_binding_stale') { 'stale-binding' }
      elseif ($messages -match 'ENOSPC|EPERM|EACCES|EBUSY|ENOENT|ENOTSUP|EEXIST') { $Matches[0] }
      else { 'assertion-or-fixture' }
    [ordered]@{ title = $_.title; status = $_.status; reason = $reason; sites = @([regex]::Matches($messages, '[\w-]+\.ts:\d+:\d+') | Select-Object -First 6 | ForEach-Object { $_.Value }); counts = @([regex]::Matches($messages, 'failedCount.{0,7}\d') | ForEach-Object { $_.Value }) }
  })
  if ($exitCode -ne 0 -or $summary.success -ne $true -or @($summary.testResults).Count -ne 1 -or
      $summary.numTotalTests -ne 5 -or $summary.numPassedTests -ne 5 -or $cases.Count -ne 5 -or
      @($cases | Where-Object { $_.status -ne 'passed' }).Count -or !$receipt.rename.bytesPreserved) {
    throw 'Expected all five real-volume asset cases and intact rename control'
  }
  # 测试用的家目录是新建的，读不到 runner 那份长路径设置，夹具里的长文件名会被当成「改过」。
  & git -c core.longpaths=true diff --quiet HEAD --
  if ($LASTEXITCODE) { throw 'Source changed during verification' }
  $receipt.passed = $true
}
# Only a disposable virtual disk in a GitHub-hosted Windows job. No disk number is accepted as input.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:NOMI_RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows' -or $env:GITHUB_EVENT_NAME -ne 'workflow_dispatch' -or
    $env:GITHUB_REPOSITORY -ne 'aqm857886159/Nomi' -or $env:GITHUB_REF -ne 'refs/heads/test/check-portable-imports-0260') { throw 'Wrong job' }
$head = $env:NOMI_SOURCE_REF
if ($head -cnotmatch '^[a-f0-9]{40}$') { throw 'Expected a full commit' }
$patch = Join-Path $PSScriptRoot 'portable.patch'
Set-Location -LiteralPath (Join-Path $env:GITHUB_WORKSPACE '.tmp/current')
$actual = & git rev-parse HEAD
if ($LASTEXITCODE -or $actual -cne $head) { throw 'Unexpected source revision' }
& git diff --quiet HEAD --
if ($LASTEXITCODE) { throw 'Source is dirty' }
$testFile = 'electron/assets/portableVolume.test.ts'
if (Test-Path -LiteralPath $testFile) { throw 'Test copy already exists' }
[IO.File]::Copy((Join-Path $PWD 'electron/assets/portableDriveImport.test.ts'), (Join-Path $PWD $testFile), $false)
& git apply --no-index --check --whitespace=error -- $patch
if ($LASTEXITCODE) { throw 'Test copy mismatch' }
& git apply --no-index --whitespace=error -- $patch
if ($LASTEXITCODE) { throw 'Cannot prepare test copy' }
& git diff --quiet HEAD --
if ($LASTEXITCODE) { throw 'Tracked files changed during preparation' }
$receipt = [ordered]@{ source = $head; helper = $env:GITHUB_SHA; filesystem = $null; rename = $null; cases = @(); passed = $false; dismounted = $false }
$token = [guid]::NewGuid().ToString('N')
$root = Get-Item -LiteralPath $env:RUNNER_TEMP
$diskFile = Join-Path $root.FullName "nomi-$token.vhdx"
$create = Join-Path $root.FullName "nomi-$token.txt"
if ($root.LinkType -or $diskFile -notmatch '^[A-Za-z]:\\[A-Za-z0-9_ .\\-]+\.vhdx$' -or (Test-Path -LiteralPath $diskFile) -or (Test-Path -LiteralPath $create)) { throw 'Unsafe temporary image' }
$existing = @(Get-Disk | ForEach-Object { $_.Number })
Set-Content -LiteralPath $create -Encoding ascii -Value ('create vdisk file="' + $diskFile + '" maximum=4096 type=expandable')
& "$env:SystemRoot\System32\diskpart.exe" /s $create
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $diskFile -PathType Leaf)) { throw 'Could not create disposable VHDX' }
function Get-EphemeralChatDisk {
  $img = Get-DiskImage -ImagePath $diskFile
  if (!$img.Attached -or $img.ImagePath -ne $diskFile) { throw 'New image unavailable' }
  $matchesForFile = @($img | Get-Disk)
  if ($matchesForFile.Count -ne 1) { throw 'Expected exactly one disk for this image' }
  $v = $matchesForFile[0]
  if ($v.IsBoot -or $v.IsSystem -or $v.IsClustered -or $v.Size -ne 4GB -or $existing -contains $v.Number -or
      $v.BusType -notin @('File Backed Virtual','FileBackedVirtual',15) -or
      $img.DevicePath -ne "\\.\PhysicalDrive$($v.Number)") { throw "Not our virtual disk (bus $($v.BusType), size $($v.Size))" }
  $v
}
try {
  Mount-DiskImage -ImagePath $diskFile -NoDriveLetter -Access ReadWrite | Out-Null
  $blank = Get-EphemeralChatDisk
  if ($blank.PartitionStyle -ne 'RAW' -or $blank.NumberOfPartitions -ne 0) { throw 'Not a blank virtual disk' }
  Initialize-Disk -InputObject $blank -PartitionStyle MBR
  $fresh = Get-EphemeralChatDisk
  if ($fresh.Number -ne $blank.Number -or $fresh.NumberOfPartitions -ne 0) { throw 'Unexpected virtual disk layout' }
  $part = New-Partition -InputObject $fresh -UseMaximumSize -AssignDriveLetter
  $before = Get-EphemeralChatDisk
  if ($part.DiskNumber -ne $before.Number -or $part.IsBoot -or $part.IsSystem -or $part.Size -gt 4GB -or
      $part.DriveLetter -notmatch '^[D-Z]$' -or $before.NumberOfPartitions -ne 1) { throw 'Unexpected virtual partition' }
  $label = 'N' + $token.Substring(0,8)
  $vol = Format-Volume -Partition $part -FileSystem exFAT -NewFileSystemLabel $label -Confirm:$false
  if ($vol.SizeRemaining -lt 3GB -or $vol.FileSystem -ne 'exFAT' -or $vol.FileSystemLabel -ne $label -or $vol.DriveLetter -ne $part.DriveLetter) { throw 'Wrong volume' }
  $folder = "$($vol.DriveLetter):\nomi-exfat-$token"
  [void][IO.Directory]::CreateDirectory($folder)
  Write-Host 'Disposable 4 GiB VHDX verified, filesystem exFAT'
  $receipt.freeMiB = [int]($vol.SizeRemaining / 1MB)
  $receipt.filesystem = [string]$vol.FileSystem
  & $RunOnTestVolume $folder
} finally {
  try {
    if ((Get-DiskImage -ImagePath $diskFile).Attached) { Dismount-DiskImage -ImagePath $diskFile | Out-Null }
    if ((Get-DiskImage -ImagePath $diskFile).Attached) { throw 'Image is still mounted' }
    $receipt.dismounted = $true
  } finally {
    $receipt | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8 -LiteralPath (Join-Path $env:RUNNER_TEMP 'portable-results.json')
  }
}
