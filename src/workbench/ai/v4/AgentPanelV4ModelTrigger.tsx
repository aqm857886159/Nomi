// Agent 输入栏 · 模型钮（2026-12-05 用户拍板方案 A，决定 D-1205-reasoning-in-model-button）。
//
// 推理档位是模型的一个属性，不是另一个功能：钮上读作「模型名 · 档」（GPT-6.1 Sol · 高），
// 改档位在同一个模型菜单里「推理」那一行。此前它旁边还有一颗单独的推理钮 + 分隔线——
// 1100 宽停靠（行宽 ≈310）时那颗钮把模型名挤成「GPT…」，四个 GPT-6 一个都分不出来，英文整排还溢出 6px
// （量具：Nomi-coord/tmp/design-reasoning/derivation.md §1）。
//
// 三条规矩，都是「看得见的就是真的」：
//   · 档位只在模型真有档可选（supportedLevels 多于一项）、且此刻不是「关」时才出；不支持的模型不留灰钮，名字拿回那块地方。
//   · 家族名要么写全、要么整个不写：放不下全名就留图标加型号（✦ 4 Neon、6.1 Sol），图标已经说了是哪家；仍放不下时末尾省略，档位不省略。
//     1440 的屏幕打开时间轴，这一栏正好最窄。从前家族名断在中间，读成「Ge… 4 Neon」，没人认得（12-27 改）。
//   · 容器 ≤303（工具行多了用量圈）时去掉「·」，只留档名，把那几像素还给名字；品牌标保留（去掉家族名时靠它认品牌）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { LaneThinking } from '../../../../electron/shared/agentLane/laneContracts'
import { NomiIdentityIcon, type NomiIdentityIconSource } from '../../../design'
import { IconChevronDown } from './AgentPanelV4Icons'
import { V4Row } from './AgentPanelV4Row'
import { THINKING_SHORT_KEYS, compactModelLabel, fullNameFits, modelWithoutFamily, nameRoom, visibleThinkingLevel } from './agentPanelV4ModelLabel'

/**
 * 模型钮最宽多少（面板拉宽时才碰得到）。12-05 设计实验室按钮上字体量：最长是「Claude Sonnet 5.5 · XHigh」约 169.8；
 * 2026-12-13 M1 加上 16px 品牌标 + 间距，宽面板上限扩到 196。
 */
const MODEL_TRIGGER_MAX_WIDTH = 196

let rulerContext: CanvasRenderingContext2D | null | undefined
/** 按钮上那种字的尺子（画布量字，字体取自按钮本身）。 */
function captionRuler(element: HTMLElement): (text: string) => number {
  rulerContext ??= document.createElement('canvas').getContext('2d')
  const context = rulerContext
  if (!context) return () => 0
  const style = getComputedStyle(element)
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  return (text) => {
    context.font = font
    return context.measureText(text).width
  }
}

export function V4ModelTrigger({
  modelLabel,
  modelIcon,
  thinking,
  open,
  onToggle,
}: {
  modelLabel?: string
  modelIcon?: NomiIdentityIconSource
  thinking?: LaneThinking
  open: boolean
  onToggle?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const name = modelLabel ? compactModelLabel(modelLabel) : t('agentPanelV4.model')
  const level = visibleThinkingLevel(thinking)
  const levelText = level ? t(THINKING_SHORT_KEYS[level]) : undefined
  // 读屏和悬停都读完整名字：钮里可能没写家族名。
  const fullLabel = modelLabel ? (levelText ? `${modelLabel} · ${levelText}` : modelLabel) : undefined
  const nameRef = React.useRef<HTMLSpanElement>(null)
  const [fits, setFits] = React.useState(true)
  // 没有图标时没人说是哪家，家族名留着。
  const shownName = fits || !modelIcon ? name : modelWithoutFamily(name)
  // 钮、名字、空档任一变宽变窄都重判；换模型或只换档时在 layout effect 里先判一次，上屏前就定好，不先闪一个残字。
  React.useLayoutEffect(() => {
    const label = nameRef.current
    // 只在真浏览器里量（测试渲染器给的不是 DOM 节点）；量不了就照写全名。
    if (typeof ResizeObserver === 'undefined' || typeof Element === 'undefined' || !(label instanceof Element)) return undefined
    const button = label.closest<HTMLElement>('[data-v4-control="model"]')
    // 同一排里推开的空档（AgentPanelV4Composer 底排的 flex-1 spacer）。按 DOM 找、不传 ref：它排在钮后面，
    // 这一刻它的 ref 还没挂上（React 先跑前面兄弟的 layout effect），而 DOM 节点已经在了。
    const spare = button?.parentElement?.querySelector<HTMLElement>(':scope > [data-v4-composer-spare]')
    if (!button || !spare) return undefined
    const width = (element: Element): number => element.getBoundingClientRect().width
    const decide = (): void => {
      const room = nameRoom({ name: width(label), spare: width(spare), button: width(button) }, MODEL_TRIGGER_MAX_WIDTH)
      setFits(fullNameFits(name, room, captionRuler(button)))
    }
    decide()
    const observer = new ResizeObserver(decide)
    for (const element of [label, button, spare]) observer.observe(element)
    return () => observer.disconnect()
  }, [name, levelText, modelIcon?.src])
  return (
    <V4Row as="button"
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      title={fullLabel}
      aria-label={fullLabel}
      style={{ maxWidth: MODEL_TRIGGER_MAX_WIDTH }}
      className="h-7 min-w-14 shrink gap-1 whitespace-nowrap rounded-nomi-sm px-1 text-caption text-nomi-ink-80 hover:bg-nomi-ink-05"
      data-v4-control="model"
      data-board="agent.composer.model-level"
      data-thinking-level={level}
    >
      {modelIcon ? <NomiIdentityIcon icon={modelIcon} size="sm" className="shrink-0" /> : null}
      <span ref={nameRef} className="min-w-0 truncate" data-v4-model-name={name}>{shownName}</span>
      {levelText ? (
        <span className="ml-0.5 shrink-0 text-nomi-ink-60" data-v4-model-level={level}>
          <span className="mr-1 [@container_(max-width:303px)]:hidden" aria-hidden="true">·</span>
          {levelText}
        </span>
      ) : null}
      <IconChevronDown size={14} className="shrink-0" />
    </V4Row>
  )
}
