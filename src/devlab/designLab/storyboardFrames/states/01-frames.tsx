import React from 'react'
import type { LabState } from '../../labScreen'
import { labExec } from '../../storyboard/storyboardFixtures'
import {
  buildFiveFrameShot,
  buildOneFrameShot,
  buildTwentyFrameShot,
  buildTwoFrameShot,
  buildZeroFrameShot,
} from '../storyboardFramesFixtures'
import { InteractiveShotRowStage, SixShotTableStage } from '../storyboardFramesLabKit'

const SOURCE = '#99 v4 分镜多画面单框样张'

export const STORYBOARD_FRAMES_01_STATES: readonly LabState[] = [
  {
    id: 'sf-01-zero-frames',
    name: '0 张画面（仅视频 + 画面）',
    source: SOURCE,
    coverage: 'shell',
    render: () => <InteractiveShotRowStage initialShot={(lang) => buildZeroFrameShot(lang)} />,
  },
  {
    id: 'sf-02-one-frame',
    name: '1 张画面（点中 #1 原地改图 + 角色参考图）',
    source: SOURCE,
    coverage: 'shell',
    render: () => {
      const { frameImageUrls } = buildOneFrameShot('zh')
      return (
        <InteractiveShotRowStage
          initialShot={(lang) => buildOneFrameShot(lang).shot}
          frameImageUrls={frameImageUrls}
          autoClickSelector="[data-shot-frame-item='frame-1']"
        />
      )
    },
  },
  {
    id: 'sf-03-two-frames',
    name: '2 张画面（Kling 4 满额 2/2，首尾角标，+ 画面禁用）',
    source: SOURCE,
    coverage: 'shell',
    render: () => {
      const { frameImageUrls } = buildTwoFrameShot('zh')
      return (
        <InteractiveShotRowStage
          initialShot={(lang) => buildTwoFrameShot(lang).shot}
          frameImageUrls={frameImageUrls}
        />
      )
    },
  },
  {
    id: 'sf-04-five-frames',
    name: '5 张画面（FLUX 3 Video 5/10 全活）',
    source: SOURCE,
    coverage: 'shell',
    render: () => {
      const { frameImageUrls } = buildFiveFrameShot('zh', 'flux')
      return (
        <InteractiveShotRowStage
          initialShot={(lang) => buildFiveFrameShot(lang, 'flux').shot}
          frameImageUrls={frameImageUrls}
        />
      )
    },
  },
  {
    id: 'sf-05-five-to-two',
    name: '5 张换 2 张模型（Kling 4 5 → 2，#2/#3/#4 这次不发 + 更换首尾）',
    source: SOURCE,
    coverage: 'shell',
    render: () => {
      const { frameImageUrls } = buildFiveFrameShot('zh', 'kling')
      return (
        <InteractiveShotRowStage
          initialShot={(lang) => buildFiveFrameShot(lang, 'kling').shot}
          frameImageUrls={frameImageUrls}
        />
      )
    },
  },
  {
    id: 'sf-06-twenty-frames',
    name: '20 张画面（Dreamina 20/20，仅缩略图横滚 + 过渡 19 → 20）',
    source: SOURCE,
    coverage: 'shell',
    render: () => {
      const { frameImageUrls } = buildTwentyFrameShot('zh')
      return (
        <InteractiveShotRowStage
          initialShot={(lang) => buildTwentyFrameShot(lang).shot}
          frameImageUrls={frameImageUrls}
          scrollStripToEnd
        />
      )
    },
  },
  {
    id: 'sf-07-six-shots-mixed',
    name: '六镜混排（整片表头「先出首帧」+ S01–S06）',
    source: SOURCE,
    coverage: 'shell',
    render: () => <SixShotTableStage width={900} />,
  },
  {
    id: 'sf-08-narrow-700',
    name: '窗口 700 宽（窄宽六镜混排，按钮不缩字、整表不横滚）',
    source: SOURCE,
    coverage: 'shell',
    render: () => <SixShotTableStage width={700} />,
  },
  {
    id: 'sf-09-generating-frame-3',
    name: '正在出第 3 张（原格显示加载进度，其余画面不动）',
    source: SOURCE,
    coverage: 'shell',
    render: () => {
      const { frameImageUrls } = buildFiveFrameShot('zh', 'flux', { missingIndexes: [3] })
      return (
        <InteractiveShotRowStage
          initialShot={(lang) => buildFiveFrameShot(lang, 'flux', { missingIndexes: [3] }).shot}
          frameImageUrls={frameImageUrls}
          autoClickSelector="[data-shot-frame-item='frame-3']"
          exec={() => labExec({
            status: 'generating',
            progressPercent: 45,
            frameStates: {
              'frame-1': { status: 'done', nodeId: 'n1', resultUrl: frameImageUrls['frame-1'] ?? null, progressPercent: null, errorMessage: null },
              'frame-2': { status: 'done', nodeId: 'n2', resultUrl: frameImageUrls['frame-2'] ?? null, progressPercent: null, errorMessage: null },
              'frame-3': { status: 'generating', nodeId: 'n3', resultUrl: null, progressPercent: 45, errorMessage: null },
              'frame-4': { status: 'done', nodeId: 'n4', resultUrl: frameImageUrls['frame-4'] ?? null, progressPercent: null, errorMessage: null },
              'frame-5': { status: 'done', nodeId: 'n5', resultUrl: frameImageUrls['frame-5'] ?? null, progressPercent: null, errorMessage: null },
            },
          })}
        />
      )
    },
  },
  {
    id: 'sf-10-failed-frame-3',
    name: '第 3 张失败（原格红边 + 写清原因 + 只重试这一张）',
    source: SOURCE,
    coverage: 'shell',
    render: () => {
      const { frameImageUrls } = buildFiveFrameShot('zh', 'flux', { missingIndexes: [3] })
      return (
        <InteractiveShotRowStage
          initialShot={(lang) => buildFiveFrameShot(lang, 'flux', { missingIndexes: [3] }).shot}
          frameImageUrls={frameImageUrls}
          autoClickSelector="[data-shot-frame-item='frame-3']"
          exec={(lang) => labExec({
            status: 'failed',
            errorMessage: lang === 'en' ? 'Image service timed out' : '图片服务响应超时',
            frameStates: {
              'frame-1': { status: 'done', nodeId: 'n1', resultUrl: frameImageUrls['frame-1'] ?? null, progressPercent: null, errorMessage: null },
              'frame-2': { status: 'done', nodeId: 'n2', resultUrl: frameImageUrls['frame-2'] ?? null, progressPercent: null, errorMessage: null },
              'frame-3': {
                status: 'failed',
                nodeId: 'n3',
                resultUrl: null,
                progressPercent: null,
                errorMessage: lang === 'en' ? 'Image service timed out' : '图片服务响应超时',
              },
              'frame-4': { status: 'done', nodeId: 'n4', resultUrl: frameImageUrls['frame-4'] ?? null, progressPercent: null, errorMessage: null },
              'frame-5': { status: 'done', nodeId: 'n5', resultUrl: frameImageUrls['frame-5'] ?? null, progressPercent: null, errorMessage: null },
            },
          })}
        />
      )
    },
  },
]
