# 方向检查（RW）：分镜编辑器执行闸、补丁归并、单帧槽选择器与下拉边界

**这一处的全图在哪**：`docs/engineering/seams.json` 中的 `window-shell-layout`（含 `src/design/NomiSelect`）及分镜行参数/参考条归属（`src/workbench/creation/storyboard/shotRow/`、`ShotComposerBar`、`src/workbench/assets/AssetReference`）。

### 0. 一句话根因

分镜编辑器在多轮迭代中将交互状态与出站校验分散在多个适配层（`StoryboardShotTable.onUpdate` 丢弃伴随字段、`StoryboardShotRow`/`storyboardRowActions` 遗漏 `missing-required` 单行阻断、`AssetReference` 在存在 `addEntry` 时屏蔽空单帧格自己的选择器、`NomiSelect` 长菜单跳过视口夹紧且 `keepMounted` 保留旧 `scrollTop`），导致表面状态与真实出站/可见性脱节。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `storyboard-table-phasec`：`@` 退绑后参考缩略图不消 | `StoryboardShotTable.onUpdate` 当 `typeof patch.prompt === 'string'` 时只向 `updateShotAt` 传入 `promptSegments`，静默丢弃同批 `referenceBindings` | 局部补丁分叉丢失伴随字段 |
| `storyboard-table-exec`：镜 3 红态 `缺输入图参考` 点生成仍按 `t2i` 出站 | `StoryboardShotRow` 仅对 `done/locked/recoverable` 隐藏生成按钮，`StoryboardPlanEditor.onGenerateRow` 与 `generateShotRow` 未校验 `missing-required` / `missingRequiredSlots` | 批量判据与单行执行入口不一致 |
| `relay-capability-projection`：有 `addEntry` 时点空 `[data-asset-slot]` 无反应 | `AssetReference.tsx:227` 以 `plusKey !== MERGED_ARRAY_KEY` 拦截单帧槽 `AssetPickerPopover`，而 `addEntry` 恒使 `plusKey === MERGED_ARRAY_KEY` | 合并入口与具名单帧入口条件互斥错误 |
| `storyboard-confirm-selection`：`Default model` 选项在视口外（`y = -221.5`） | `NomiSelect` 仅对 `showWhole` 挂 Floating UI `size`，且 `keepMounted` 关闭时未清 `optionsRef.current.scrollTop` | 通用浮层未统一受视口/重开归零约束 |
| `storyboard-narrow-row`：英文空占位 `placeholderSpill = 17` | `TIPTAP_PLACEHOLDER_CLASSES` `::after` 用 `margin-bottom:-1lh`，2 行占位时 `::after` 盒仍向 `<p>` 底外探出 1 行 | 行高伪元素排版盒溢出 |

### 2. 为什么这一类会一直出现

UI 呈现（禁用态、下拉几何、占位高度）与能力/执行动作由各自独立的条件分支维护，缺乏单一真源投影与伴随回归测试：批量排除 `missing-required` 时未把同一 `missingRequiredSlots` 判据接到单行按钮与 `generateShotRow`；`NomiSelect` 对长/短菜单与 `keepMounted` 各自做了特判；`StoryboardShotTable.onUpdate` 对 `prompt` 走了提前 `return` 的旁路。

#### 三条体验铁律

| 铁律 | 回答 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 分镜与画布节点上「`missing-required` 不出站」「`@` 绑定/退绑与参考条一致」已由真实链路钉死，待独立验收复核 | `applyShotRowPatch.test.ts`、`generateShotRow.missingRequired.test.ts`、`storyboard-table-phasec.walk.mjs`、`storyboard-table-exec.walk.mjs` |
| ⑪ 能选到 | 点击具名空单帧槽或超过 8 项的模型菜单首项均可真实点选、不越出视口且不残留滚动偏移 | `AssetReference.test.ts`、`NomiSelect.wholeRows.test.ts`、`relay-capability-projection.walk.mjs`、`storyboard-confirm-selection.walk.mjs` |
| ⑫ 点了=以为的 | 点「特写」写回胶囊、点单帧 `+` 弹出该槽选择器、缺必填槽行禁用生成且 `Meta+Enter` 零出站 | 7 条目标走查实跑通过记录及逐帧截图核对 |

### 3. 不改结构话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证 |
|---|---|
| 任何新的 `PlanShotPatch` 若同时携带 `prompt` 与其他元数据字段（如 `durationSec` / `params`）经旁路 `onUpdate` 写入，都会静默丢失伴随字段 | `pnpm exec vitest run src/workbench/creation/storyboard/shotRow/applyShotRowPatch.test.ts` |
| 只要分镜单行生成与画布批量使用两套不同的可运行判据，就会再次出现「批量跳过但单行放行出站」 | `pnpm exec vitest run src/workbench/creation/storyboard/exec/generateShotRow.missingRequired.test.ts` |
| 任何 `keepMounted` 下拉在未清 `scrollTop` 时再次打开，首项都会停在视口上方负坐标 | `node tests/ux/storyboard-confirm-selection.walk.mjs` |

### 4. 靶子独立性检查

- 7 条走查均源自 `origin/main` 既有夜间失败线，非为自证新建；过时定位器仅按现役拍板（`09-30 storyboard.shot-outbound.json`、`11-02 StoryboardOnlyWhatWorks.board.json`、`11-12 ModeBar.board.json`、`805096d41`/`0fc4768fb`）与当前设计字典（`uiText`）同步，未放宽任何断言阈值或删减零出站/零越界校验。

### 5. 这一整块归谁（P0）

这一整块：分镜行状态机与出站守卫、局部补丁归并、单帧槽选择器及浮层边界控制
归谁：分镜出站守卫唯一真源 `src/workbench/creation/storyboard/shotRow/shotRowModel.ts`（`missingRequiredSlots`）与 `src/workbench/creation/storyboard/exec/storyboardRowActions.ts`；局部补丁归并 `src/workbench/creation/storyboard/shotRow/applyShotRowPatch.ts`；浮层几何由 `@floating-ui/react`（`size` 中间件）+ `src/design/anchoredPopoverPlacement.ts`（`fittedOptionsHeight`）承接；参考槽宿主 `src/workbench/assets/AssetReference.tsx`
我们哪里绕开了它：`StoryboardShotTable.tsx:511` 曾对 `patch.prompt` 单独分支而吞掉 `referenceBindings`；`StoryboardShotRow.tsx:464` / `StoryboardPlanEditor.tsx:405` / `storyboardRowActions.ts:235` 绕开了 `missingRequiredSlots`；`AssetReference.tsx:227` 用 `plusKey !== MERGED_ARRAY_KEY` 绕开了单帧槽自己的 `isOpen`；`NomiSelect.tsx:223` 曾仅在 `showWhole` 时挂 `size` 且关闭时未清 `scrollTop`；`tiptapPlaceholderClasses.ts:48` 用 `margin-bottom:-1lh` 留下了溢出盒

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 各补丁抽成单源函数（`applyShotRowPatch`）并用共享真源 `missingRequiredSlots` 封住 UI + 键盘 + action 三层；统一 `NomiSelect` 全量 `size` 与关闭归零；解除 `AssetReference` 单帧误拦截；修正 `::after` `margin-top:-1lh` | 改动集中在既有主人与分镜边界文件，需配合特征单测与 7 条全量走查 | 只要新入口复用 `applyShotRowPatch` / `missingRequiredSlots` / `NomiSelect`，同类不会复发；风险在未来新增绕过 `applyShotRowPatch` 的直接 `updateShotPrompt` 调用 | 低，已通过 119 条单测与 7 条 Electron 走查实测 | 推荐 |
| 换一种做法 | 将 `StoryboardShotTable` 行内更新全部并入统一 reducer 动作、或重写 `NomiSelect` 为全新无 `keepMounted` 弹出层 | 影响 27 处调用方及窗口化性能契约（`StoryboardShotTable.windowing.test.ts`） | 可消掉 `patch.prompt` 分支，但超出 Batch D 范围且有性能回归风险 | 中高 | 不推荐 |
| 删掉 | 删掉 `keepMounted` 优化或删掉 `PromptSkeletonSegments` 占位双盒 | 重开大模型列表重构造 200+ 节点卡顿，或退回中文/英文长占位直接溢出行卡的回归 | 原占位问题与性能问题立刻复发 | 高 | 不推荐 |

### 7. 用户要权衡的核心

以最小单源收口（`applyShotRowPatch`、`missingRequiredSlots` 贯穿 UI 到 action、`NomiSelect` 统一视口夹紧与重开归零）修完 5 个产品真实缺陷并同步 7 条夜间走查，不重构无关模块也不引入额外运行时开销。

## 特征测试清单（动结构前先锁住）

- `src/design/NomiSelect.wholeRows.test.ts`（6 tests）
- `src/workbench/assets/AssetReference.test.ts`（15 tests）
- `src/workbench/creation/storyboard/shotRow/applyShotRowPatch.test.ts`（3 tests）
- `src/workbench/creation/storyboard/exec/generateShotRow.missingRequired.test.ts`（2 tests）
- `src/workbench/creation/storyboard/exec/storyboardExec.test.ts`（26 tests）
- `src/workbench/creation/storyboard/shotRow/StoryboardShotRow.structure.test.ts`（14 tests）
- `src/workbench/creation/storyboard/shotRow/ShotComposerBar.imageMode.test.ts`（2 tests）
- `src/workbench/creation/storyboard/shotRow/shotReferenceSlots.test.ts`（35 tests）
- `src/workbench/creation/storyboard/shotRow/shotRowModel.test.ts`（5 tests）
- `src/workbench/creation/storyboard/shotRow/PromptSkeletonSegments.test.ts`（3 tests）
- `src/workbench/creation/storyboard/StoryboardShotTable.windowing.test.ts`（8 tests）
