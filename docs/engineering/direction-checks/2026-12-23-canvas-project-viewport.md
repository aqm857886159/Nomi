# L39 方向检查 · 重开项目时从上次的镜头接着做

**这一处的全图在哪**　[window-shell-layout 全图](2026-12-06-window-shell-layout.md)。项目视角的往返路径为「移动结束 → 项目内的 categoryViewports[分类] → 项目投影 → 读档校验 → 项目会话恢复 → React Flow 初始视角 → shouldFitOnOpen → 必要时 fitEditingBounds」。以下行号取自基线 `8cdd30e9f`。

### 0. 一句话根因

打开画布时，系统既丢了判断能否接着看的项目视角，又把缩到下限当成已经装下全图，没保证创作者至少能从左上角开始看。

### 1. 归类表

| Electron 基线，1280×800，200 镜头，20 列 | 直接原因 | 类 |
|---|---|---|
| 平移缩放至 `(-218,-125,1)`，回项目库再打开变回 `(-186,22,0.2)` | 视角随项目卸载清空，存取项目时都漏了它 | 可恢复的界面状态丢失 |
| 首开和重开首个可见镜头都是 shot-2 | 缩至 20% 仍横向居中，超高时负余量又把顶部推走 | 约束无解时丢失阅读起点 |

### 2. 为什么这一类会一直出现

对应⑫「点了=以为的」。2026-09-25 拍板只在打开时判一次。最早漏在项目投影设计，`workbenchStoreLifetime.ts:57,101` 只保证换项目清空。旧测试直接传入「记住了」和「仍可见」，即使读档永远丢视角也能通过。几何端同样缺了最小缩放仍放不下时的可见性断言。

### 3. 不改结构的预测

| 预测 | 复验 |
|---|---|
| 两分类各自移动，未改内容就退出，两处视角都会丢 | 逐分类记录坐标，重开比对，同时查内容保存次数、修订、历史、updatedAt 和项目排序 |
| 只修横向居中，窄长画布仍丢首镜 | 分别用 8000×3000 和 1000×5000，把左上角投影到扣除遮挡的空地，核对两轴留边 |

### 4. 靶子独立性检查

用户给定恢复判据，本次独立核对 Electron 记录与改前红测，未见修对反降分先例。始终适应会丢失缩窗后仍有一镜可见的视角，始终恢复会留下空白，靠每次平移保存全项目也过不了零内容写入检查。

### 5. 这一整块归谁（P0）

这一整块：项目内每个分类的视角存取和打开时的一次取景。
归谁：`src/workbench/project/workbenchProjectContent.ts:13` 负责项目投影，`workbenchProjectSession.ts:33` 负责恢复。React Flow 13.1.0 执行变换，`useAutoFitOnLoad.ts:35` 决定是否适应。
我们哪里绕开了它：`workbenchProjectContent.ts:16-31` 只带了播放头和布局等字段。`selectionComposerViewport.ts:125-138` 在无解时继续用居中和底部对齐公式。

**成熟实现对照**　[tldraw 源码](https://github.com/tldraw/tldraw/blob/main/packages/editor/src/lib/config/TLEditorSnapshot.ts)把[相机与文档分开保存](https://tldraw.dev/docs/persistence)。[React Flow 示例](https://reactflow.dev/examples/interaction/save-and-restore)用 `setViewport` 恢复坐标与缩放。直接复用现有变换。保留 `canvas-selection-composer-viewport`，因为固定像素生成框和停靠遮挡不在节点外接盒内。2027-01-23 复查，原生 fitView 能覆盖混合坐标或生成框改为停靠时删掉适配。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同类复发点 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 接入现成方案 | [React Flow 13.1.0 的 fitView](https://reactflow.dev/api-reference/types/fit-view-options) 直接包住所有节点 | 固定像素的生成框和遮挡需另算 | 缩到下限仍溢出 | 首镜可能被裁 | 否 |
| 沿原方向修 | 调低最小缩放 | 镜头更小 | 任意更大画布、重开 | 难辨认 | 否 |
| 换一种做法 | 本次按项目接入布局与播放头的存取路径，沿用 React Flow 13.1.0。仅首开适应仍溢出时按空地左上留边 | 增加可选字段 | 存取闭环与两轴测试守住两类缺口 | 须防待保存快照覆盖新视角 | 是 |
| 删掉 | 只删无记忆时的自动适应，老项目仍可手动适应 | 每次多一步 | 首开远离原点的镜头 | 误以为项目空了 | 否 |

### 7. 用户要权衡的核心

优先让创作者接着看。平移和缩放只更新内存。若一直没有编辑，正常退出时才把视角合入盘上的项目，进程异常退出可能丢掉最后一次视角。旧项目或视野全空才重新取景，能装下就沿用原布局，装不下就保住阅读起点。

## 特征测试清单

改前 `red.log` 共 8 项失败，位于 `src/workbench/` 下的 `project/projectPersistenceService.test.ts`（5）、`project/projectNormalize.test.ts`（1）、`generationCanvas/reactFlow/selectionComposerViewport.test.ts`（2）。保留 `generationCanvas/components/useAutoFitOnLoad.test.ts` 的空分类和可见性判据。2027-01-23 按上述场景复查，任一丢视角、裁起点或改变项目排序即重开。
