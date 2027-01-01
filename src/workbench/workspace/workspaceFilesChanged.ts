// 项目文件夹里多了东西（渲染层自己导入的）。`useWorkspaceFiles` 每个实例各列一次目录，
// 不喊一声，别处刚放进来的图它看不见——素材面板拖进去三张，输入框上那张卡还以为一张没有。
const listeners = new Set<() => void>()

export function notifyWorkspaceFilesChanged(): void {
  for (const listener of listeners) listener()
}

export function onWorkspaceFilesChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
