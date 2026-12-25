import React from 'react'
import type { Editor } from '@tiptap/react'
import { createRewriteController, type RewriteController, type RewriteControllerOptions, type RewriteHost } from './rewriteController'
import { rewriteDocumentIdentity, setRewriteDocumentIdentityTransaction, type RewriteSession } from './rewriteSession'
import { useOpenProjectId } from '../../project/useOpenProjectId'

function editorRewriteHost(editor: Editor): RewriteHost {
  return {
    get state() {
      return editor.state
    },
    dispatch: (transaction) => editor.view.dispatch(transaction),
    subscribe: (listener) => {
      editor.on('transaction', listener)
      return () => {
        editor.off('transaction', listener)
      }
    },
  }
}

export type AiRewrite = {
  controller: RewriteController | null
  session: RewriteSession | null
}

const NOOP = (): void => undefined

/** 控制器用的回调从 ref 现取。写在组件外面：写在里面会连那次渲染手上的上一个控制器一起拿住，换一篇就多攒一个旧编辑器。 */
const latestOptions = (ref: React.RefObject<RewriteControllerOptions>): RewriteControllerOptions => ({
  onDiscarded: (reason) => ref.current.onDiscarded?.(reason),
})

/** 创作编辑器的 AI 编辑：一个编辑器一个控制器，会话状态读自编辑器自己的插件状态（唯一 owner）。 */
export function useAiRewrite(host: Editor | null, documentId: string | null, options: RewriteControllerOptions = {}): AiRewrite {
  // 文稿与画布都可能复用编辑器且正文相同。即使没有内容事务，切换项目、文稿或节点也要作废旧会话。
  const projectId = useOpenProjectId()
  const identity = documentId === null ? null : rewriteDocumentIdentity(projectId, documentId)
  React.useLayoutEffect(() => {
    if (host && !host.isDestroyed) host.view.dispatch(setRewriteDocumentIdentityTransaction(host.state, identity))
  }, [host, identity])
  const editor = documentId === null ? null : host
  const [controller, setController] = React.useState<RewriteController | null>(null)
  // 回调放进 ref：换回调不重建控制器（重建 = 丢掉进行中的会话）。
  const optionsRef = React.useRef(options)
  optionsRef.current = options
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) {
      setController(null)
      return undefined
    }
    const created = createRewriteController(editorRewriteHost(editor), latestOptions(optionsRef))
    setController(created)
    return () => {
      created.dispose()
      setController(null)
    }
  }, [editor])
  const subscribe = React.useCallback(
    (listener: () => void) => (controller ? controller.subscribe(listener) : NOOP),
    [controller],
  )
  const getSnapshot = React.useCallback(() => (controller ? controller.session() : null), [controller])
  const session = React.useSyncExternalStore(subscribe, getSnapshot, () => null)
  return { controller, session }
}
