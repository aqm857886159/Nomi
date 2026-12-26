# 画布卡片的真实尺寸与视口接管

全图见 `docs/engineering/seams.json` 画布自适应、落点和底栏让位。对应 #316、#50、#271。

### 0. 一句话根因

布局拿到的只有种类，选区拿不到新建意图，控件拿不到平移状态，三处都在信息还不全时决定了结果。

### 1. 归类表

| 问题 | 直接原因 | 类 |
|---|---|---|
| 低倍选卡 | 卡片随视口缩小，缺少屏幕像素下限 | 尺寸单位 |
| 连加与批量落图 | 新卡是否有边不能说明谁要求移动视口 | 意图丢失 |
| 换模型 | 动画中途卡已进入视口，下拉仍可能卸载 | 时机 |
| 竖图改稿与分镜 | 独立改尺寸看不到邻居，按种类预排看不到比例 | 几何信息丢失 |

### 2. 为什么反复出现

旧测试用默认尺寸验收网格，静态 DOM 验收点击，遗漏从方卡到竖卡、从屏外到屏内的过程。按铁律 ⑫ 验收点击后的可编辑状态。⑩ 用实际画幅核对落图，⑪ 的模型选项清单没有变更。

### 3. 可验证预测

| 保持旧结构的预测 | 量具 |
|---|---|
| 381 方卡以 472 行距改成高 508 的竖图会压住 36 | 比较渲染矩形各轴净距 |
| 300 行距装不下高 520 的视频卡 | 3 个场景锚加 12 镜逐对比较 |
| 动画中途触发下拉 | 区分卡顶经过 500 和停在 120 时的点击 |

### #271 组内重叠与预览

旧整理测试要求整组同距平移，即使组内行距 77、卡高 133 也会通过。保留拖框的整体平移约束，整理改为先锁定原本无碰撞的卡，再用实际尺寸避让并写回成员和组框。验收同时检查 12 镜与 3 张参考图逐对分离、手排卡坐标完全不变、一次撤销恢复两者。旧卡头对比度测试要求挂载标签存在，改验中英文可编辑名称。灯箱按解码宽高验横竖画幅与未知尺寸。2027-01-09 复查以上断言和真实画布，失败即重开。

### 4. 靶子独立性

需求和样例来自用户。测试由实现者补写，按矩形边界和实际点击次数断言。没有独立桌面走查收据。没有查到修对反而掉分的证据。

### 5. 这一整块归谁（P0）

这一整块：画布卡片占位、批量行距与可见性。
归谁：electron/shared/canvas/canvasNodeLayout.ts:267 负责精确避让，同文件第 393 行负责分镜网格。渲染层通过 occupiedSize 注入实际占位。
我们哪里绕开了它：基线 src/workbench/generationCanvas/agent/applyCanvasToolCall.ts:427 在元数据组装前只传了种类，store 的改比例写入也没经过避让。

L1 复用 DOMRect 量屏幕位置。L2 沿用 [tldraw 的相机与文档分离](https://github.com/tldraw/tldraw/blob/main/packages/editor/src/lib/config/TLEditorSnapshot.ts)，新增意图只进会话。L3 复用 [React Flow 13.1.0 的视口变换](https://reactflow.dev/api-reference/utils/get-viewport-for-bounds) 和现有选择框。保留 canvas-selection-composer-viewport，固定像素的生成框和停靠浮层无法只用图坐标框住。2027-01-09 复查，原生 fitView 可同时容纳这两类边界时替换适配。

### 6. 三条路对比

| 方案 | 代价与风险 | 判断 |
|---|---|---|
| 接入 React Flow 13.1.0 的 fitView 全图适应 | 长剧会缩得过小，无法区分手动添加和后台计划 | 只沿用其变换 |
| 在组装完元数据后调用共享布局，按新增意图决定取景 | 改比例时可能移动发生碰撞的改稿卡，旧卡原位保留 | 推荐 |
| 删掉按种类预排后逐张插入 | 不需迁移，丢失锚卡行与镜头顺序 | 不选 |

### 7. 用户要权衡的核心

手动连加时允许缩小以保留前面的卡。后台计划不得改变正在看的位置。

## 特征测试清单

- `src/workbench/generationCanvas/store/canvasCardLayout.test.ts` 验证两种比例写入和分镜落图。
- `src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.test.ts` 验证手动连加与已连线批次。
- `src/workbench/generationCanvas/reactFlow/canvasViewportScale.test.ts` 验证低倍与原倍。
- `src/workbench/taskCenter/taskCenterFailureLead.test.tsx` 验证换模型。按本次任务限制未运行单测套件。
