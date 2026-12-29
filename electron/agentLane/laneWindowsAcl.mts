// Windows grants access through the project ACL. chmod cannot narrow that ACL,
// and setting a writable mode could clear an existing read-only attribute.
import { chmod, type FileHandle } from 'node:fs/promises';
import { ignoreExpectedError } from '../shared/expectedError.js';

export async function applyLaneMode(target: string | FileHandle, mode: number): Promise<void> {
  if (process.platform === 'win32' && mode !== 0o400) return;
  try {
    // After staging an archive, also request the Windows read-only attribute.
    if (typeof target === 'string') await chmod(target, mode);
    else await target.chmod(mode);
  } catch (error) {
    // A writable removable volume may not support permissions. Actual I/O errors still propagate.
    ignoreExpectedError('lane-optional-permission-mode', error);
  }
}
