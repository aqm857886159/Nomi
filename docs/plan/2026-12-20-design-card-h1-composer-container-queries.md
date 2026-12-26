# 设计卡短评｜生成底栏能否只靠原生容器查询让位

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：评估 composer-bar 让位几何　线/负责人：H1 #3，Mac1 复核　类别：[其他]
```

**实施必须等 [#2099](https://github.com/aqm857886159/Nomi/pull/2099) 合入。** [裁决 #7880244817](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880244817)要求原生优先。本次只评估 `fa4d76a45`，PR 描述的模型全名和整组折行须在合入后的实际代码上重验。

## ★0 先查别人

- [Mantine 响应式布局](https://mantine.dev/styles/responsive/) · 最接近本题，同一组件可随所在容器变化 · 确认以底栏可用宽度为准。
- [W3C CSS Containment](https://www.w3.org/TR/css-contain-3/) · 尺寸查询匹配祖先容器 · 确认宽度相同的两行不能仅靠断点选出不同的最长可用摘要。
- [MDN flex-wrap](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/flex-wrap) · 浏览器可按实际内容分行 · 改为先试原生分组折行，再判断能否删除测量。
- 实装 → npm 为 [React Flow 13.1.0 → 13.1.0](https://github.com/xyflow/xyflow/releases/tag/%40xyflow/react%4013.1.0)、[Mantine 8.3.18 → 9.9.1](https://github.com/mantinedev/mantine/releases/tag/9.9.1)。[画布视口](https://reactflow.dev/api-reference/hooks/use-viewport)不提供底栏内容宽，升级不能代替浏览器排版。

出口：不涉及：只评估排版，不增等待或权限条件。

### 功能分类
- [x] 新界面 / 改交互
- [ ] 花钱
- [ ] 长跑 / 可打断
- [ ] Agent 行为
- [x] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [ ] 数据格式
- [x] 新增功能 / 性能

## ★1 用户怎么用

当我在窄窗改镜头时，我想看全模型并能点到生成。新手在真实产品图上切长模型名，老手在多镜视频稿里切中英文。依次选镜、缩容器、换模型、改方式、展开参数、拉宽。逐步记录预期 → 实际。量具为 `tests/ux/composer-b3.walk.mjs:497-528` 和 `tests/ux/composer-bar-yield-transitions.walk.mjs`，目标为可点击率与全名可读率均 100%，遮挡率 0%，合入后重取基线。

## ★1b 连带界面

四个宿主共用生成、停止、状态、参数与无障碍名称。

## ★1c 老用户

项目、模型、设置、快捷键和入口原样，纯布局无需迁移，退版可照常打开。

## ★2 谁说了算与调用方表

归谁：`InlineParameterBar` 唯一底栏宿主，`canvas.composer-send-button` 保持同一按钮，`storyboard.composer-meta` 只供参数。证据为 `node scripts/door-map.mjs composerYieldPick composerBarWidth`。

| 调用方 | 唯一汇合处 |
|---|---|
| 画布 `src/workbench/generationCanvas/nodes/BaseGenerationNode.tsx:192`、列表 `src/workbench/generation/list/GenerationListDetail.tsx:233` | `src/workbench/generationCanvas/nodes/NodeParameterControls.tsx:501` |
| 分镜 `src/workbench/creation/storyboard/shotRow/ShotComposerBar.tsx:88`、参考卡 `src/workbench/creation/storyboard/anchorZone/StoryboardAnchorRow.tsx:267` | `src/workbench/creation/storyboard/shotRow/StoryboardComposerParams.tsx:168` |

## ★3 源头无错与单源演进

**尺寸查询单独不足。** `src/workbench/generationCanvas/nodes/composerBarYield.ts:5-18` 要逐件放回完整值。固定同一容器宽度，替换短中文为长英文、带图标方式为无图标方式，查询仍命中同一档，实际剩余空间会变。`src/workbench/generationCanvas/nodes/InlineParameterBar.tsx:363-408` 当前测量内容再选档，不能预设几个宽度就声称等价。

合入后先试外层命名 `inline-size` 容器、内层身份组和动作组按固有尺寸折行，生成键末行靠右。只用组件 className 与 token。若四处都守住优先级，同提交删尺子、让位用 ResizeObserver 和 JS 选档。若仍有同宽反例，保留合入后的唯一规则并交 Mac1 定是否放宽「逐件放回」。禁止并行两套裁决、手调宽度或新增 JS 求解器。

## ★4 全状态

空目录留连接入口，加载保留原按钮，成功显示状态，失败可重试，部分成功可定位，取消中不换按钮，过期可刷新，能力不可用可换模型。最长模型名可折行，最多摘要按完整值让位，中英文、浅暗、键盘均验。

## 5 中途表

纯布局不发单。各格为所见 · 新增花费 · 回执。

| 状态 | 停 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 宽／窄／折行／拖动 | 当前宽度·无·原栏 | 保留任务·无·Run | 可读·无·原栏 | 重排·无·原栏 | 不重建·无·原栏 |

## 6 外部数据与失败

外来模型名、字体和缩放按 ★0 的浏览器规则实测。字体迟到须重新排版，缺图标保留方式名，不能藏掉操作。

## ★7 性能

`tests/perf/scenarios/` 登记 `window-narrow-drag` 帧间隔中位 / p95 为 10.4 / 10.4 ms，预算 33 ms。`canvas-select-composer-image-200` 为 37.2 / 38.2 ms，预算 100 ms。`pnpm run perf:scenarios -- --id window-narrow-drag` 同法复跑两项，补容器独立伸缩，交互超过 50 ms 长任务为零，超预算不合。

## 8 真实条件

Windows、英文、最小窗、真规模、干净安装、键盘均 unverified。真付费不适用。拍板图清单：`docs/design/boards/2026-10-18/ComposerB3.board.json` 为旧基线，新布局须复核合入稿。

## ★9 验收与回滚

独立线在合入版跑 320、400、640 与 [#2099](https://github.com/aqm857886159/Nomi/pull/2099) 报告的 598 宽及临界两侧，同窗异宽、同宽异文、变焦和慢字体均截图。**什么都不做红**，用固定单行挤长名产生截断。**全部拦下红**，强制全收或隐藏动作让宽栏缺完整值或键盘不可达。⑩ 参数与所选相同，⑪ 长名可辨可选，⑫ 同一生成按钮保焦点且无重复触发。若合入版已全过，只有能删旧测量且无回归才值得换。失败只 revert 后续替换提交。

## 独立验收

待 #2099 合入后由非实现线提供编号、报告链接、双红日志、逐态并排图及性能结果。当前为可行性判断，未做原型。
