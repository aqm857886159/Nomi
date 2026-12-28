import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { ensureLaneSessionsRoot } from '../../electron/agentLane/laneFileSystem.mjs';
import { laneSessionsRoot, laneSessionDirectory } from '../../electron/agentLane/laneSession.mjs';

export async function prepareMainDirectory(projectDir: string): Promise<string> {
  const dir = laneSessionDirectory(projectDir, 'main');
  if (process.platform === 'win32') {
    await ensureLaneSessionsRoot(laneSessionsRoot(projectDir));
    await ensureLaneSessionsRoot(dir);
  } else {
    await mkdir(dir, { recursive: true });
  }
  return dir;
}

function runFixture(script: string, input: string[]): string {
  const ps = join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return execFileSync(ps, ['-NoProfile', '-NonInteractive', '-Command', script], {
    input: Buffer.from(JSON.stringify(input)).toString('base64'), windowsHide: true,
    encoding: 'utf8', timeout: 15000,
  }).trim();
}

const setup = String.raw`
$ErrorActionPreference = 'Stop'
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
$paths = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())) | ConvertFrom-Json
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
`;

// Independent observation via the ACL provider. Never compare a user name or Unix mode on Windows.
export function assertWindowsTree(projectDir: string, files: string[]): void {
  assertPrivateTree(laneSessionsRoot(projectDir), files);
}

export function assertWindowsArchive(projectDir: string, files: string[]): void {
  assertPrivateTree(join(projectDir, '.nomi', 'legacy-archive'), files);
}

function assertPrivateTree(root: string, files: string[]): void {
  const paths = new Set([root]);
  for (const file of files) {
    const name = relative(root, file);
    assert.ok(name && !isAbsolute(name) && !name.split(sep).includes('..'));
    for (let cursor = file; cursor !== root; cursor = dirname(cursor)) paths.add(cursor);
  }
  const observed = runFixture(setup + String.raw`
foreach ($item in $paths) {
  $acl = Get-Acl -LiteralPath $item
  if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $me) { throw 'wrong owner' }
  if ($acl.AreAccessRulesProtected -ne ($item -eq $paths[0])) { throw 'inheritance' }
  $rules = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
  if ($rules.Count -ne 2) { throw 'unexpected grant' }
  foreach ($sid in @($me, 'S-1-5-18')) {
    $match = @($rules | Where-Object { $_.IdentityReference.Value -eq $sid })
    if ($match.Count -ne 1 -or $match[0].AccessControlType -ne 'Allow' -or $match[0].FileSystemRights -ne 'FullControl') { throw 'missing access' }
    if ($match[0].IsInherited -ne ($item -ne $paths[0])) { throw 'unexpected inheritance' }
    if ([IO.Directory]::Exists($item) -and [int]$match[0].InheritanceFlags -ne 3) { throw 'cannot inherit' }
  }
}
[Console]::Write($paths.Count)
`, [...paths]);
  assert.equal(Number(observed), paths.size);
}

// Extra allow for a synthetic SID on a new empty project fixture only. No accounts are created.
export function addFixtureGrant(file: string): void {
  runFixture(setup + String.raw`
$p = @($paths)[0]
$acl = Get-Acl -LiteralPath $p
$other = [Security.Principal.SecurityIdentifier]::new('S-1-5-21-970000001-970000002-970000003-98765')
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($other, 'Read', 'Allow'))
Set-Acl -LiteralPath $p -AclObject $acl
if (-not ((Get-Acl -LiteralPath $p).GetAccessRules($true, $false, [Security.Principal.SecurityIdentifier]) | Where-Object { $_.IdentityReference -eq $other })) { throw 'missing fixture grant' }
`, [file]);
}
