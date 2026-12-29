# 时间轴的画面能有任意几行

**这一处的全图在哪**　拖、放、粘贴、让助手改 → 内核一次改完 → 有哪几行（`timelineTypes.ts`）→ 时间轴、预览、小窗、导出、存盘都读它。表外。

### 0. 一句话根因

画面只有固定两行（图片一行、视频一行），是因为「能有哪几行」写死在一张表里，而「谁盖住谁」又在预览、转场、导出里各数了一遍。想多放一行，先得改五处。

### 1. 归类表：bug → 直接原因 → 类

| 问题 | 直接原因 | 类 |
|---|---|---|
| 一镜往上拖，拖不出新的一行 | 行只有表里那三条，读项目时也按表建 | 行数写死 |
| 图片和视频不能首尾相接，图片总在视频下面 | 放哪一行看素材是图还是片，不看他拖到哪 | 行按素材分，不按先后叠放分 |
| 把一段图片换成视频，这一段自己搬到了另一行 | 换素材时按素材类型找行，找到了别的行就搬过去 | 同上 |
| 「上面盖住下面」每处各写各的 | 预览、转场、导出各自认 `imageTrack`、`videoTrack` 两个名字 | 一件事有几处主人 |

### 2. 为什么这一类会一直出现

⑫ 点了=以为的。他看到的是一行一行，拖到上面就该盖在上面；代码里却没有「第几行」这回事，只有「图片行」「视频行」。所以每来一个新动作（拖、粘贴、换素材、助手放一段）都要先猜该进哪条，猜法各写一份。

### 3. 什么会证明这次判断错了

| 出现什么就算判断错了 | 谁来发现 |
|---|---|
| 把一段往最上面、最下面或两行中间拖，松手没多一行，或落下的位置和松手前画的不一样 | `src/workbench/timeline/timelineRows.test.ts`、`tests/ux/timeline-drag-real-shape.walk.mjs` |
| 老项目里图片垫在视频下面的，打开以后哪一帧换了人 | `src/workbench/timeline/timelineRows.test.ts` 里的老项目逐帧对照 |
| 几行画面压在一起时，预览和导出的同一帧不是同一张 | `electron/export/ffmpegFiltergraph.integration.test.ts` |
| 存了再读，行数、先后、哪一段在哪行变了 | `src/workbench/timeline/kernel/timelineSavedForm.test.ts` 的随机操作 |
| 以后又有人写死行数 | `git grep -nE "'(video\|image)Track'" -- src electron` 只该出现在 `timelineTypes.ts` 和读写老文件的地方 |

### 4. 靶子独立性检查

「盖住」按成片里看见的那一帧核对，不拿内核自己数的层数当答案；老项目逐帧对照用一份另写的小算法（图片在下、视频在上、同一行后开的在上），不调用新代码。旧测试里「图片只能进图片行」「换成视频就搬行」这几条断言写的就是写死的那张表，跟着删。

### 5. 这一整块归谁（P0）

这一整块：时间轴有哪几行、哪一段在哪一行、谁盖住谁（自写登记 `timeline-edit-operations`）。
归谁：`src/workbench/timeline/kernel/timelineOperationRules.ts:149` 是唯一能改的地方，`src/workbench/timeline/timelineTypes.ts:125` 是唯一数「从下到上有哪几层」的地方。
我们哪里绕开了它：`preview/previewVideoStagePlan.ts`、`timelineTransition.ts`、`kernel/timelineReading.ts`、`timelinePanelBounds.ts`、`TimelinePanel.tsx` 原来各自按行名认上下，现在都问 `pictureStack` / `drawnRows`；`kernel/timelineSavedForm.ts` 按表建行，现在按文件里有什么建。

**成熟实现对照（必填）**

- [OpenTimelineIO 的 Stack](https://opentimelineio.readthedocs.io/en/latest/api/python/opentimelineio.schema.html#opentimelineio.schema.Stack)：成片就是一摞行，排在后面的盖住前面的，行里放什么素材不影响它在第几层。我们照这个次序，存盘时仍写回老名字，老版本打得开。
- [OpenCut](https://github.com/OpenCut-app/OpenCut)：拖到最外面或两行中间才新开一行，落进现有行不提示。交互照它，行的增减放在内核里一步做完，撤销一次全退。
- 行的先后不引新库：npm 上的 `timeline-ts` 0.19.1 行模型和我们的存盘格式对不上，理由见登记。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 换一种做法 | 行只分画面和声音，第几行看它排第几；谁盖住谁只在一处数；空行自己没 | 动存盘的读写，要拿真的老项目对 | 会从「新写一处按行名认上下」的地方冒出，上面第 3 节最后一行能搜出来 | 老版本打开再存会丢多出来的行，主行一段不少 | 是 |
| 沿原方向修 | 表里再加两条固定的「叠加行」 | 小 | 会：第三行还是拖不出来，图片视频照样分家 | 低 | 否 |
| 删掉 | 只留一行画面，叠放交给画布 | 创作者做不了画中画、垫底 | 不会 | 用户点名要的能力没了 | 否 |

### 7. 用户要权衡的核心

老版本（0.25.1 及以前）认不得多出来的行：打开没事，在里面改完再存，叠上去、垫下去的那几行会丢，主行一段不少。写进发版说明。

## 特征测试清单（动结构前先锁住）

- `src/workbench/timeline/timelineRows.test.ts`
- `src/workbench/timeline/kernel/timelineSavedForm.test.ts`
- `src/workbench/timeline/kernel/timelineFollow.test.ts`
- `src/workbench/timeline/kernel/timelineKernel.test.ts`
- `src/workbench/preview/previewVideoStagePlan.test.ts`
- `electron/export/ffmpegFiltergraph.integration.test.ts`
