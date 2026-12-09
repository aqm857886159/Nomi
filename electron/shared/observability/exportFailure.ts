import { projectDomainProblem, type NomiProblemIdentity } from './errorTaxonomy'

/** 导出失败 → 闭合四分类（原文、路径、文件名一个字都不进事件）。 */
export function classifyExportFailure(error: unknown): NomiProblemIdentity {
  const code = error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : ''
  const detail = error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error ?? '')
  const text = `${code} ${detail}`
  if (/asset_unreadable|assetUnreadable|missing_output|inputMissing|inputEmpty|clip_unavailable|ENOENT|no such file|media.*missing|无法读取素材|找不到素材/i.test(text)) {
    return projectDomainProblem('export', 'media')
  }
  if (/ENOSPC|EACCES|EPERM|EROFS|outside_project|disk full|no space left|permission denied|磁盘空间|权限不足/i.test(text)) {
    return projectDomainProblem('export', 'filesystem')
  }
  if (/ffmpeg|filtergraph|codec|probe_unavailable|mp4NotProduced|mp4Empty|transcode|mux|exit code|转码失败/i.test(text)) {
    return projectDomainProblem('export', 'encoding')
  }
  return projectDomainProblem('export', 'unknown')
}
