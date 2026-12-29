$RunOnTestVolume = {
  param([string]$location)
  $fixture = Join-Path $PWD 'tests/agent-runtime/upgrade-evidence'
  $base = Join-Path $env:RUNNER_TEMP ('chat-' + [Guid]::NewGuid().ToString('N'))
  $out = Join-Path $env:RUNNER_TEMP 'conversation.log'
  foreach ($dir in 'home','tmp','app','local') { [void][IO.Directory]::CreateDirectory((Join-Path $base $dir)) }
  $env:USERPROFILE = $env:HOME = Join-Path $base 'home'
  $env:TMP = $env:TEMP = Join-Path $base 'tmp'
  $env:APPDATA = Join-Path $base 'app'
  $env:LOCALAPPDATA = Join-Path $base 'local'
  Set-Location .tmp/current
  $probe = [uri]::new((Join-Path $fixture 'observe-self.mjs')).AbsoluteUri
  & node --import tsx --import $probe (Join-Path $fixture 'storage.mjs') --exfat $location --current . --head 'da5a87c516f69d99bae5916badade24dedb75772' 2>&1 | Tee-Object -FilePath $out
  $code = $LASTEXITCODE
  $lines = Get-Content -LiteralPath $out | Where-Object { $_.StartsWith('{') } | ForEach-Object { ConvertFrom-Json -InputObject $_ }
  $proof = @($lines | Where-Object { $_.kind -eq 'process-elevation' })
  if ($proof.Count -ne 1 -or !$proof[0].elevated -or $proof[0].service) { throw 'No elevated test process observed' }
  foreach ($step in 'junction-first','copy-first','exfat-first','junction-repeat','copy-repeat','exfat-repeat') {
    $rows = @($lines | Where-Object { $_.phase -eq $step -and $_.pid -eq $proof[0].pid })
    if ($rows.Count -ne 1) { throw "Missing result for $step" }
  }
  if ($code -ne 0) { throw 'One or more storage cases failed' }
  $migrated = @($lines | Where-Object { $_.kind -eq 'exfat-legacy-archive' -and $_.ok -and $_.archiveExact -and $_.sourceRemoved -and $_.coldHistoryMatches -and $_.pid -eq $proof[0].pid })
  if ($migrated.Count -ne 1) { throw 'No verified archive on exFAT' }
  foreach ($kind in 'junction','copy','exfat') {
    $rows = @($lines | Where-Object { $_.kind -eq 'preserved' -and $_.storage -eq $kind -and $_.pid -eq $proof[0].pid })
    if ($rows.Count -ne 1) { throw "Unverified continuity on $kind" }
  }
}
# Only a disposable virtual disk in a GitHub-hosted Windows job. No disk number is accepted as input.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:NOMI_RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows' -or $env:GITHUB_EVENT_NAME -ne 'workflow_dispatch' -or
    $env:GITHUB_REPOSITORY -ne 'aqm857886159/Nomi' -or $env:GITHUB_REF -ne 'refs/heads/test/confirm-upgrade-conversation-windows') { throw 'Wrong job' }
$token = [guid]::NewGuid().ToString('N')
$root = Get-Item -LiteralPath $env:RUNNER_TEMP
$diskFile = Join-Path $root.FullName "nomi-$token.vhdx"
$create = Join-Path $root.FullName "nomi-$token.txt"
if ($root.LinkType -or $diskFile -notmatch '^[A-Za-z]:\\[A-Za-z0-9_ .\\-]+\.vhdx$' -or (Test-Path -LiteralPath $diskFile) -or (Test-Path -LiteralPath $create)) { throw 'Unsafe temporary image' }
$existing = @(Get-Disk | ForEach-Object { $_.Number })
Set-Content -LiteralPath $create -Encoding ascii -Value ('create vdisk file="' + $diskFile + '" maximum=256 type=expandable')
& "$env:SystemRoot\System32\diskpart.exe" /s $create
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $diskFile -PathType Leaf)) { throw 'Could not create disposable VHDX' }
function Get-EphemeralChatDisk {
  $img = Get-DiskImage -ImagePath $diskFile
  if (!$img.Attached -or $img.ImagePath -ne $diskFile) { throw 'New image unavailable' }
  $matchesForFile = @($img | Get-Disk)
  if ($matchesForFile.Count -ne 1) { throw 'Expected exactly one disk for this image' }
  $v = $matchesForFile[0]
  if ($v.IsBoot -or $v.IsSystem -or $v.IsClustered -or $v.Size -ne 256MB -or $existing -contains $v.Number -or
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
  if ($part.DiskNumber -ne $before.Number -or $part.IsBoot -or $part.IsSystem -or $part.Size -gt 256MB -or
      $part.DriveLetter -notmatch '^[D-Z]$' -or $before.NumberOfPartitions -ne 1) { throw 'Unexpected virtual partition' }
  $label = 'N' + $token.Substring(0,8)
  $vol = Format-Volume -Partition $part -FileSystem exFAT -NewFileSystemLabel $label -Confirm:$false
  if ($vol.FileSystem -ne 'exFAT' -or $vol.FileSystemLabel -ne $label -or $vol.DriveLetter -ne $part.DriveLetter) { throw 'Wrong volume' }
  $folder = "$($vol.DriveLetter):\nomi-exfat-$token"
  [void][IO.Directory]::CreateDirectory($folder)
  Write-Host 'Disposable 256 MiB VHDX verified, filesystem exFAT'
  & $RunOnTestVolume $folder
} finally {
  if ((Get-DiskImage -ImagePath $diskFile).Attached) { Dismount-DiskImage -ImagePath $diskFile | Out-Null }
}
