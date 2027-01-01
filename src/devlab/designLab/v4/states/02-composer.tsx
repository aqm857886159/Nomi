// 设计实验室 · Agent 面板 v4 · **Composer 板**
//
// 这一组每一格只渲 **composer 本身**（或它的一个弹层），因为定稿 Composer 板画的就是它。
// 高度三格（① 初始一行 · ② 自动增长 · ③ 封顶滚动）刻意用**同一个组件、只换喂进去的文本**——
// 高度是 `useComposerHeight(panelHeight, mode)` 从内容 derive 的，不是三套写死的样式。
// 上限档位（≥800 → 40%、640–800 → 30%、<640 → 6 行）靠喂不同的 panelHeight 走到。
import React, { type JSX } from 'react'
import {
  AgentPanelV4Composer,
  V4ModelPopover,
  V4PermissionPopover,
} from '../../../../workbench/ai/v4/AgentPanelV4Composer'
import { PromptSuggestionList } from '../../../../workbench/assets/PromptSuggestionPanel'
import { fixedEditorOwner } from '../../fixedEditorOwner'
import type { ComposerMode, PermissionTier } from '../../../../workbench/ai/v4/agentPanelV4Types'
import { Piece, useV4Fixtures, useV4Locale } from '../agentPanelV4LabKit'
import { LANE_THINKING_LEVELS, type LaneThinking } from '../../../../../electron/shared/agentLane/laneContracts'
import { chatModelBrandIcon } from '../../../../config/modelFamilyIcons'
import { reasoningRow } from '../../../../workbench/ai/v4/agentPanelV4ModelRows'
import { useGenerationCanvasStore } from '../../../../workbench/generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../../../../workbench/generationCanvas/model/generationCanvasTypes'
import { mention, referencePictureUrl, type ReferencePicture } from '../../nodeComposerBar/referencePictures'
import type { LabState } from '../../labScreen'


function ComposerCell({
  mode = 'idle',
  permission = 'request',
  withChips = false,
  text,
  panelHeight = 620,
  focused = false,
  skillSelected = false,
  awaitingAnswer = false,
}: {
  mode?: ComposerMode
  permission?: PermissionTier
  withChips?: boolean
  text?: string
  panelHeight?: number
  focused?: boolean
  skillSelected?: boolean
  awaitingAnswer?: boolean
}): JSX.Element {
  const fx = useV4Fixtures()
  return (
    <Piece>
      <AgentPanelV4Composer
        panelHeight={panelHeight}
        mode={mode}
        permission={permission}
        focused={focused}
        skillSelected={skillSelected || withChips}
        awaitingAnswer={awaitingAnswer}
        chips={withChips ? [fx.chips.attachment, fx.chips.skill, fx.chips.clip] : undefined}
        draft={fixedEditorOwner(text ?? '')}
        draftReadOnly
      />
    </Piece>
  )
}

/**
 * 推理档位并进模型钮（AgentModelThinking 板，2026-12-05 方案 A）的边界格。
 * 取景宽度照真面板算：Piece 内边距 10 + 边框 1，composer = 面板宽 − 16——
 * 面板 340（1100 宽默认停靠，行宽 314）→ Piece 346；面板最窄 300（1060，行宽 274）→ Piece 306。
 */
const GPT6_LEVELS: LaneThinking['supportedLevels'] = ['low', 'medium', 'high', 'xhigh', 'max']
const PANEL_340 = 346
const PANEL_300 = 306

function ModelLevelCell({ modelLabel, modelKey, thinking, width, locale = 'zh-CN' }: {
  modelLabel: string
  modelKey: string
  thinking: LaneThinking
  width: number
  locale?: 'zh-CN' | 'en'
}): JSX.Element {
  const ready = useV4Locale(locale)
  const fx = useV4Fixtures()
  if (!ready) return <Piece width={width}><div /></Piece>
  return (
    <Piece width={width}>
      <AgentPanelV4Composer panelHeight={620} mode="idle" permission="request" draft={fixedEditorOwner('')} draftReadOnly context={fx.context}
        onPoint={() => undefined} onAddFile={() => undefined}
        modelLabel={modelLabel}
        modelIcon={chatModelBrandIcon({ label: modelLabel, modelKey })}
        thinking={thinking} />
    </Piece>
  )
}

/** 七档、能关的模型：菜单最长的那一种。下拉本身用实验室驱动点开看（ui.mjs goto design-lab），这一格钉住行本身。 */
function SevenLevelPopoverCell(): JSX.Element {
  const fx = useV4Fixtures()
  const reasoning = reasoningRow({ supportedLevels: LANE_THINKING_LEVELS, level: 'off', canTurnOff: true }, undefined, fx.t)
  const rows = reasoning ? [fx.modelRows[0]!, reasoning, ...fx.modelRows.filter(row => row.group === 'generation')] : fx.modelRows
  return <Piece><V4ModelPopover rows={rows} /></Piece>
}

/**
 * E1b：Agent 输入框的参考按钮（iconOnly 摆法：28px、图标 16 / 2，和附件、模型同一排）+ 句中引用显示「小图 + 名字」。
 * 名字从画布上出这张图的节点标题读（referenceNameKey），不是图1、图2。
 */
function ReferenceButtonCell(): JSX.Element {
  const [ready, setReady] = React.useState(false)
  React.useLayoutEffect(() => {
    const node = (name: ReferencePicture, index: number): GenerationCanvasNode => ({
      id: `e1b-${index}`, kind: 'image', categoryId: 'shots', title: name, prompt: '', position: { x: index * 200, y: 0 },
      size: { width: 120, height: 90 }, status: 'success', result: { id: `e1b-r-${index}`, type: 'image', url: referencePictureUrl(name), createdAt: 1 },
    } as GenerationCanvasNode)
    useGenerationCanvasStore.setState({ nodes: [node('女主肖像', 0), node('海边小镇', 1)], edges: [], selectedNodeIds: [] })
    setReady(true)
  }, [])
  const text = `${mention('女主肖像')} 走进 ${mention('海边小镇')}，镜头缓慢推近。`
  return ready ? (
    <Piece>
      <AgentPanelV4Composer panelHeight={620} mode="idle" permission="request" draft={fixedEditorOwner(text)} draftReadOnly onPoint={() => undefined} onAddFile={() => undefined} modelLabel="Claude" />
    </Piece>
  ) : <Piece><div /></Piece>
}

function CanvasSelectionCell({ blank = false, count = 3 }: { blank?: boolean; count?: number }): JSX.Element {
  const labels: readonly ReferencePicture[] = ['女主肖像', '海边小镇', '纸船', '树林', '海边傍晚', '海边清晨', '落叶']
  const [ids, setIds] = React.useState(() => Array.from({ length: count }, (_, i) => i))
  return (
    <Piece>
      <AgentPanelV4Composer draft={fixedEditorOwner('')} draftReadOnly chips={ids.map(i => ({
        id: `canvas-node:lab-${i}`, kind: 'node', label: blank ? '' : `镜 ${String(i + 1).padStart(2, '0')}`,
        cover: blank ? undefined : referencePictureUrl(labels[i % labels.length]!),
        onRemove: () => setIds(current => current.filter(id => id !== i)),
        onClearAll: () => setIds([]),
      }))} />
    </Piece>
  )
}

export const V4_COMPOSER_STATES: readonly LabState[] = [
  {
    id: 'v4-composer-canvas-blank-14',
    name: 'composer · 14 张空白卡折叠为一颗标签',
    source: 'AnnotateToAgent.board.json · agent.selection-chip',
    coverage: 'component-only',
    render: () => <CanvasSelectionCell blank count={14} />,
  },
  {
    id: 'v4-composer-canvas-thumbs-3',
    name: 'composer · 3 张有图卡仅显示缩略图',
    source: 'AnnotateToAgent.board.json · agent.selection-chip',
    coverage: 'component-only',
    render: () => <CanvasSelectionCell />,
  },
  {
    id: 'v4-composer-canvas-stack-14',
    name: 'composer · 14 张有图卡叠放预览，展开查看镜号',
    source: 'AnnotateToAgent.board.json · agent.selection-chip',
    coverage: 'component-only',
    render: () => <CanvasSelectionCell count={14} />,
  },
  {
    id: 'v4-composer-idle',
    name: 'composer · 空闲（一行）',
    source: '2026-09-06-agent-panel-v4.md · Composer 板',
    coverage: 'component-only',
    render: () => <ComposerCell focused />,
  },
  {
    id: 'v4-composer-awaiting-answer',
    name: 'composer · 上面有问题待答（降一档：淡 + 换占位，仍可用）',
    source: '2026-09-21 拍板：有问题待答时下方 composer 降一档',
    coverage: 'component-only',
    render: () => <ComposerCell awaitingAnswer />,
  },
  {
    id: 'v4-composer-running',
    name: 'composer · 运行中（■ 停止 + 排队占位）',
    source: '2026-09-06-agent-panel-v4.md · Composer 板',
    coverage: 'component-only',
    render: () => <ComposerCell mode="running" />,
  },
  {
    id: 'v4-composer-reference',
    name: 'composer · 带引用（附件 / 技能 / 片段三种 chip）',
    source: '2026-09-06-agent-panel-v4.md · Composer 板',
    coverage: 'component-only',
    render: () => {
      const Cell = (): JSX.Element => {
        const fx = useV4Fixtures()
        return <ComposerCell mode="reference" withChips text={fx.t('agentPanelV4.fixtureRestylePrompt')} />
      }
      return <Cell />
    },
  },
  {
    id: 'v4-composer-reference-button',
    name: 'composer · 参考按钮（E1b：iconOnly 28px，引用显示小图 + 名字）',
    source: 'docs/design/boards/2026-10-18/ComposerB3.board.json · host.agent-input-ref-button',
    coverage: 'component-only',
    render: () => <ReferenceButtonCell />,
  },
  {
    id: 'v4-composer-model-popover',
    name: 'composer · 模型弹层（对话 + 推理 ｜ 图片/视频两类默认 + 单价）',
    source: '2026-09-06-agent-panel-v4.md · Composer 板',
    coverage: 'component-only',
    render: () => {
      const Cell = (): JSX.Element => {
        const fx = useV4Fixtures()
        return (
          <Piece>
            <V4ModelPopover rows={fx.modelRows} />
          </Piece>
        )
      }
      return <Cell />
    },
  },
  {
    id: 'v4-composer-model-level',
    name: 'composer · 模型钮带档位「GPT-6.1 Sol · 高」（面板 340）',
    source: 'docs/design/boards/2026-12-05-agent-model-thinking · agent.composer.model-level',
    coverage: 'component-only',
    render: () => <ModelLevelCell modelLabel="GPT-6.1 Sol" modelKey="gpt-6.1-sol" thinking={{ supportedLevels: GPT6_LEVELS, level: 'high', canTurnOff: false }} width={PANEL_340} />,
  },
  {
    id: 'v4-composer-model-level-en',
    name: 'composer · 模型钮带档位 · 英文默认档「GPT-6.1 Sol · Med」（面板 340，钮上短档名）',
    source: 'docs/design/boards/2026-12-05-agent-model-thinking · agent.composer.model-level',
    coverage: 'component-only',
    render: () => <ModelLevelCell locale="en" modelLabel="GPT-6.1 Sol" modelKey="gpt-6.1-sol" thinking={{ supportedLevels: GPT6_LEVELS, level: 'medium', canTurnOff: false }} width={PANEL_340} />,
  },
  {
    id: 'v4-composer-model-level-longest',
    name: 'composer · 最长名 + 最长档「Claude Sonnet 5.5 · 超高」（面板 340）：放不下全名就不写家族名，读作「Sonnet 5.5 · 超高」',
    source: 'docs/design/boards/2026-12-05-agent-model-thinking · 边界表',
    coverage: 'component-only',
    render: () => <ModelLevelCell modelLabel="Claude Sonnet 5.5" modelKey="claude-sonnet-5-5" thinking={{ supportedLevels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], level: 'xhigh', canTurnOff: true }} width={PANEL_340} />,
  },
  {
    id: 'v4-composer-model-level-longest-en',
    name: 'composer · 最长名 + 最长档 · 英文「Claude Sonnet 5.5 · XHigh」（面板 340）：读作「Sonnet 5.5 · XHigh」，不留残字「C」',
    source: 'docs/design/boards/2026-12-05-agent-model-thinking · 边界表',
    coverage: 'component-only',
    render: () => <ModelLevelCell locale="en" modelLabel="Claude Sonnet 5.5" modelKey="claude-sonnet-5-5" thinking={{ supportedLevels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], level: 'xhigh', canTurnOff: true }} width={PANEL_340} />,
  },
  {
    id: 'v4-composer-model-unsupported',
    name: 'composer · 不支持档位的模型「DeepSeek V4 Pro」：不带档、不留灰钮（面板 340）',
    source: 'docs/design/boards/2026-12-05-agent-model-thinking · 边界表',
    coverage: 'component-only',
    render: () => <ModelLevelCell modelLabel="DeepSeek V4 Pro" modelKey="deepseek-v4-pro" thinking={{ supportedLevels: ['off'], level: 'off', canTurnOff: true }} width={PANEL_340} />,
  },
  {
    id: 'v4-composer-model-narrow',
    name: 'composer · 最窄面板 300「GPT-6.1 Terra 超高」：去「·」、放不下全名就不写家族名',
    source: 'docs/design/boards/2026-12-05-agent-model-thinking · 边界表',
    coverage: 'component-only',
    render: () => <ModelLevelCell modelLabel="GPT-6.1 Terra" modelKey="gpt-6.1-terra" thinking={{ supportedLevels: GPT6_LEVELS, level: 'xhigh', canTurnOff: false }} width={PANEL_300} />,
  },
  {
    id: 'v4-composer-model-narrow-en',
    name: 'composer · 最窄面板 300 · 英文「GPT-6.1 Terra XHigh」',
    source: 'docs/design/boards/2026-12-05-agent-model-thinking · 边界表',
    coverage: 'component-only',
    render: () => <ModelLevelCell locale="en" modelLabel="GPT-6.1 Terra" modelKey="gpt-6.1-terra" thinking={{ supportedLevels: GPT6_LEVELS, level: 'xhigh', canTurnOff: false }} width={PANEL_300} />,
  },
  {
    id: 'v4-composer-model-popover-seven',
    name: 'composer · 模型弹层 · 七档能关的模型（推理行当前「关闭」）',
    source: 'docs/design/boards/2026-12-05-agent-model-thinking · 边界表',
    coverage: 'component-only',
    render: () => <SevenLevelPopoverCell />,
  },
  {
    id: 'v4-composer-skill-popover',
    name: 'composer · / 浮层（技能与提示词）',
    source: '2026-09-06-agent-panel-v4.md · Composer 板',
    coverage: 'component-only',
    render: () => {
      const Cell = (): JSX.Element => {
        const fx = useV4Fixtures()
        return (
          <Piece>
            <PromptSuggestionList host="agent" rows={fx.commandRows} onSelect={() => {}} />
          </Piece>
        )
      }
      return <Cell />
    },
  },
  {
    id: 'v4-composer-permission-popover',
    name: 'composer · 权限菜单（一行一档，点一下就切）',
    source: '2026-12-27-cheap-first · 图 14 / 16',
    coverage: 'component-only',
    render: () => (
      <Piece>
        <V4PermissionPopover permission="request" />
      </Piece>
    ),
  },
  {
    id: 'v4-composer-permission-request',
    name: 'composer · 权限「请求批准」（request · 默认）',
    source: '2026-10-12 用户：挡位改两档',
    coverage: 'component-only',
    render: () => <ComposerCell permission="request" />,
  },
  {
    id: 'v4-composer-permission-direct',
    name: 'composer · 权限「直接生成」（direct · 带刹车）',
    source: '2026-10-12 用户：挡位改两档',
    coverage: 'component-only',
    render: () => <ComposerCell permission="direct" />,
  },
  {
    id: 'v4-composer-height-one-line',
    name: '高度① 初始一行（面板 620 → 86px）',
    source: '2026-09-06-agent-panel-v4.md · Composer 板',
    coverage: 'component-only',
    render: () => <ComposerCell panelHeight={620} />,
  },
  {
    id: 'v4-composer-height-grow',
    name: '高度② 逐行长（四行，工具条贴底不动）',
    source: '2026-09-06-agent-panel-v4.md · Composer 板',
    coverage: 'component-only',
    render: () => {
      const Cell = (): JSX.Element => {
        const fx = useV4Fixtures()
        return <ComposerCell focused panelHeight={620} text={fx.t('agentPanelV4.fixtureMultilinePrompt')} />
      }
      return <Cell />
    },
  },
  {
    id: 'v4-composer-height-capped',
    name: '高度③ 封顶（面板 620 → 6 行上限，内部滚动）',
    source: '2026-09-06-agent-panel-v4.md · Composer 板',
    coverage: 'component-only',
    render: () => {
      const Cell = (): JSX.Element => {
        const fx = useV4Fixtures()
        return <ComposerCell focused panelHeight={620} text={fx.t('agentPanelV4.fixtureLongPrompt')} />
      }
      return <Cell />
    },
  },
  {
    id: 'v4-composer-height-tall-panel',
    name: '高度上限 · 面板 900（同一段文本不再被截断）',
    source: '2026-09-06-agent-panel-v4.md · Composer 板',
    coverage: 'component-only',
    render: () => {
      const Cell = (): JSX.Element => {
        const fx = useV4Fixtures()
        return <ComposerCell focused panelHeight={900} text={fx.t('agentPanelV4.fixtureLongPrompt')} />
      }
      return <Cell />
    },
  },
  {
    id: 'v4-composer-dock',
    name: '收起坞里的 composer（上限 6 行，压在画面上）',
    source: '2026-09-06-agent-panel-v4.md · Collapsed 板',
    coverage: 'component-only',
    render: () => {
      const Cell = (): JSX.Element => {
        const fx = useV4Fixtures()
        return (
          <Piece width={560}>
            <AgentPanelV4Composer
              panelHeight={860}
              dock
              mode="running"
              chips={[fx.chips.clip]}
              draft={fixedEditorOwner<string>(fx.t('agentPanelV4.fixtureUserTrim'))}
              draftReadOnly
            />
          </Piece>
        )
      }
      return <Cell />
    },
  },
]
