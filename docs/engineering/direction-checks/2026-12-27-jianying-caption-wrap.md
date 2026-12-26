# 方向检查：去剪映的草稿和成片各做各的（字幕换行、网页片段）

**这一处的全图在哪**：`docs/engineering/seams.json` 的 `timeline-to-external-editor`（时间轴 → 外部剪辑器），`map: 无`；主人写的是 `electron/export/jianying/jianyingSpec.ts` 的 `buildJianyingSpec`。

## 0. 一句话根因

去剪映只接了 MP4 导出的一部分结果（清单、字幕框），成片路上另外两步（素材先存到本机、字幕按框断行）没有一起接过来，缺的是「两条出口从同一个入口拿料」。

## 1. 归类表

| bug | 直接原因 | 类 |
|---|---|---|
| 31 字长字幕在剪映里不换行、两边被裁（验收截图） | 渲染层只把字幕框传过去，丢了框宽和断行；草稿里的换行字段是 capcut-cli 写死的 | 外部出口少接了成片的一步 |
| 时间轴挂网页链接时，MP4 导得出、去剪映报素材找不到 | 「素材先存到本机」长在 MP4 的 `prepareTimelineExport` 里，去剪映直接从时间轴拼清单 | 同上 |
| 回执写「字幕的换行是照着摆的」 | 那句话没有任何东西核对过剪映里的结果 | 对外说了没验过的话 |

## 2. 为什么

清单（`buildRenderManifestRequest`）是纯拼装，「素材在不在本机」「字幕断成几行」不在清单的类型里，少接一步类型照样过；测试用的时间轴全是本机素材和短字幕，看不出来。

三条体验铁律：⑫ 点了=以为的适用（点「去剪映」以为得到和成片一样的片子）。最小证据是在剪映里打开草稿逐条对照；⑩ ⑪ 不适用（不涉及模型参数）。

## 3. 不改结构会接着冒什么

| 预测 | 怎么验证 |
|---|---|
| 成片导出以后再加一道「发出前的处理」，去剪映又漏 | 在 `prepareTimelineRenderPlan` 之外加处理，跑 `jianyingHandoff.test.ts` 不会红（这一类只有同一入口能挡） |
| 字幕样式里成片认、剪映不认的项（字体、标题卡字号、底卡）继续两边不一样 | 在试片草稿里加标题卡和换字体的字幕逐条对照 |

## 4. 尺子独立性

「剪映里换不换行」只能在剪映里看，单测只能证明我们写了什么字段。写试片脚本和改产品的是同一条线，所以剪映里的结果由协调看。验收单测此前只用短字幕，是尺子漏了。

## 5. 这一整块归谁

这一整块：时间轴交给外部剪辑器（取料、断行、写成剪映草稿、把结果告诉创作者）。
归谁：`electron/export/jianying/jianyingSpec.ts`（buildJianyingSpec）决定写什么；草稿格式由 capcut-cli 0.39.2 写（`node_modules/capcut-cli/dist/factory.js` 的 `addText`，换行字段写死在这里）；断行归 `src/workbench/timeline/textOverlayCanvas.ts` 的 `wrapTextBoxLines`。
我们哪里绕开了它：改之前 `src/workbench/export/jianying/jianyingHandoff.ts` 只取 `layoutTextOverlays` 的框、丢掉 `maxWidthPx` 和断行，另走 `createTimelineRenderPlan`、不经 `saveTimelineMedia`。

**成熟实现对照**（都读了源码）

- L2 [GuanYixuan/pyJianYingDraft](https://github.com/GuanYixuan/pyJianYingDraft)（1e22847）`text_segment.py`：`line_feed 1`、`line_max_width 0.82`、`force_apply_line_max_width` 恒 false，打开自动换行时把 `type` 写成 `subtitle`（74a5e40 起，2025-07-03）。
- L2 [Hommy-master/capcut-mate](https://github.com/Hommy-master/capcut-mate)（6eb734d）：`type` 保持 `text`（注释说手动字幕用 subtitle 二次编辑兼容差），`force_apply_line_max_width` 跟自动换行开关（126156d），另有 `fixed_width`（292e55c）。
- L2 [sun-guannan/VectCutAPI](https://github.com/sun-guannan/VectCutAPI)（9feb0eb）：SRT 导入按画布比例写 `fixed_width` 像素（竖屏 0.6、横屏 0.7）。
- L1 [renezander030/capcut-cli](https://github.com/renezander030/capcut-cli)（在用，已打补丁）：`text-style` 原生支持 `fixedWidth`，不支持 `force_apply_line_max_width` 和 `type`；0.39.3 的改动与换行无关。

三家做法互相不一致，哪一种在当前剪映里真生效只能实看。通用能力（写草稿）继续用 capcut-cli；自写只有「时间轴的什么对应剪映的什么」这层领域对应。

**命中的自写登记**

- `timeline-text-overlay`（字幕编辑、排版与叠图）：这次只把画布里的折行抽成一个函数给两处用，没加排版能力。现在换不了现成方案：预览、成片和交出去的断行要同一份结果，单换一路会偏离审过的画面。按登记的复查条件做，复查期限 2027-01-19。
- `export-job-lifecycle`（导出任务、进度、取消与结果核验）：这次只把「素材先存本机 → 清单」那一步给两条出口共用，没加任务能力。现在换不了现成方案：任务要绑定提交时的项目。随 F0 与 A4 一起看，复查期限 2027-01-19。

## 6. 三条路

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 草稿里单独估一个换行宽度 | 小 | 会：第二份量法，和画面迟早不一致 | 高 | 否 |
| 换一种做法 | 两条出口同一入口取料：`prepareTimelineRenderPlan`（素材）和 `wrapTextBoxLines`（断行）；剪映里怎么表达断行（甲：写换行符；乙：让剪映按宽度换）看试片后定 | 小到中 | 取料和断行不会再分叉；字段是否生效仍要实看 | 剪映字体宽度和画布量的不同：甲可能在剪映里再折一次，乙断点可能和成片不同 | 是 |
| 删掉 | 删「去剪映」 | 创作者少一条出口 | 不会 | 丢功能 | 否 |

## 7. 用户要权衡的核心

换行位置和 Nomi 一字不差（写死换行符，剪映里改字号后要手动调），还是剪映里改字号能自己重排（位置可能差一两个字）。等试片看完定。

## 特征测试清单

- `src/workbench/export/jianying/jianyingHandoff.test.ts`：网页片段先存再送、存不下来点名、取消不留回执、字幕带上成片的断行。
- `docs/evidence/2026-12-27-jianying-caption-wrap/wrap-unchanged.mjs` 与 `wrap-before-extraction.json`：抽取折行函数前后 14 组画面逐行、逐像素一致。
- 试片草稿脚本：`docs/evidence/2026-12-27-jianying-caption-wrap/make-sample-draft.mjs`。
- 没钉住：剪映里的实际显示（版本号待看试片时记录）。
