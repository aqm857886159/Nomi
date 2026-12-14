import { describe, expect, it } from 'vitest'
import i18n from '../index'

// 「模板串里的中文」迁进词典后的两条保证：中文界面一字不变（旧字面量逐字对照），英文界面一个汉字也不剩。
const CASES: Array<{ key: string; options: Record<string, unknown>; zh: string; whole?: string }> = [
  { key: 'generationCommon.clipboard.pasteOverLimit', options: { skipped: 3 }, zh: '超过 8 个，已忽略 3 个' },
  { key: 'generationCommon.clipboard.importFailed', options: { count: 2 }, zh: '2 个媒体导入失败' },
  { key: 'generationCommon.runner.unsupportedNodeKind', options: { kind: 'x' }, zh: '暂不支持「x」类型节点的生成' },
  { key: 'generationCommon.runner.upstreamFailed', options: { title: 'A' }, zh: '上游「A」本批生成失败,本节点未执行' },
  { key: 'generationCommon.runner.relayFrameFailed', options: { reason: 'r' }, zh: '视频接力抽帧失败：r' },
  { key: 'generationCommon.runner.videoNodeNeedsUpstream', options: {}, zh: '视频节点缺少上游真实图片或视频资产 URL。', whole: '请先生成或选择首帧/参考图后再生成视频。' },
  { key: 'generationCommon.runner.providerDisconnectedNoModel', options: { vendor: 'V' }, zh: '供应商「V」已断开，且该节点未记录模型。请重新连接，或在该节点上改选已连接供应商的模型。' },
  { key: 'generationCommon.runner.noProviderForModel', options: { brand: 'B' }, zh: '当前没有已连接的供应商提供「B」模型。请重新连接原供应商，或在该节点上改选一个已连接供应商的模型。' },
  { key: 'generationCommon.runner.relayNoExtractor', options: {}, zh: '视频接力失败：当前环境不支持', whole: '抽帧（需桌面端）' },
  { key: 'generationCommon.runner.relayNoLastFrame', options: {}, zh: '视频接力失败：未能从源视频', whole: '取到尾帧' },
  { key: 'generationCommon.clipboard.webMediaDownloadFailed', options: {}, zh: '网页媒体下载失败：该站点可能禁止跨域请求或开启防盗链。', whole: '请先下载到本地，再复制或拖入画布。' },
  { key: 'generationCommon.runner.catalogResolveFailed', options: { reason: 'm' }, zh: '模型目录解析失败：m' },
  { key: 'generationCommon.runner.catalogMissingVendorKey', options: { modelKey: 'k' }, zh: '模型目录缺少 vendorKey：k' },
  { key: 'generationCommon.runner.blobUrlNotPersistable', options: { id: 'p1' }, zh: '本地项目记录包含不可持久化图片地址：p1' },
  { key: 'generationCommon.adoption.missingTrack', options: { track: 'video' }, zh: '采纳落点指向不存在的轨道：video' },
  { key: 'generationCommon.adoption.duplicateClipId', options: { id: 'c' }, zh: '采纳会产生重复 clip id：c' },
  { key: 'generationCommon.adoption.invalidDuration', options: { id: 'c', start: 5, end: 2 }, zh: '采纳落点时长非法：c（5→2）' },
  { key: 'generationCommon.adoption.overlap', options: { track: 'video' }, zh: '采纳落点在「video」轨上与既有片段重叠' },
  { key: 'generationCommon.adoption.verifyMissing', options: { count: 2 }, zh: '采纳写入后校验失败：2 个片段没落到轴上' },
  { key: 'generationCommon.adoption.verifyIncomplete', options: {}, zh: '采纳写入后校验失败：时间轴', whole: '内容未完整落定' },
  { key: 'generationCommon.whiteboard.groupLayerName', options: { n: 2 }, zh: '组合 2' },
  { key: 'generationCommon.workflowPlugin.defaultName', options: { count: 4 }, zh: '流程 · 4 个节点' },
  { key: 'assetLibrary.dragCount', options: { count: 3 }, zh: '3 个素材' },
  { key: 'director.staging.defaultCharacterName', options: { letter: 'B' }, zh: '角色B' },
  { key: 'onboardingProviders.comfyWorkflow.comboShapeIssue', options: { classType: 'KSampler', inputKey: 'seed' }, zh: 'ComfyUI 节点 `KSampler` 的输入 `seed` 用了 Nomi 没见过的 combo 格式，无法核对/烤下拉。' },
]

describe('模板串迁进词典：中文逐字不变，英文无汉字', () => {
  for (const { key, options, zh, whole } of CASES) {
    it(key, () => {
      // 无插值的整句不在测试里抄第二份（check:test-copy-literals）：拆成两段拼回去逐字比。
      expect(i18n.getFixedT('zh-CN')(key as never, options as never)).toBe(zh + (whole ?? ''))
      const en = i18n.getFixedT('en')(key as never, options as never) as string
      expect(en).not.toMatch(/[㐀-鿿]/)
      expect(en).not.toBe(zh + (whole ?? ''))
    })
  }
})
