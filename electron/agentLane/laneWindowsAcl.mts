// Windows PowerShell 5.1 ships with Windows and exposes the .NET Framework overload
// Directory.CreateDirectory(path, DirectorySecurity). Paths travel only on stdin.
// No user content, interpolated commands, display names, profiles or policy changes.
import { execFileSync, spawn, type ChildProcessByStdio } from 'node:child_process';
import { Socket } from 'node:net';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';

const script = String.raw`
$ErrorActionPreference = 'Stop'
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User
$system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
if ($me -eq $system) { exit 1 }
$security = [Security.AccessControl.DirectorySecurity]::new()
$security.SetOwner($me)
$security.SetAccessRuleProtection($true, $false)
foreach ($sid in @($me, $system)) {
  $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
}
function Assert-Plain([string]$path, [bool]$directory) {
  $attrs = [IO.File]::GetAttributes($path)
  if (($attrs -band [IO.FileAttributes]::ReparsePoint) -or
      ($attrs -band [IO.FileAttributes]::Device) -or
      ([bool]($attrs -band [IO.FileAttributes]::Directory) -ne $directory)) { throw 'unsafe' }
}
function Assert-Private([string]$path, [bool]$directory, [bool]$root) {
  Assert-Plain $path $directory
  $acl = if ($directory) { [IO.Directory]::GetAccessControl($path) } else { [IO.File]::GetAccessControl($path) }
  $raw = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
  if ($raw.Owner -ne $me -or $acl.AreAccessRulesProtected -ne $root -or $raw.DiscretionaryAcl.Count -ne 2) { throw 'descriptor' }
  $flags = if ($directory) { 3 } else { 0 }
  if (-not $root) { $flags = $flags -bor 16 }
  $mine = $false
  $systemAccess = $false
  foreach ($ace in $raw.DiscretionaryAcl) {
    if ($ace.AceType -ne 'AccessAllowed' -or [int]$ace.AceFlags -ne $flags -or
        $ace.AccessMask -ne [int][Security.AccessControl.FileSystemRights]::FullControl) { throw 'unexpected rule' }
    if ($ace.SecurityIdentifier -eq $me) { $mine = $true }
    if ($ace.SecurityIdentifier -eq $system) { $systemAccess = $true }
  }
  if (-not ($mine -and $systemAccess)) { throw 'unexpected identity' }
}
while ($null -ne ($line = [Console]::ReadLine())) {
  try {
    $fields = $line.Split('|')
    $create = $fields[0] -eq 'directory'
    for ($i = 1; $i -lt $fields.Length; $i++) {
      $path = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($fields[$i]))
      if ($i -le 2) { Assert-Plain $path $true; continue }
      if ($create) {
        if ($i -eq 3) { [void][IO.Directory]::CreateDirectory($path, $security) }
        else { [void][IO.Directory]::CreateDirectory($path) }
      }
      Assert-Private $path ($create -or $i -lt ($fields.Length - 1)) ($i -eq 3)
    }
    [Console]::WriteLine('OK')
  } catch { [Console]::WriteLine('DENIED') }
}
`;

type Host = ChildProcessByStdio<Writable, Readable, null>;
type Request = { resolve: () => void; reject: (error: Error) => void };
let active: ReturnType<typeof start> | undefined;

// A turn can append many records. Reuse one private pipe for the burst, never a shell per entry.
function host() {
  const windows = process.env.SystemRoot;
  if (!windows || !isAbsolute(windows)) throw new Error('Windows system directory unavailable');
  const exe = join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return { exe, windows, args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script] };
}

function start() {
  const { exe, windows, args } = host();
  const child: Host = spawn(exe, args, {
    cwd: windows, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const pending: Request[] = [];
  const retain = (keep: boolean) => {
    const method = keep ? 'ref' : 'unref';
    child[method]();
    for (const pipe of [child.stdin, child.stdout]) if (pipe instanceof Socket) pipe[method]();
  };
  let timer: ReturnType<typeof setTimeout>;
  const stop = () => {
    clearTimeout(timer);
    if (active?.child === child) active = undefined;
    for (const request of pending.splice(0)) request.reject(new Error('Windows access check unavailable'));
    if (!child.killed && child.exitCode === null) child.kill();
  };
  child.once('error', stop);
  child.once('close', stop);
  child.stdin.on('error', stop);
  child.stdout.on('error', stop);
  createInterface({ input: child.stdout }).on('line', (response) => {
    const request = pending.shift();
    if (!request) return stop();
    if (response === 'OK') request.resolve();
    else request.reject(new Error('Windows session access is not private'));
    if (!pending.length) {
      clearTimeout(timer);
      // Leave the pipe available while the model answers. Idle helpers must not keep Node alive.
      retain(false);
      timer = setTimeout(stop, 30_000).unref();
    }
  });
  const check = (request: string) => new Promise<void>((resolve, reject) => {
    if (!pending.length) {
      clearTimeout(timer);
      retain(true);
      timer = setTimeout(stop, 15_000);
    }
    pending.push({ resolve, reject });
    child.stdin.write(request + '\n');
  });
  return { child, check };
}

// Only the managed root and its descendants may be created with session ACLs.
// The project and .nomi are checked for reparse points, never re-permissioned.
function pathRequest(path: string, kind: 'directory' | 'file'): string {
  const parts: string[] = [];
  let cursor = resolve(path);
  if (kind === 'file') {
    parts.push(cursor);
    cursor = dirname(cursor);
  }
  while (basename(cursor) !== 'agent-sessions') {
    if (dirname(cursor) === cursor || parts.length > 2) throw new Error('Outside session storage');
    parts.unshift(cursor);
    cursor = dirname(cursor);
  }
  const parent = dirname(cursor);
  if (basename(parent) !== '.nomi' || (kind === 'file' && parts.length === 0)) throw new Error('Outside session storage');
  const paths = [dirname(parent), parent, cursor, ...parts];
  const request = [kind, ...paths.map((file) => Buffer.from(file).toString('base64'))].join('|');
  return request;
}

export async function checkWindowsLanePath(path: string, kind: 'directory' | 'file'): Promise<void> {
  await (active ??= start()).check(pathRequest(path, kind));
}

// Pi's branch pointer is synchronous. This path is not used for normal turn appends.
export function checkWindowsLaneBranch(path: string): void {
  const { exe, windows, args } = host();
  const result = execFileSync(exe, args, {
    input: pathRequest(path, 'file'), timeout: 15000, cwd: windows, windowsHide: true, encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  if (result.trim() !== 'OK') throw new Error('Windows session access is not private');
}
