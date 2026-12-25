# 方向检查：项目库双击重排与重复打开（nomi-collab#250）

**这一处的全图在哪**：表外（项目库卡片点击 → `NomiStudioApp.openProject` → `hydrateProject` → `surfaceEpoch.commitCanvasRead` / `assertCurrent` → `markLibraryUsed`）。

### 0. 一句话根因

项目「最近打开」状态由展示层（`ProjectLibraryPage`）在点击瞬间同步写入，且点击入口未对同一项目的在飞打开做幂等锁，导致双击会先触发列表重排、再让第二次点击落到相邻项目或触发竞态重开。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `nomi-collab#250` 双击项目卡误开邻卡 / 竞态 | `ProjectLibraryPage.openProject` 调 `onOpenProject` 后立刻 `markLibraryUsed('project', projectId)`，触发 `nomi-library-usage-changed` 重排卡片；同时 `NomiStudioApp.openProject` 未拦同一项目的重复在飞点击 | 副作用写入早于提交边界 + 入口缺少同身份幂等锁（铁律 ⑫） |

### 2. 为什么这一类会一直出现

「最近使用」对 Prompt / Skill / Asset 都是同步完成动作，顺手写在面板点击处即可；但打开项目是跨 IPC、跨挂起与读盘的异步状态迁移，中间还有 `ProjectHydrationSupersededError` 顶替机制。把异步提交的副作用放进展示层点击回调，就打破了「只有主人确认提交后才更新派生排序」的边界。

#### 三条体验铁律

| 铁律 | 类根因回答 | 最小证据 |
|---|---|---|
| ⑫ 点了=以为的 | 双击同一项目卡时，预期是打开这张卡一次，而不是列表先跳动后误开别的项目或把自己顶掉 | `ProjectLibraryPage.filterAndActions.test.tsx` 与 `projectOpenDoubleClick.test.ts` |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 双击非首位项目卡时，第一次点击把该卡移到首位，第二次点击打到原本排在它前面的卡 | `ProjectLibraryPage.filterAndActions.test.tsx` 双击断言卡片顺序与 `localStorage` 不变 |
| 打开被通知 / 外部切换顶掉时，旧项目仍被记为「最近打开」 | `projectOpenDoubleClick.test.ts` 断言 `markLibraryUsed('project', hydrated.id)` 只位于 `surfaceEpoch.assertCurrent()` 之后 |

### 4. 靶子独立性检查

- 既有 `ProjectLibraryPage.filterAndActions.test.tsx` 没有覆盖双击与 `libraryDiscovery` 排序副作用；既有 `externalWriteWhileOpening.test.ts` 只守 `suspend → hydrate → commitCanvasRead → releaseUnlessCommitted` 顺序，没守 `markLibraryUsed` 与 `openProject` 幂等锁。

### 5. 这一整块归谁（P0）

这一整块：项目打开生命周期（点击防重入 + 提交后记录最近使用）
归谁：我们唯一的主人 `src/workbench/NomiStudioApp.tsx:299`（`hydrateProject` / `openProject`）
我们哪里绕开了它：`src/workbench/library/ProjectLibraryPage.tsx:266` 在 `onOpenProject` 返回前直接调用了 `markLibraryUsed('project', projectId)`，而 `src/workbench/NomiStudioApp.tsx:374` 缺少同项目在飞锁。

**成熟实现对照（必填）**　**L1** React 异步过渡/单一提交点模式（https://react.dev/reference/react/useRef ）；**L2** VS Code 最近打开工作区在窗口/工作区真正激活后才写入 history，不在列表点击回调提前重排（https://github.com/microsoft/vscode ）；**L3** 按钮防重复提交只在发起动作的唯一主人处维护 in-flight 状态，列表视图只派发意图。这里涉及项目切换的领域语义（`ProjectHydrationEpoch` 顶替与 `useProjectNotificationTarget` 外部跳转），因此收口在 `NomiStudioApp.tsx` 的既有单主人内，不引入额外库或第二份状态。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `ProjectLibraryPage` 里加延迟定时器或本地 `opening` 标志 | 双份状态、仍会在被顶掉或失败时记脏 recency | 会，通知/壳层入口与失败路径仍分叉 | 高 | 否 |
| 换一种做法 | 删掉 `ProjectLibraryPage` 的同步 `markLibraryUsed`，收口到 `NomiStudioApp.hydrateProject` 提交点之后，并在 `openProject` 加按 `projectId` 的 `openingProjectIdRef` 在飞锁（`finally` 按 `hydrationSequence` 清理，不拦 `hydrateProject` 外部顶替） | 极小改动（2 个生产文件） | 不会，recency 唯一主人只在 `surfaceEpoch.assertCurrent()` 后写入 | 低 | 是 |
| 删掉 | 删掉项目库「最近使用」排序 | 丢掉创作者常用项目置顶体验 | 不会，但损害体验 | 中 | 否 |

### 7. 用户要权衡的核心

把「最近打开」记录推迟到项目真正打开成功之后，换取双击同一张卡片时列表稳定、不误开邻卡且不产生同项目重复打开竞态。

## 特征测试清单（动结构前先锁住）

- `src/workbench/library/ProjectLibraryPage.filterAndActions.test.tsx`（点击/双击不写入 `localStorage`、不增加 `usageVersion`、不重排卡片）
- `src/workbench/project/projectOpenDoubleClick.test.ts`（`ProjectLibraryPage` 无 `markLibraryUsed`；`NomiStudioApp` 同项目锁、提交后写入 `markLibraryUsed`、按 `hydrationSequence` 清理、`useProjectNotificationTarget` 直连 `hydrateProject`）
- `src/workbench/capability/externalWriteWhileOpening.test.ts`（既有顺序守卫保持绿灯）
