// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MantineProvider } from '@mantine/core'
import type { ModelOption } from '../../../../config/models'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import type { PlanShotEdit } from '../../../generationCanvas/agent/storyboardPlanEdits'
import { DREAMINA_MULTIFRAME_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/dreaminaMultiframe'
import { FLUX_3_VIDEO_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/museFluxVideo'
import { KLING_4_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/kling4'
import {
  appendEmptyGeneratedFrame,
  hasOpeningGeneratedFrame,
  moveShotFrameById,
  removeShotFrameById,
  setOpeningGeneratedFrameEnabled,
  setShotEndpointChoice,
  setShotFrameTransitionPrompt,
  shotFrameTransitionPrompt,
  type ShotFrame,
} from '../../../../../electron/shared/storyboard/shotFrames'
import { resolveShotFrameDisplay, resolveTemporalFrameCapability } from '../../../../../electron/shared/storyboard/shotFrameResolver'
import { deriveShotRowExec } from '../exec/storyboardRowStatus'
import StoryboardShotRow from './StoryboardShotRow'
import ShotFrameStrip from './ShotFrameStrip'
import { StoryboardRowWidthContext } from './storyboardRowDensity'
import StoryboardSelectionToolbar from '../StoryboardSelectionToolbar'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('../../../../design/media', () => ({
  NomiImage: ({ src }: { src: string }) => React.createElement('img', { src, alt: '' }),
}))
vi.mock('../../../generationCanvas/nodes/DeferredNodeMedia', () => ({
  DeferredNodeVideo: ({ src }: { src: string }) => React.createElement('video', { src }),
}))
vi.mock('../../../assets/PromptEditor', () => ({
  default: ({ ariaLabel, owner }: { ariaLabel?: string; owner: { id: string; getSnapshot: () => string; write: (v: string) => void } }) =>
    React.createElement('textarea', {
      'data-mock-prompt-editor': owner.id,
      'aria-label': ariaLabel,
      defaultValue: owner.getSnapshot(),
      onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => owner.write(event.target.value),
    }),
}))

const MODELS: ModelOption[] = [
  { value: 'flux-3-video', label: 'FLUX 3 Video', vendor: 'apimart', modelKey: 'flux-3-video', kind: 'video', meta: { archetypeId: 'flux-3-video' } },
  { value: 'kling-v4', label: 'Kling 4', vendor: 'apimart', modelKey: 'kling-v4', kind: 'video', meta: { archetypeId: 'kling-v4' } },
  { value: 'nano-banana-2', label: 'Nano Banana 2', vendor: 'kie', modelKey: 'nano-banana-2', kind: 'image', meta: { archetypeId: 'nano-banana-2' } },
]

function makeFrames(count: number): ShotFrame[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `frame-${idx + 1}`,
    source: { kind: 'generate', prompt: `画面 ${idx + 1}` },
  }))
}

let container: HTMLDivElement | null = null
let root: Root | null = null

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
  }
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })
  }
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  if (root) {
    await act(async () => { root?.unmount() })
    root = null
  }
  container?.remove()
  container = null
})

describe('分镜多画面单框界面与状态解析', () => {
  it('按模型真实档案推导 0/1/2/5/5→2/20 画面展示与增删移/改首尾/过渡词写回', () => {
    const fluxCap = resolveTemporalFrameCapability(FLUX_3_VIDEO_ARCHETYPE)
    const klingCap = resolveTemporalFrameCapability(KLING_4_ARCHETYPE)
    const dreaminaCap = resolveTemporalFrameCapability(DREAMINA_MULTIFRAME_ARCHETYPE)
    expect(fluxCap).toMatchObject({ semantics: 'ordered', maxFrames: 10, supportsTransitions: false })
    expect(klingCap).toMatchObject({ semantics: 'endpoints', maxFrames: 2, supportsTransitions: false })
    expect(dreaminaCap).toMatchObject({ semantics: 'ordered-transitions', maxFrames: 20, supportsTransitions: true })

    // 5 → 2 默认取 #1 和 #5，中间 #2/#3/#4 标 excluded
    const fiveShot: PlanShot = {
      index: 4, shotId: 'shot-4', shotKind: 'video', durationSec: 5, anchorIds: [],
      modelKey: 'kling-v4', modeId: 'i2v', prompt: '怀表闪回', frames: makeFrames(5),
    }
    const downgraded = resolveShotFrameDisplay(fiveShot, klingCap)
    expect(downgraded.isDowngraded).toBe(true)
    expect(downgraded.canChangePair).toBe(true)
    expect(downgraded.isAtCapacity).toBe(true)
    expect(downgraded.items.map((item) => item.badge)).toEqual(['first', 'excluded', 'excluded', 'excluded', 'last'])

    // 更换首尾：先点 #4 再点 #2，按原序存为 [frame-2, frame-4]，#1/#3/#5 标 excluded
    const pairPatch = setShotEndpointChoice(fiveShot, { modelKey: 'kling-v4', modeId: 'i2v', frameIds: ['frame-4', 'frame-2'] })
    const customPairShot = { ...fiveShot, ...pairPatch }
    expect(customPairShot.endpointChoice?.frameIds).toEqual(['frame-2', 'frame-4'])
    expect(resolveShotFrameDisplay(customPairShot, klingCap).items.map((item) => item.badge))
      .toEqual(['excluded', 'first', 'excluded', 'last', 'excluded'])

    // 20 张对应 19 段相邻过渡，增删移保持规范写回
    const twentyShot: PlanShot = {
      index: 6, shotId: 'shot-6', shotKind: 'video', durationSec: 5, anchorIds: [],
      modelKey: 'dreamina-multiframe', modeId: 'multiframe', prompt: '梦境快切', frames: makeFrames(20),
    }
    const twentyDisplay = resolveShotFrameDisplay(twentyShot, dreaminaCap)
    expect(twentyDisplay.isAtCapacity).toBe(true)
    expect(twentyDisplay.supportsTransitions).toBe(true)
    expect(twentyDisplay.transitionPairs).toHaveLength(19)

    const withTrans = { ...twentyShot, ...setShotFrameTransitionPrompt(twentyShot, 'frame-19', 'frame-20', '指针倒转') }
    expect(shotFrameTransitionPrompt(withTrans, 'frame-19', 'frame-20')).toBe('指针倒转')

    const appended = appendEmptyGeneratedFrame(fiveShot)
    expect(appended.frameId).toBe('frame-6')
    const moved = moveShotFrameById({ ...fiveShot, ...appended.patch }, 'frame-6', 0)
    expect(moved.frames?.[0]?.id).toBe('frame-6')
    const removed = removeShotFrameById({ ...fiveShot, ...moved }, 'frame-6')
    expect(removed.patch.frames).toHaveLength(5)
    expect(removed.nextFocusFrameId).toBe('frame-1')
  })

  it('真分镜行点图换框、回视频、更换首尾（取消在左/确认在右）、键盘调序与 + 画面全部写入 PlanShot', async () => {
    let latestShot: PlanShot = {
      index: 4,
      shotId: 'shot-4',
      shotKind: 'video',
      title: '怀表闪回',
      durationSec: 5,
      anchorIds: [],
      modelKey: 'kling-v4',
      modelVendor: 'apimart',
      modeId: 'i2v',
      prompt: '镜头穿过怀表裂纹',
      frames: makeFrames(5),
    }

    function Harness(): React.JSX.Element {
      const [shot, setShot] = React.useState<PlanShot>(latestShot)
      const onUpdate = (edit: PlanShotEdit): PlanShot | null => {
        const next = { ...latestShot, ...edit(latestShot) }
        latestShot = next
        setShot(next)
        return next
      }
      return (
        <MantineProvider>
          <StoryboardShotRow
            shot={shot}
            promptSource={{ id: 'shot-4', subscribe: () => () => {}, getSnapshot: () => latestShot.prompt }}
            anchors={[]}
            modelOptions={MODELS}
            imageModelOptions={[MODELS[2]!]}
            aspect="16:9"
            frameBox={{ width: 240, height: 135 }}
            onChangeAspect={() => {}}
            onUpdate={onUpdate}
            onRemove={() => {}}
          />
        </MantineProvider>
      )
    }

    await act(async () => { root!.render(<Harness />) })

    // 永远只有一个提示词框，没有旧叠放首帧框
    expect(container!.querySelectorAll('[data-mock-prompt-editor]')).toHaveLength(1)
    expect(container!.querySelector('[data-storyboard-keyframe-block]')).toBeNull()
    expect(container!.querySelector('[data-storyboard-single-editor]')?.getAttribute('data-storyboard-single-editor')).toBe('video')

    // 点 #2 缩略图 → 原地切到 frame-2，仍只有一个提示词框
    const thumb2 = container!.querySelector<HTMLButtonElement>('[data-shot-frame-item="frame-2"]')!
    await act(async () => { thumb2.click() })
    expect(container!.querySelectorAll('[data-mock-prompt-editor]')).toHaveLength(1)
    expect(container!.querySelector('[data-storyboard-single-editor]')?.getAttribute('data-storyboard-single-editor')).toBe('frame:frame-2')

    // 点「视频」→ 回到视频提示词
    const videoBtn = container!.querySelector<HTMLButtonElement>('[data-shot-frame-video="true"]')!
    await act(async () => { videoBtn.click() })
    expect(container!.querySelector('[data-storyboard-single-editor]')?.getAttribute('data-storyboard-single-editor')).toBe('video')

    // 点「更换首尾」→ 取消在左、确认在右；选 #4 与 #2 后确认，写进 endpointChoice
    const changePairBtn = container!.querySelector<HTMLButtonElement>('[data-shot-change-pair="true"]')!
    await act(async () => { changePairBtn.click() })
    const cancelBtn = container!.querySelector<HTMLButtonElement>('[data-shot-change-pair-cancel="true"]')!
    const confirmBtn = container!.querySelector<HTMLButtonElement>('[data-shot-change-pair-confirm="true"]')!
    expect(cancelBtn.compareDocumentPosition(confirmBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(confirmBtn.disabled).toBe(true)

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-shot-frame-item="frame-4"]')!.click()
      container!.querySelector<HTMLButtonElement>('[data-shot-frame-item="frame-2"]')!.click()
    })
    expect(container!.querySelector<HTMLButtonElement>('[data-shot-change-pair-confirm="true"]')!.disabled).toBe(false)
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-shot-change-pair-confirm="true"]')!.click()
    })
    expect(latestShot.endpointChoice?.frameIds).toEqual(['frame-2', 'frame-4'])

    // 键盘 Alt+ArrowRight 把 frame-1 右移一位
    const thumb1 = container!.querySelector<HTMLButtonElement>('[data-shot-frame-item="frame-1"]')!
    await act(async () => {
      thumb1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true }))
    })
    expect(latestShot.frames?.map((frame) => frame.id).slice(0, 2)).toEqual(['frame-2', 'frame-1'])
  })

  it('勾选工具栏第一颗按钮是「生成」，整片表头「先出首帧」开关只作用于视频镜且保留草稿', async () => {
    const onGenerate = vi.fn()
    await act(async () => {
      root!.render(
        <MantineProvider>
          <StoryboardSelectionToolbar
            selectedCount={2}
            onGenerate={onGenerate}
            onAgentHandoff={() => {}}
            onDelete={() => {}}
            onClear={() => {}}
          />
        </MantineProvider>,
      )
    })
    const buttons = Array.from(container!.querySelectorAll<HTMLButtonElement>('button'))
    // buttons[0] 是清除选择 ×，第一颗动作按钮必须是「生成」
    expect(buttons[1]?.getAttribute('data-storyboard-selection-generate')).toBe('true')
    await act(async () => { buttons[1]!.click() })
    expect(onGenerate).toHaveBeenCalledTimes(1)

    // 整片「先出首帧」逻辑：开启时只给视频镜开首帧，关闭时把手写首帧草稿保留到 inactiveFirstFrameDraft
    const videoShot: PlanShot = {
      index: 1, shotId: 's1', shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '推镜',
      inactiveFirstFrameDraft: { prompt: '保留的首帧草稿' },
    }
    const imageShot: PlanShot = {
      index: 2, shotId: 's2', shotKind: 'image', durationSec: 3, anchorIds: [], prompt: '静帧',
    }
    const enabledVideo = { ...videoShot, ...setOpeningGeneratedFrameEnabled(videoShot, true) }
    expect(hasOpeningGeneratedFrame(enabledVideo)).toBe(true)
    expect(enabledVideo.frames?.[0]?.source).toEqual({ kind: 'generate', prompt: '保留的首帧草稿' })
    expect(imageShot.shotKind).toBe('image')
    const disabledVideo = { ...enabledVideo, ...setOpeningGeneratedFrameEnabled(enabledVideo, false) }
    expect(hasOpeningGeneratedFrame(disabledVideo)).toBe(false)
    expect(disabledVideo.inactiveFirstFrameDraft).toEqual({ prompt: '保留的首帧草稿' })
  })

  it('单帧失败或生成中不影响左侧视频框：左侧只反映视频自身状态，失败只在缩略图和单框里出现一次', async () => {
    const fiveShot: PlanShot = {
      index: 4,
      shotId: 'shot-4',
      shotKind: 'video',
      title: '怀表闪回',
      durationSec: 5,
      anchorIds: [],
      modelKey: 'flux-3-video',
      modelVendor: 'apimart',
      modeId: 'i2v',
      prompt: '镜头穿过怀表裂纹',
      frames: makeFrames(5),
    }
    const plan = { title: '末班车', anchors: [], shots: [fiveShot] }

    // 1. 第 3 张失败、视频本身还没出：左边视频框不能变红、不能多出第二套错误或重试
    const failedFrameNode = {
      id: 'node-f3',
      kind: 'image' as const,
      title: '镜 4 画面 3',
      position: { x: 0, y: 0 },
      status: 'error' as const,
      error: '图片服务响应超时',
      meta: { storyboardDesignId: 'design-1', shotId: 'shot-4', storyboardFrameId: 'frame-3', storyboardKeyframe: true },
    }
    const failedExec = deriveShotRowExec({
      plan,
      shot: fiveShot,
      designId: 'design-1',
      nodes: [failedFrameNode],
      mode: FLUX_3_VIDEO_ARCHETYPE.modes.find((m) => m.id === 'i2v')!,
    })
    await act(async () => {
      root!.render(
        <MantineProvider>
          <StoryboardShotRow
            shot={fiveShot}
            promptSource={{ id: 'shot-4', subscribe: () => () => {}, getSnapshot: () => fiveShot.prompt }}
            anchors={[]}
            modelOptions={MODELS}
            imageModelOptions={[MODELS[2]!]}
            exec={failedExec}
            aspect="16:9"
            frameBox={{ width: 240, height: 135 }}
            onChangeAspect={() => {}}
            onGenerate={() => {}}
            onGenerateFrame={() => {}}
            onUpdate={() => null}
            onRemove={() => {}}
          />
        </MantineProvider>,
      )
    })
    expect(container!.querySelector('[data-storyboard-frame]')?.getAttribute('data-storyboard-frame')).toBe('ready')
    expect(container!.querySelector('[data-storyboard-visual="4"] [data-storyboard-frame-actions]')).toBeNull()
    expect(container!.querySelector('[data-shot-frame-failed="frame-3"]')).not.toBeNull()
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-shot-frame-item="frame-3"]')!.click()
    })
    expect(container!.querySelector('[data-shot-frame-error="frame-3"]')?.textContent).toContain('图片服务响应超时')
    // 4 & 5: 默认图片模型显示真名（Nano Banana 2，而非「默认模型」），且选中画面 3 时加参考图入口「+」存在
    const frameModelBtn = container!.querySelector<HTMLButtonElement>('[aria-label="storyboardEditor.frames.modelAria"]')
    expect(frameModelBtn?.textContent).toContain('Nano Banana 2')
    expect(frameModelBtn?.textContent).not.toContain('storyboardEditor.defaultModel')
    expect(container!.querySelector('[data-storyboard-ref-add]')).not.toBeNull()

    // 2. 第 3 张生成中、视频本身还没出：左边视频框不能变灰（不能是 generating）
    const runningFrameNode = { ...failedFrameNode, status: 'running' as const, error: undefined }
    const runningExec = deriveShotRowExec({
      plan,
      shot: fiveShot,
      designId: 'design-1',
      nodes: [runningFrameNode],
      mode: FLUX_3_VIDEO_ARCHETYPE.modes.find((m) => m.id === 'i2v')!,
    })
    await act(async () => {
      root!.render(
        <MantineProvider>
          <StoryboardShotRow
            shot={fiveShot}
            promptSource={{ id: 'shot-4', subscribe: () => () => {}, getSnapshot: () => fiveShot.prompt }}
            anchors={[]}
            modelOptions={MODELS}
            imageModelOptions={[MODELS[2]!]}
            exec={runningExec}
            aspect="16:9"
            frameBox={{ width: 240, height: 135 }}
            onChangeAspect={() => {}}
            onGenerate={() => {}}
            onGenerateFrame={() => {}}
            onUpdate={() => null}
            onRemove={() => {}}
          />
        </MantineProvider>,
      )
    })
    expect(container!.querySelector('[data-storyboard-frame]')?.getAttribute('data-storyboard-frame')).toBe('ready')
    expect(container!.querySelector('[data-shot-frame-generating="frame-3"]')).not.toBeNull()
  })

  it('五张与二十张用同一套溢出规则：放不下时按整张对齐并出箭头，放得下时不出箭头', async () => {
    const fiveShot: PlanShot = {
      index: 4,
      shotId: 'shot-4',
      shotKind: 'video',
      durationSec: 5,
      anchorIds: [],
      modelKey: 'flux-3-video',
      modelVendor: 'apimart',
      modeId: 'i2v',
      prompt: '怀表闪回',
      frames: makeFrames(5),
    }
    const display = resolveShotFrameDisplay(fiveShot, resolveTemporalFrameCapability(FLUX_3_VIDEO_ARCHETYPE))
    // 行宽 900（宽档：视觉列 240 + 间距 62 → 内容区 598px）：5 张 × 96px + 末尾「视频」「+ 画面」放不下 → 必须出箭头且视口宽度为整张倍数
    await act(async () => {
      root!.render(
        <MantineProvider>
          <StoryboardRowWidthContext.Provider value={900}>
            <ShotFrameStrip
              shotIndex={4}
              display={display}
              frameBox={{ width: 240, height: 135 }}
              activeTarget={{ kind: 'video' }}
              hasInactiveDraft={false}
              pickingPair={null}
              onSelectVideo={() => {}}
              onSelectFrame={() => {}}
              onTogglePairPick={() => {}}
              onAddFrame={() => {}}
              onRestoreDraft={() => {}}
              onMoveFrame={() => {}}
            />
          </StoryboardRowWidthContext.Provider>
        </MantineProvider>,
      )
    })
    expect(container!.querySelector('[data-shot-frame-scroll="left"]')).not.toBeNull()
    expect(container!.querySelector('[data-shot-frame-scroll="right"]')).not.toBeNull()
    const viewport = container!.querySelector<HTMLElement>('[data-shot-frame-viewport="true"]')!
    const vpWidth = Number.parseFloat(viewport.style.width)
    expect(Number.isFinite(vpWidth) && vpWidth > 0).toBe(true)
    // 整张边界公式：k * 96 + (k - 1) * 6 + 8 = 102 * k + 2
    expect((vpWidth - 2) % 102).toBe(0)

    // 行宽 1200（内容区 898px，5 张 + 末尾按钮完全放得下）：不出箭头
    await act(async () => {
      root!.render(
        <MantineProvider>
          <StoryboardRowWidthContext.Provider value={1200}>
            <ShotFrameStrip
              key="wide"
              shotIndex={5}
              display={display}
              frameBox={{ width: 240, height: 135 }}
              activeTarget={{ kind: 'video' }}
              hasInactiveDraft={false}
              pickingPair={null}
              onSelectVideo={() => {}}
              onSelectFrame={() => {}}
              onTogglePairPick={() => {}}
              onAddFrame={() => {}}
              onRestoreDraft={() => {}}
              onMoveFrame={() => {}}
            />
          </StoryboardRowWidthContext.Provider>
        </MantineProvider>,
      )
    })
    expect(container!.querySelector('[data-shot-frame-scroll="left"]')).toBeNull()
    expect(container!.querySelector('[data-shot-frame-scroll="right"]')).toBeNull()
  })
})
