import { useCallback, useSyncExternalStore } from 'react'
import type { DesktopAssetDto } from '../../desktop/bridge'
import type { ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { hostedAssetUrl } from '../api/assetUploadApi'
import { buildWorkspaceFileUrl } from '../explorer/workspaceFileDrag'

// 只认本次项目打开期间的真实入库警告。同一文件在片库、画布或弹窗里共用一条，不广播给整个素材格。
const notices = new Map<string, { message: string; clear: () => void }>()
const listeners = new Map<string, Set<() => void>>()
const notify = (url: string) => listeners.get(url)?.forEach(listener => listener())

export function rememberImportNotice(receipt: DesktopAssetDto, project: ProjectExecutionContext): void {
  const { projectId, data, warning } = receipt
  if (!projectId || !data || projectId !== project.binding.projectId || project.signal.aborted) return
  const url = hostedAssetUrl(receipt) || (typeof data.relativePath === 'string' && data.relativePath
    ? buildWorkspaceFileUrl(projectId, data.relativePath) : '')
  if (!url) return
  notices.get(url)?.clear()
  if (!warning) return
  const clear = () => {
    project.signal.removeEventListener('abort', clear)
    notices.delete(url)
    notify(url)
  }
  notices.set(url, { message: warning, clear })
  project.signal.addEventListener('abort', clear, { once: true })
  notify(url)
}

export function useImportNotice(url: string): string | undefined {
  const subscribe = useCallback((listener: () => void) => {
    const group = listeners.get(url) ?? new Set<() => void>()
    group.add(listener)
    listeners.set(url, group)
    return () => {
      group.delete(listener)
      if (!group.size) listeners.delete(url)
    }
  }, [url])
  return useSyncExternalStore(subscribe, () => notices.get(url)?.message, () => undefined)
}
