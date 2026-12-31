import { userFailureText } from '../observability/userText'
import React from 'react'
import { fetchPromptLibrary, type LibraryPrompt } from '../api/promptLibraryApi'
import { useTranslation } from 'react-i18next'

type State = { items: LibraryPrompt[]; loading: boolean; loaded: boolean; failed: boolean; error: string | null }

// 模块级缓存:面板反复开关不重拉(主进程也有 1h 缓存,这层省 IPC 往返+解析)。
let cached: LibraryPrompt[] | null = null

/** 不在 React 里取库（一键派生要按效果 id 取正文）：命中同一份模块缓存，没有就拉一次。 */
export async function loadPromptLibraryItems(): Promise<LibraryPrompt[]> {
  if (cached) return cached
  cached = await fetchPromptLibrary()
  return cached
}

/** 提示词库数据:首次打开拉取,之后命中模块缓存;失败给可重试态。 */
export function usePromptLibrary(opened: boolean): State & { reload: () => void } {
  const { t } = useTranslation()
  const [state, setState] = React.useState<State>({ items: cached ?? [], loading: false, loaded: cached !== null, failed: false, error: null })

  const load = React.useCallback(
    (force: boolean) => {
      if (!force && cached) {
        // 已在内存里且屏上就是它：不再 setState（每次挂生成框都会走这里，白提交一次）。
        const items = cached
        setState((prev) => (prev.items === items && !prev.loading && prev.loaded && !prev.failed && !prev.error ? prev : { items, loading: false, loaded: true, failed: false, error: null }))
        return
      }
      setState((prev) => ({ ...prev, loading: true, failed: false, error: null }))
      fetchPromptLibrary()
        .then((items) => {
          cached = items
          setState({ items, loading: false, loaded: true, failed: false, error: items.length ? null : t('runtime.promptLibrary.empty') })
        })
        .catch((error: unknown) => {
          setState({
            items: cached ?? [],
            loading: false,
            loaded: true,
            failed: true,
            error: userFailureText('libraries.prompt.fetchFailed', error, 'libraries.prompt.fetchFailedHint'),
          })
        })
    },
    [t],
  )

  React.useEffect(() => {
    if (opened) load(false)
  }, [opened, load])

  return { ...state, reload: () => load(true) }
}
