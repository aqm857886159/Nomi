// 规则 asset-write-without-space-check 的测试夹具

declare function captureAssetWriteContext(
  projectId: string,
  binding?: unknown,
  assertCurrent?: unknown,
  signal?: unknown,
  checkUpload?: unknown,
): Promise<{ checkUpload?: (...args: unknown[]) => void }>
declare function captureAgentAdmission(projectId: string): unknown
declare function assertAdmitted(projectId: string | null, ...args: unknown[]): void
declare function assertNativeImportAdmitted(input: unknown): Promise<void>
declare function writeAsset(...args: unknown[]): Promise<unknown>
declare function copyAssetFile(...args: unknown[]): Promise<unknown>
declare function storeAssetBytes(...args: unknown[]): Promise<unknown>

export async function badRemoteImport(projectId: string, assistant: boolean, bytes: Buffer, saved: boolean) {
  // ruleid: asset-write-without-space-check
  const context = await captureAssetWriteContext(projectId, undefined, undefined, undefined, assistant ? captureAgentAdmission(projectId) : undefined)
  if (saved) {
    if (assistant) assertAdmitted(null, 'a.png', 'image/png', 10, 'agent-composer')
    return null
  }
  context.checkUpload?.('a.png', 'image/png', bytes.length, bytes)
  // ruleid: asset-write-without-space-check
  return storeAssetBytes(projectId, bytes, 'a.png', 'image/png', {}, null, context)
}

export async function badUncheckedWrite(projectId: string, bytes: Buffer) {
  const context = await captureAssetWriteContext(projectId)
  // ruleid: asset-write-without-space-check
  return writeAsset(projectId, bytes, 'demo.png', 'image/png', {}, context)
}

export async function goodCheckedImport(projectId: string, bytes: Buffer) {
  const context = await captureAssetWriteContext(projectId)
  assertAdmitted(projectId, 'a.png', 'image/png', bytes.length, 'project-storage', bytes)
  // ok: asset-write-without-space-check
  return writeAsset(projectId, bytes, 'a.png', 'image/png', {}, context)
}

export async function goodNativeCheckedCopy(projectId: string, sourcePath: string) {
  const context = await captureAssetWriteContext(projectId)
  await assertNativeImportAdmitted({ projectId, sourcePath })
  // ok: asset-write-without-space-check
  return copyAssetFile(projectId, sourcePath, 'a.mp4', 'video/mp4', {}, null, context)
}
