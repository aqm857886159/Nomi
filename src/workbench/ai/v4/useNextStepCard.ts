// 下一步卡的接线：问 agentPanelV4EmptyState「现在该做哪一步」，配上字和图，点下去直接做。
// 本机能做的（剪成一条、看片）不过模型；拆镜头走「拆整篇」那个发射口；其余把那句话直接发出去。
// 他框里已经打了的字跟着一起发：先写回草稿再发，发不出去时两样都还在框里。
// 出图出视频照旧由发出去之后的确认卡把关；他选了「直接生成」时不会再问，所以那颗钮上先写约价（和确认卡同一个问价口）。
import React from 'react'
import { useTranslation } from 'react-i18next'
import { documentPlainText } from '../../../../electron/shared/document/documentContent'
import { LANE_COMPOSER_CONTEXT_LIMITS } from '../../../../electron/shared/agentLane/laneDesktopContracts'
import type { AssetRef } from '../../assets/assetTypes'
import { actionWithPrice, priceOrUnknown, priceTotalsForDisplay, priceTotalsText, sendCostUnknownPill } from '../../generationCanvas/spend/sendCostFormat'
import { useSendCostUnit } from '../../generationCanvas/spend/sendCostUnitStore'
import { useNodesPricePreview } from '../../generationCanvas/spend/useNodePricePreview'
import { readStoryboardRestCost } from '../../creation/storyboard/exec/storyboardReceiptCosts'
import { useAssetPool } from '../../assets/useAssetPool'
import { useProjectStep } from './useProjectStep'
import { NEXT_STEPS, type NextStep, type ShotCell } from './agentPanelV4EmptyState'
import type { NextStepCardProps, NextStepThumb } from './AgentPanelV4NextStep'
import { laneClient } from '../lane/laneClient'
import { useWorkbenchStore } from '../../workbenchStore'

const THUMB_ROOM = 6

function thumbRow(all: readonly NextStepThumb[]): Pick<NextStepCardProps, 'thumbs' | 'more'> {
  const shown = all.length > THUMB_ROOM ? all.slice(0, THUMB_ROOM - 1) : all
  return { thumbs: shown, ...(all.length > shown.length ? { more: all.length - shown.length } : {}) }
}

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

const conversationAddress = (): string => JSON.stringify(laneClient.conversation())

export function useNextStepCard(input: Readonly<{
  projectId: string | null
  send: (text: string) => Promise<boolean>
  addAsset: (asset: AssetRef) => Promise<{ url: string } | null>
  attachedCount: number
  hasTextModel: boolean | null | undefined
  blindModel: boolean
  switchModel: () => void
  /** 有别的事占着这个位置（确认卡、提问、助手在跑、排队、报错、随包片子那段对话）。 */
  blocked: boolean
  refuse: (message: string) => void
  /** 他选了「直接生成」：发出去就开跑。 */
  directSpend: boolean
}>): { card: NextStepCardProps | null; dismiss: () => void } {
  const { t, i18n } = useTranslation()
  const [unit] = useSendCostUnit()
  const { projectId, send, addAsset, attachedCount, hasTextModel, blindModel, switchModel, blocked, refuse, directSpend } = input
  const { projectAssets } = useAssetPool(projectId)
  const images = React.useMemo(() => projectAssets.filter((asset) => asset.kind === 'image'), [projectAssets])
  const script = useWorkbenchStore((state) => state.workbenchDocuments.find((item) => item.id === state.activeDocumentId)?.contentJson)
  const scriptText = React.useMemo(() => (script ? documentPlainText(script).trim() : ''), [script])
  const splitLauncher = useWorkbenchStore((state) => state.storyboardPlannerLauncher)
  const { glance, step, cut, watch } = useProjectStep({ images: images.length, script: scriptText !== '' })
  // 「直接生成」档下「拍完」点下去就花钱：有分镜按整批卡那份问价（镜头没上画布也问得出），散在画布上的按节点问。
  const shooting = directSpend && step === 'finish'
  const design = useWorkbenchStore((state) => (shooting && glance.designId
    ? Object.values(state.storyboardDesignsByDocumentId).flat().find((item) => item.id === glance.designId) : undefined))
  const spending = React.useMemo(
    () => (shooting && !glance.designId ? glance.shots.flatMap((shot) => (!shot.done && shot.nodeId ? [shot.nodeId] : [])) : []),
    [shooting, glance.designId, glance.shots],
  )
  const priced = useNodesPricePreview(spending).items
  const asking = design ? `${unit}:${i18n.language}:${glance.shots.filter((shot) => !shot.done).map((shot) => shot.number).join()}:${JSON.stringify(design.plan)}` : null
  const [planPrice, setPlanPrice] = React.useState<Readonly<{ asked: string; text: string }>>()
  React.useEffect(() => {
    if (!asking || !glance.designId) return
    let live = true
    void readStoryboardRestCost(glance.designId).catch(() => sendCostUnknownPill(t))
      .then((text) => { if (live) setPlanPrice({ asked: asking, text }) })
    return () => { live = false }
  }, [asking, glance.designId, t])
  const finishPrice = asking
    ? (planPrice?.asked === asking ? planPrice.text : null)
    : spending.length && priced ? priceOrUnknown(priceTotalsText(priceTotalsForDisplay(priced), i18n.language, unit, t), t) : null
  /** 价还没问回来，花钱的那颗钮先点不动。 */
  const waitingPrice = asking ? planPrice?.asked !== asking : spending.length > 0 && !priced
  const [dismissed, setDismissed] = React.useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = React.useState(false)
  const running = React.useRef(false)
  const attaching = images.slice(0, Math.max(0, LANE_COMPOSER_CONTEXT_LIMITS.maxAttachments - attachedCount))
  // 拍好几镜也进 key：发出去后这张卡收起；拍成一部分、坏了几镜，是新的一步，还得出来。一镜没成则不再冒。
  const key = step ? `${projectId}:${step}:${glance.designId ?? ''}:${step === 'write' ? images.length : `${glance.shots.filter((shot) => shot.done).length}/${glance.shots.length}`}` : null
  const dismiss = React.useCallback(() => {
    if (key) setDismissed((known) => new Set(known).add(key))
  }, [key])

  /** 点一下只做一次；做成了这张卡就走，没做成它还在。 */
  const run = (action: () => Promise<boolean> | boolean): void => {
    if (running.current) return
    running.current = true
    setBusy(true)
    void Promise.resolve(action()).then((done) => { if (done) dismiss() }).finally(() => {
      running.current = false
      setBusy(false)
    })
  }
  const sendSentence = async (say: string, pictures: readonly AssetRef[]): Promise<boolean> => {
    const at = conversationAddress()
    const added = await Promise.all(pictures.map((asset) => addAsset(asset)))
    // 有一张没挂上（超限、读不出来，原因已经在错误条上）就不发；传的这一会儿他换了对话也不发。
    if (added.some((ready) => !ready) || conversationAddress() !== at) return false
    const state = useWorkbenchStore.getState()
    const typed = state.projectAgentDraft.trim()
    const text = typed ? `${say}\n${typed}` : say
    state.setProjectAgentDraft(text)
    return send(text)
  }

  if (!step || !key || blocked || dismissed.has(key)) return { card: null, dismiss }

  const { shots, storyboard } = glance
  const done = shots.filter((shot) => shot.done)
  // 直接生成档说的是拍：一镜都没拍过说「拍出来」，拍过几镜说「把还差的拍完」。
  const finish = NEXT_STEPS[!directSpend ? 'finish' : done.length ? 'shootRest' : 'shootAll']
  const sentence = (kind: 'flow' | 'finish'): string => {
    const missing = shots.filter((shot) => !shot.done)
    // 差得不多就一镜一镜点名；多了、或者有认不出号的，只说几镜。
    const ask = kind !== 'finish' ? t(NEXT_STEPS[kind].ask, { count: done.length })
      : missing.length <= 6 && missing.every((shot) => shot.number)
        ? t(finish.ask, { count: missing.length, numbers: missing.map((shot) => shot.number).join(t('agentPanelV4.listSeparator')) })
        : t(finish.say, { count: missing.length })
    return storyboard ? t('agentPanelV4.nextInStoryboard', { storyboard, sentence: ask }) : ask
  }
  const canTalk = hasTextModel !== false
  const gray = (kind: 'flow'): Pick<NextStepCardProps, 'secondary'> => (canTalk
    ? { secondary: { label: t(NEXT_STEPS[kind].say), onClick: () => run(() => sendSentence(sentence(kind), [])) } } : {})
  const shotThumb = (shot: ShotCell): NextStepThumb => ({ image: shot.image, ...(shot.number ? { label: shot.number } : {}) })

  const cards: Record<NextStep, () => NextStepCardProps | null> = {
    write: () => (!canTalk || attaching.length === 0 ? null : {
      step: 'write',
      ...thumbRow(attaching.map((asset) => ({ image: asset.renderUrl }))),
      primary: blindModel
        ? { label: t('agentPanelV4.nextSwitchModel'), onClick: switchModel }
        : {
          label: t(NEXT_STEPS.write.say, { count: attaching.length }),
          onClick: () => run(() => sendSentence(t(NEXT_STEPS.write.ask, { count: attaching.length }), attaching)),
        },
    }),
    split: () => (!canTalk || !splitLauncher ? null : {
      step: 'split',
      primary: { label: t('agentPanelV4.nextSplit'), onClick: () => run(() => { splitLauncher(scriptText); return true }) },
    }),
    finish: () => (!canTalk ? null : {
      step: 'finish',
      primary: {
        label: actionWithPrice(t(finish.say, { count: shots.length - done.length }), finishPrice),
        onClick: () => run(() => sendSentence(sentence('finish'), [])),
      },
    }),
    cut: () => ({
      step: 'cut',
      head: t('agentPanelV4.talkAllDone', { count: done.length }),
      ...thumbRow(done.map(shotThumb)),
      primary: { label: t('agentPanelV4.nextCut', { count: done.length }), onClick: () => run(() => cut(refuse)) },
      ...(done.length > 1 ? gray('flow') : {}),
    }),
    watch: () => ({
      step: 'watch',
      head: t('agentPanelV4.nextWatchHead', { count: shots.length, seconds: glance.seconds }),
      cover: { image: shots.find((shot) => shot.image)?.image ?? null, duration: clock(glance.seconds) },
      primary: { label: t('agentPanelV4.nextWatch'), onClick: () => run(watch) },
    }),
  }
  const card = cards[step]()
  return { card: card ? { ...card, busy: busy || waitingPrice } : null, dismiss }
}
