import type { TFunction } from 'i18next'
import i18n from '../../i18n'
import { hasLostText } from '../../../electron/shared/canvas/canvasLogDamage'
import { useToastStore } from '../../ui/toast'
import { viewNodeInCanvas } from '../generation/list/generationListSource'
import { nodeNamesInOrder } from '../generation/list/nodeFallbackName'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'

// 0.25.0 / 0.25.1 把卡上的电话、邮箱、网址换成了 «redacted»，找不回来。他不知道有字被换过，带着它去生成就白花钱，
// 所以打开项目时说一句，直到补完为止。0.30.0 起整个文件连同 studio.lostText* 文案一起删。

const NAMES_SHOWN = 3
const NAME_CHARS = 20

const lostByNode = new WeakMap<GenerationCanvasNode, boolean>()
/** 只看他在卡上改得到的字：别处的占位字他补不了，说了就永远消不掉。 */
function lostText(node: GenerationCanvasNode): boolean {
  const known = lostByNode.get(node)
  if (known !== undefined) return known
  const lost = hasLostText([node.title, node.prompt, node.contentJson])
  lostByNode.set(node, lost)
  return lost
}

function shorten(name: string): string {
  const chars = Array.from(name)
  return chars.length > NAME_CHARS ? `${chars.slice(0, NAME_CHARS).join('')}…` : name
}

let openings = 0

/** 打开项目后调一次：有卡还没补就提醒，张数和名字跟着画布走，全补完或离开项目自己消失；关掉后这次打开不再说。 */
export function announceLostText(projectId: string, t: TFunction = i18n.t.bind(i18n) as TFunction): void {
  const occurrence = String(++openings)
  let shown: GenerationCanvasNode[] = []
  let visited = ''

  const lostCards = (): GenerationCanvasNode[] => {
    const canvas = useGenerationCanvasStore.getState()
    return canvas.projectId === projectId ? canvas.nodes.filter(lostText) : []
  }

  const showNext = (): void => {
    const { nodes } = useGenerationCanvasStore.getState()
    const from = nodes.findIndex((node) => node.id === visited) + 1
    const next = [...nodes.slice(from), ...nodes.slice(0, from)].find(lostText)
    if (!next) return
    visited = next.id
    useWorkbenchStore.getState().setWorkspaceMode('generation')
    viewNodeInCanvas(next.id)
  }

  const show = (): void => {
    shown = lostCards()
    if (!shown.length) return
    const { nodes } = useGenerationCanvasStore.getState()
    const names = nodeNamesInOrder(nodes).filter((_, index) => lostText(nodes[index]!)).slice(0, NAMES_SHOWN).map(shorten)
    const list = names.join(t('studio.lostTextNameSeparator'))
    useToastStore.getState().push({
      id: `project-lost-text:${projectId}`,
      message: t('studio.lostText', { count: shown.length, names: shown.length > NAMES_SHOWN ? t('studio.lostTextNamesMore', { names: list }) : list }),
      reason: 'project-lost-text',
      occurrence,
      type: 'warning',
      ttl: false,
      dismissible: true,
      actionLabel: t('studio.lostTextNext'),
      onAction: showNext,
      keepOpenOnAction: true,
      validWhile: {
        isValid: () => lostCards().length > 0,
        subscribe: (recheck) => useGenerationCanvasStore.subscribe((state, previous) => {
          if (state.nodes === previous.nodes && state.projectId === previous.projectId) return
          const now = lostCards()
          if (now.length === shown.length && now.every((node, index) => node === shown[index])) return
          if (now.length) show()
          else recheck()
        }),
      },
    })
  }

  show()
}
