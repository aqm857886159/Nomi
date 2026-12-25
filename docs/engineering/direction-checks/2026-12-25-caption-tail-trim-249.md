# #249 方向检查｜镜头尾巴裁短后，原本整条在镜内的字幕仍留在镜内

- 触发：`node scripts/fix-churn.mjs src/workbench/timeline/kernel/timelineFollow.ts` 命中——文件近 14 天 4 个 fix、目录 `src/workbench/timeline/kernel/` 近 14 天 22 个 fix、概念「改时间轴内容与存盘读写」近 14 天 19 个 fix、自写登记 `timeline-edit-operations`（`under-review`，`reviewBy: 2027-01-19`）近 30 天 23 个 fix。
- 关联问题：`nomi-collab#249`（末镜 `90-180`、字幕 `100-140`，右裁到 `90-120` 后字幕仍拖到 `140`，末尾多出 20 帧空镜和字幕）。

**这一处的全图在哪**　表外（沿用 [2026-12-22 复盘](2026-12-22-timeline-edit-rules-one-home.md) 的时间轴单内核结构）。所有拖边、`trim`（含 `ripple`）、`source-window` 都经 `src/workbench/timeline/kernel/timelineOperationRules.ts:399` 进入 `src/workbench/timeline/kernel/timelineFollow.ts:140` 的 `followShots`，再调用 `fitCaption`。注：当前 `src/workbench/timeline/timelineShortcuts.ts:53,150` 中 `W` 映射到 `remove-right`（按播放头删右侧片段），并非裁剪单段尾巴；本次只按 `#249` 裁定修唯一跟随边界 `fitCaption`。

### 0. 一句话根因

`fitCaption` 只在字幕起点落出新镜范围时才挪动字幕，丢失了「原本整条就在这一镜里」的归属判断，导致镜尾裁进字幕中间时字幕尾巴漏到镜外。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `252301b0bb`（初版 followShots） | `fitCaption` 在 `caption.startFrame < shot.endFrame` 时直接原样返回，未区分「原本整条在镜内」与「原本就跨镜」 | 归属边界信息丢失 |
| `nomi-collab#249` | 右裁把 `90-180` 裁到 `90-120`，`100-140` 的字幕尾巴未收回到 `120` | 同上 |
| `timelineFollow.test.ts:197,199` | 旧的 `TRIM_RIPPLE` 用例把 `tb 110-160` 漏到 `c 150-250` 视作正常 | 旧断言未锁住镜尾不变量 |

### 2. 为什么这一类会一直出现

`Rider` 类型只记录了新镜头 `shot`，没有保留操作前的原归属镜头 `owner`，因此 `fitCaption` 看不到 `was.endFrame <= owner.endFrame`，只能在「一律不动」和「一律裁到镜尾」之间二选一，漏掉了「原本整条在镜内、尾巴被裁进中间」这一情形。同时随机属性测试第 530 行只校验 `startFrame` 还在 `ownerNow` 内，没校验原整条在镜内的字幕 `endFrame <= ownerNow.endFrame`。

体验铁律：落在 **⑫ 点了＝以为的**（裁短镜头后预览与时间轴上字幕不该留在已裁掉的空镜上）。⑩ 参数一致性、⑪ 模型可选项不适用。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| `trim`、`source-window`、`trim` + `ripple` 在镜尾裁进字幕中间时继续漏出空镜或压到下一镜 | 在 `timelineFollow.test.ts` 的 `TRIM` / `TRIM_RIPPLE` 表中跑 7 条回归用例及随机测试 |
| 仅改为「一律裁到镜尾」会误裁原本跨镜或刻意拖出片尾的独立字幕 | 校验「跨镜」与「片尾独立字幕」两条回归用例不变且不进回执 |

### 4. 靶子独立性检查

问题由 Windows 独立实测（`nomi-collab#249`）发现并由协调拍板规则；7 条回归用例直接对应 `#249` 的全部边界（末镜、后有镜头、不足半秒补齐、碰镜首封顶、原字幕短于半秒不拉长、跨镜不动、片尾独立字幕不动），「什么都不做」和「一律裁到镜尾」都会变红。

### 5. 这一整块归谁（P0）

这一整块：镜头改动后字幕如何跟随、收进或保留跨镜边界。
归谁：我们唯一的主人 `src/workbench/timeline/kernel/timelineFollow.ts:104`（`fitCaption` / `followShots`）；编辑语义对照 OpenTimelineIO `editAlgorithm.h`（https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h ）。
我们哪里绕开了它：`src/workbench/timeline/kernel/timelineFollow.ts:89,106` 的 `Rider` 未携带 `owner`，`fitCaption` 拿到 `caption.startFrame < shot.endFrame` 就提前返回，未判断原字幕是否整条在 `owner` 内。

**成熟实现对照**：L1 OpenTimelineIO 的轨内时间映射不维护跨轨漫剧字幕归属语义；L2 NLE（DaVinci Resolve / Premiere）区分附着于单镜的字幕与跨镜独立轨，前者随镜尾裁剪；L3 本仓所有编辑入口（手拖、Agent、`source-window`）已收口于 `timelineOperationRules.ts:399`。自写登记 `timeline-edit-operations`（`under-review`，`reviewBy: 2027-01-19`）因按镜头的漫剧字幕跟随、花钱语义与单步撤销约束目前不能直接换为第三方库，到期前评估 OpenTimelineIO/现成编辑内核可复用部分。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `fitCaption` 传入 `owner`（`Rider.owner`）并复用同一 `halfSecond` 常量，仅对原整条在镜内的字幕收回镜尾 | 改动集中在 1 个函数 + 1 个字段，需更新 2 条漏尾的旧 `TRIM_RIPPLE` 断言 | 同一入口覆盖拖边、`trim`、`ripple`、`source-window`，随机属性测试同步守住 `endFrame` | 低（本机无 `node_modules`，待装依赖跑 Vitest 确认） | **是** |
| 换一种做法 | 接入 OpenTimelineIO 等现成库替换 `timeline-edit-operations` | 需另迁跨轨字幕归属、中文/英文回执与老项目兼容，超出 `#249` 范围 | 若库无跨轨归属仍需自写适配层 | 高（单 PR 爆炸半径大） | 否（按 `reviewBy: 2027-01-19` 统一评审） |
| 删掉 | 删掉 `fitCaption` 对尾巴的处理或一律裁到镜尾 | 前者保留 `#249` 缺陷，后者误裁跨镜与片尾独立字幕 | 破坏创作者刻意放的字幕 | 高 | 否 |

### 7. 用户要权衡的核心

原本整条在镜内的字幕随镜尾收紧并尽量保留半秒可读时长，原本就跨镜或拖出片尾的独立字幕原样保留，一步撤销全回来。

## 特征测试清单

- `src/workbench/timeline/kernel/timelineFollow.test.ts`：`TRIM` 新增 7 条 `#249` 回归用例，`TRIM_RIPPLE` 修正 2 条漏尾断言，随机属性测试第 530 行新增 `endFrame <= ownerNow.endFrame` 不变量检查。
