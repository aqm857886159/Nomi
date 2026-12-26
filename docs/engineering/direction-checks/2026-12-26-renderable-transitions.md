# 转场菜单与实际画面一致（#73）

全图在交接处表外。入口清单见同日 renderable-transitions 根因合同。

### 0. 一句话根因

编辑入口各自定义可写的转场，把能存进老项目的名字都当成今天能做的效果。

### 1. 归类

| 问题 | 直接原因 | 类 |
| --- | --- | --- |
| 菜单选了甩镜，成片仍为硬切 | 选择器列五项，混合只做叠化和淡入淡出 | 选项超过渲染能力 |
| 模型能请求匹配剪辑 | 操作表接受，内核才拒绝 | 公开契约超过可写能力 |

### 2. 为什么会反复出现

⑫ 点了应当得到预期画面。原设计要求选完出现提示，走查也以提示出现为成功。即使菜单删掉两行，分镜采纳和模型写入仍可从自己的词表拿到旧值。

### 3. 可复查的预测

2027-01-09 复查。单改菜单会让操作边界测试仍接受旧值。直接抹掉存档里的旧值会让二次打开后的原始类型断言失败。以下任一用例失败都重开。

### 4. 尺子是否独立

三项清单由任务指定，核对修改前预览集合和 FFmpeg 混合表达式。走查写死三项顺序，存档测试直接比较输入对象，均不从产品常量生成期望。原先断言不支持提示的走查会误判正确改动。

### 5. 这一整块归谁

这一整块：接缝上能写入、预览和导出的转场类型，以及旧项目里其他类型的保存。
归谁：electron/shared/timeline/transitionTypes.ts:2 定义可写集合，存档仍由 src/workbench/timeline/kernel/timelineSavedForm.ts:143 解释原始数据。
我们哪里绕开了它：原 src/workbench/timeline/TimelineTransitionPicker.tsx:11 和 electron/shared/timeline/timelineOperations.ts:178 各列五项，脱离预览集合。

- L1 复用 [Zod 3.25.76 枚举](https://github.com/colinhacks/zod/blob/v3.25.76/packages/zod/src/v3/types.ts) 把常量变成输入校验。
- L2 [FFmpeg 滤镜](https://ffmpeg.org/ffmpeg-filters.html#blend) 负责混合。它无法判定 Nomi 的预览层做了哪些表达式，也不负责项目的未知字段往返。
- L3 用 React 19 的列表渲染从同一元组生成按钮，沿用现有 AnchoredPopover。

登记项 timeline-edit-operations、timeline-transitions、export-render-manifest、export-encode-pipeline 只保留本项目的接缝、旧文件和渲染语义。若预览与导出改用统一引擎且能枚举等效效果，就从该引擎派生清单，删掉手写元组。

### 6. 三条路

| 选择 | 代价及风险 | 判断 |
| --- | --- | --- |
| 接入现成方案 | 用已装 Zod 从三项元组生成枚举，类型和菜单同源。新增效果仍需验证两端画面 | 推荐 |
| 逐处改列表 | 接口与菜单容易再次分叉 | 放弃 |
| 只删两颗按钮 | 旧项目能读，Agent 仍能写出无效值 | 放弃 |

### 7. 用户要权衡的核心

创作者只选能呈现的效果，打开老项目按硬切播放，未改动的旧转场仍按原类型和帧数存回。

## 特征测试清单

- src/workbench/timeline/kernel/timelineSavedForm.test.ts 覆盖未知值往返。
- src/workbench/timeline/kernel/timelineKernel.test.ts 覆盖三项可写、两项拒绝。
- tests/ux/timeline-visual-feedback.walk.mjs 覆盖菜单和切换时长。
- electron/export/ffmpegFiltergraph.test.ts 覆盖淡入淡出后接硬切。

本轮按任务限制未运行这些测试。
