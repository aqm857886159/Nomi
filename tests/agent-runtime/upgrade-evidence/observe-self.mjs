// CI diagnostic only. Preload in the Node process that opens the synthetic project.
// No target PID argument, process enumeration, user names, ACL changes or profile access.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { isMainThread } from 'node:worker_threads'

const script = String.raw`
$ErrorActionPreference = 'Stop'
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Security.Principal;
public static class SelfProof {
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint id);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr value);
    [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int field, out int value, int size, out int used);
    static int Read(IntPtr token, int field) {
        int value, used;
        if (!GetTokenInformation(token, field, out value, 4, out used) || used != 4) throw new InvalidOperationException();
        return value;
    }
    public static int[] Get(uint parent) {
        IntPtr process = OpenProcess(0x1000, false, parent); // PROCESS_QUERY_LIMITED_INFORMATION
        if (process == IntPtr.Zero) throw new InvalidOperationException();
        IntPtr token = IntPtr.Zero;
        try {
            if (!OpenProcessToken(process, 8, out token)) throw new InvalidOperationException(); // TOKEN_QUERY
            using (var id = new WindowsIdentity(token)) {
                if (id.User == null || id.Owner == null || id.IsAnonymous) throw new InvalidOperationException();
                bool service = id.IsSystem || id.User.IsWellKnown(WellKnownSidType.LocalServiceSid)
                                           || id.User.IsWellKnown(WellKnownSidType.NetworkServiceSid);
                // TokenElevation, TokenElevationType, default owner matches token user, service identity.
                return new int[] { Read(token, 20), Read(token, 18), id.Owner.Equals(id.User) ? 1 : 0, id.IsSystem ? 1 : 0, service ? 1 : 0 };
            }
        } finally {
            if (token != IntPtr.Zero) CloseHandle(token);
            CloseHandle(process);
        }
    }
}
'@
$parent = [uint32]([Console]::In.ReadToEnd())
$facts = [SelfProof]::Get($parent)
[Console]::Write(($facts -join ','))
`

function observeSelf() {
  const { SystemRoot, TEMP, TMP, HOME, USERPROFILE } = process.env
  if (process.platform !== 'win32' || process.arch !== 'x64' || !process.versions.node.startsWith('24.') ||
      ![SystemRoot, TEMP, HOME].every(dir => /^[a-z]:[\\/]/i.test(dir || '')) ||
      TEMP !== TMP || HOME !== USERPROFILE || path.resolve(TEMP) === path.resolve(HOME)) {
    throw new Error('Windows x64 Node 24 with isolated TEMP and HOME required')
  }
  const sys = path.join(SystemRoot, 'System32')
  const ps = path.join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const raw = execFileSync(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    input: String(process.pid), cwd: TEMP, windowsHide: true, timeout: 15000, encoding: 'ascii',
    env: { SystemRoot, windir: SystemRoot, SystemDrive: SystemRoot.slice(0, 2), TEMP, TMP, HOME, USERPROFILE,
      PATH: [sys, SystemRoot].join(';'), ComSpec: path.join(sys, 'cmd.exe') },
    stdio: ['pipe', 'pipe', 'ignore'],
  }).trim()
  if (!/^[01],[123],[01],[01],[01]$/.test(raw)) throw new Error('Invalid token facts')
  const [flag, type, owner, system, service] = raw.split(',').map(Number)
  if ((type === 2 && !flag) || (type === 3 && flag)) throw new Error('Inconsistent token facts')
  return { kind: 'process-elevation', pid: process.pid, elevated: Boolean(flag),
    elevationType: ['', 'default', 'full', 'limited'][type],
    defaultOwnerIsUser: Boolean(owner), system: Boolean(system), service: Boolean(service) }
}

if (isMainThread) {
  let receipt
  try { receipt = observeSelf() }
  catch { throw new Error('Cannot attest the sending process token in this isolated run') }
  process.stdout.write(JSON.stringify(receipt) + '\n')
  if (receipt.service) throw new Error('The sending process is a service')
}
