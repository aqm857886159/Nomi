// 角色圣经 · 锚 meta 的键名单一真相源 + 纯判据（electron 主进程侧）。
//
// 为什么存在这份表：static/dynamic 特征 + frozen 状态落进 `node.meta`（`Record<string,unknown>` 且持久化
// 是 `z.array(z.unknown())` passthrough，`projectRecordSchema.ts` —— 自动落盘、零 schema 改动）。GUI 与
// headless 两侧都读写同一份 `node.meta`，故键名（`'staticFeatures'`/`'dynamicFeatures'`/`'frozen'`）必须**只有
// 一份定义**，否则会出「GUI 写 staticFeatures、headless 读 static_features」的漂移（同 connection-reference-bugs
// 那类「槽读 meta、生成读边」分裂的同型隐患）。这里放键名常量 + 纯判据，src 侧读同名键并由
// `anchorBible.equivalence.test.ts` 逐项钉死 === 本常量（照 nodeKindDomain 先例的「重复 + 等价测试守恒」）。
//
// 纯净：只 import 同样纯净的 shared 视觉锚判定（可在纯 Node 单测）。electron production 反向 import 不了 src，故本表是权威、src 是镜像。

import { ANCHOR_KIND_META_KEY } from '../shared/visualAnchorKind'

/** 锚 meta 的语义键名（单一真相源）。GUI 落画布写这些键、headless/production 冻结门读这些键。 */
export const ANCHOR_META_KEYS = {
  /** 已有：这是一张参考卡（角色/场景/道具）。 */
  referenceSheet: 'referenceSheet',
  /** 身份 DNA（脸型/发色/骨相/标志物）——身份轴对照的基准；跨镜必须一致。 */
  staticFeatures: 'staticFeatures',
  /** 服装/配饰/状态（允许跨镜变，不进身份匹配）。 */
  dynamicFeatures: 'dynamicFeatures',
  /** 冻结状态（对象：时间戳 + 谁冻的，story-order 无关）。未冻结 = 键缺失。 */
  frozen: 'frozen',
  /** 道具图节点的种类标记（`visualAnchorKindOf` 据它把通用图片节点认回道具）。 */
  anchorKind: ANCHOR_KIND_META_KEY,
} as const


