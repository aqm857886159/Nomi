# 方向检查：画布最下面永远一排（nomi-collab#222）

**这一处的全图在哪**：表外（不在 `docs/engineering/seams.json` 交接处表内，也没有 `self-written.json` 条目）。链路：`GenerationCanvasReactFlowOverlays` 摆两块底边条 → `CanvasNavigationStack`（看画布）与 `CanvasToolbar`（加东西）→ 右下角列 `GenerationWorkspace` 的收起态 Nomi 与时间轴小画面窗。

### 0. 一句话根因

两块底边条各自绝对定位，各写一个画布宽度数字（820、1160）去猜对方占多宽，于是同一条底边有三种排法。

### 1. 今天为什么有三种排法

| 画布宽 | 看到什么 | 谁决定的 |
|---|---|---|
| 窄于 820 | 两排：加东西那条抬到第二排 | `CanvasToolbar.tsx` 的 `ADD_BAR_SHARES_BOTTOM_ROW_MIN_STAGE_WIDTH` |
| 820 到 1159 | 一排，左边只有图标 | 两个阈值之间 |
| 1160 起 | 一排，左边多出四个字 | `CanvasNavigationStack.tsx` 的 `WIDE_NAV_LABELS_MIN_STAGE_WIDTH` |

Windows 1280 宽开着助手，画布 814，落在第一档；Mac 1440 开着助手是 974，落在第二档。所以看起来像两个系统两套界面。

### 2. 删掉哪一档以后就造不出第二排

删 820 那一档：判断、`stageWidth` 参数、抬起的定位类整段删。两组改成同一个网格行里的两个格子，第二排在结构上没有地方可写。1160 那一档一起删（四个字只在宽时出现，开关一下助手同一条东西就变样）。

### 3. 什么会证明这次判断错了

| 出现什么就算判断错了 | 谁来发现 |
|---|---|
| 任一画布宽下两组不在同一排、互相压住或伸进右下角 | `CanvasBottomRow.layout.test.tsx`（632、700、814、1100 四档量矩形） |
| 有人给底边条再加一个宽度判断 | 同一条测试在对应宽度红 |

### 4. 靶子独立性检查

测试挂的是产品的画布浮层入口、用现编样式、量浏览器算出来的矩形，不读源码类名，主线上 632、700、814 会红。盲区：右下角的 Nomi 和小画面窗不在浮层里，要靠真窗口走查量。

### 5. 这一整块归谁（P0）

这一整块：画布底边那一行怎么摆。归谁：唯一主人是 `src/workbench/generationCanvas/components/CanvasNavigationStack.tsx` 里导出的 `CanvasBottomRow`，只管位置（不另开文件、不新增自写登记）；两组各自的按钮仍归原组件。我们哪里绕开了它：此前没有主人，两个组件各摆各的。

**成熟实现对照（必填）**

| 层 | 谁 | 怎么避免 | 我们用上的 |
|---|---|---|---|
| L1 标准 | CSS Grid Level 1 的 `minmax()` 轨道尺寸 (`https://www.w3.org/TR/css-grid-1/#track-sizing`) | 放得下居中、放不下贴着排，由布局算法决定，不写断点 | 三格网格 `minmax(max-content,1fr) auto minmax(40px,1fr)` |

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 选了以后同一类还会不会出现 | 推荐 |
|---|---|---|---|
| 沿原方向修 | 把 820 调到别的数 | 会：按钮一增减数字就又不对 | 否 |
| 换一种做法 | 一个底边行、不写任何宽度判断 | 不会 | **推荐** |
| 删掉 | 去掉其中一组 | 不会，但创作者少了功能 | 否 |

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/components/CanvasBottomRow.layout.test.tsx`（主线红、改后绿）
- `src/workbench/generationCanvas/components/CanvasToolbar.moreMenu.test.tsx`

### 有流程时的追查

在 Windows 最小窗口的 644px 画布上，外框避开了右下角的 Nomi，流程选择器却伸进了它的范围。真窗口在时间轴收起、展开两种状态下均点不到。旧测试只量了外框，而且没有已保存的流程。补挂收起的 Nomi 和两份真实流程，修前 632px、644px 都能重现。现在让按钮平分可用宽度，选择器跟着图标命中区变化，「+」始终排在最后。测试逐个量左缘、中心和右缘，再切换两份模板，防止浏览器自动滚动掩盖问题。

### 折纸人接进同一排以后

单排布局原来只预留 40 px。折纸人的头宽由 `brandPlaces.mts` 决定，角落用 96 px，等人确认时还会说一句话。只按头像留位，在有话、已有流程或窄画布时都可能压到加号。

画布用 [CSS 锚点定位](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/anchor) 读取添加工具的实际右边缘。显示列表时没有这根锚，角落可以用整段宽度。右下方从这条边到右边距的空间放得下，就让纸人贴底，放不下就用 [反向换行](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/flex-wrap) 把纸人和话一起放到工具条上方。迷你预览保持在它们上面。两条工具的底边、纸人原有尺寸、现有动作与审批保持不变。

验收时直接量加号、流程和纸人的边缘，逐个验证按钮的中心和两侧。留得下时还要量纸人是否贴底。只遮住无交互的外框不能当作点不到，任一真实按钮被覆盖则失败。
