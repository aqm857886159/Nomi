import React from 'react'
import { useTranslation } from 'react-i18next'
import { translateModelDisplayText } from '../../../../i18n/modelDisplayText'
import { notify } from '../../../../ui/notificationPolicy'
import { referenceSlotAccept } from '../../../generationCanvas/nodes/controls/archetypeMeta'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import type { ReferenceOwner, RefusedReference } from './shotReferencePlacement'
import { orderedReferenceUrls } from './shotReferenceSlots'

const WRONG_KIND_KEY = {
  image: 'storyboardEditor.row.slotAccepts.image',
  video: 'storyboardEditor.row.slotAccepts.video',
  audio: 'storyboardEditor.row.slotAccepts.audio',
} as const

export type ReferenceNotice = {
  message: string
  show: (message: string) => void
  /** 有格子、但这一格收不了或满了。 */
  showRefused: (refused: Exclude<RefusedReference, { status: 'no-slot' }>) => void
  clear: () => void
}

/** 参考条底下那一行话：图没放进去是因为什么。「+」、@、粘贴说的是同一句。 */
export function useReferenceNotice(): ReferenceNotice {
  const { t } = useTranslation()
  const [message, setMessage] = React.useState('')
  const identity = React.useId()
  return React.useMemo(() => {
    const show = (text: string): void => {
      notify({ identity: `storyboard-reference:${identity}`, reason: 'reference-input', level: 'inline', type: 'error', message: text, present: setMessage })
    }
    return {
      message,
      show,
      showRefused: (refused) => {
        const label = translateModelDisplayText(refused.slot.label)
        show(refused.status === 'full'
          ? t('storyboardEditor.row.slotFull', { label, max: refused.max })
          : t(WRONG_KIND_KEY[referenceSlotAccept(refused.slot.kind)], { label }))
      },
      clear: () => setMessage(''),
    }
  }, [identity, message, t])
}

/**
 * 改这一镜的参考都从这里写。为了放图换过去的方式，图全拿走了就换回原来那个（撤销一次，字、图、方式一起回去）；
 * 他自己选的方式不动，出过结果、正在出的也不动。
 */
export function useReferenceEdits(
  onUpdate: (edit: (latest: PlanShot) => ReferenceOwner & Partial<Pick<PlanShot, 'prompt' | 'promptSegments'>>) => PlanShot | null,
  canSwitchMode: boolean,
): typeof onUpdate {
  const switched = React.useRef<{ from: string | undefined; to: string } | null>(null)
  return (edit) => onUpdate((latest) => {
    const patch = edit(latest)
    if (patch.modeId) {
      if (patch.modeId !== latest.modeId) switched.current = { from: latest.modeId, to: patch.modeId }
      return patch
    }
    const back = switched.current
    const emptied = patch.referenceBindings && orderedReferenceUrls(patch.referenceBindings).length === 0
    if (!back || !emptied || !canSwitchMode || latest.modeId !== back.to) return patch
    switched.current = null
    return { ...patch, modeId: back.from }
  })
}
