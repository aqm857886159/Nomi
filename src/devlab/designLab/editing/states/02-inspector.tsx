// 设计实验室 · 剪辑面 · 右边那张卡选中一段时的三种样子
//
// 顺序有意义：`labStates.mjs` 按本屏目录（screens/editing/）里 `NN-*.tsx` 的文件名排序解析，
// 同目录的 `index.tsx` 按同样顺序拼接，走查再拿活页面的 `window.__designLabStates`
// 与解析结果逐项比对——三者对不上当场红。加状态时别打乱文件名的数字前缀。
//
// 对象态**不是** props，是选中态：`selectedTimelineClipIds`（字幕也在这一份里）
// 决定出片段、字幕还是配乐的属性。
// 所以夹具灌的是 store，而不是给组件喂三套假 props——喂假 props 只能证明组件会渲染，
// 证明不了「选中这段之后面板真的会长成这样」。
import React, { type JSX } from 'react'
import PreviewInspector from '../../../../workbench/preview/inspector/PreviewInspector'
import { LAB_AUDIO_ID, LAB_TEXT_ID, LAB_VIDEO_A_ID } from '../editingFixtures'
import { INSPECTOR_CLIP_HEIGHT, InspectorStage, useLabTimeline } from '../editingLabKit'
import type { LabState } from '../../labScreen'

function InspectorCell({ clipId, textClipId, height }: { clipId?: string; textClipId?: string; height?: number }): JSX.Element {
  useLabTimeline(clipId ?? '', textClipId ?? '')
  return (
    <InspectorStage height={height}>
      <PreviewInspector />
    </InspectorStage>
  )
}

export const INSPECTOR_STATES: readonly LabState[] = [
  {
    id: 'inspector-02-clip',
    name: '属性面板 · 片段（选中一段视频）',
    source: '现役 PreviewInspector.tsx：选中一段视频 → 黑边和大小 / 原声 / 时间 / 转场四组',
    coverage: 'shell',
    // 四组字段是全屏最高的一格，560 的默认框会把最后一组齐腰切掉，而且切得不留痕迹。取景高按实测内容走。
    render: () => <InspectorCell clipId={LAB_VIDEO_A_ID} height={INSPECTOR_CLIP_HEIGHT} />,
  },
  {
    id: 'inspector-03-text',
    name: '属性面板 · 字幕（选中一条字幕）',
    source: '现役 PreviewInspector.tsx：选中一句字幕 → 写什么、字体、大小、所有字幕，再往下是出现和停留、花样',
    coverage: 'shell',
    render: () => <InspectorCell textClipId={LAB_TEXT_ID} />,
  },
  // 选中一段配乐：头是配乐色的竖条和名字，下面是音量、淡入淡出、出现和停留；没有画面专用的黑边、大小和转场。
  //
  // 注释写在注册项**外面**：`labStates.mjs` 那把正则要求 id → name → source → coverage
  // 四行相邻，夹一行注释进去这一条就会被静默漏解析（少截一张图、少比一条基线），
  // 2026-09-06 就是走查的「活页面 12 个 / 源码解析 11 个」把它逼出来的。
  {
    id: 'inspector-04-music',
    name: '属性面板 · 配乐（选中一段配乐）',
    source: '现役 PreviewInspector.tsx：选中一段配乐 → 音量 / 淡入淡出 / 出现和停留',
    coverage: 'shell',
    render: () => <InspectorCell clipId={LAB_AUDIO_ID} />,
  },
]
