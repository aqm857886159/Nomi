# 画布节点临时编辑会话与异步派生任务的状态归属

**这一处的全图在哪**：表外（画布节点临时编辑会话、异步派生运行权与瞬时视图态持久化边界，未纳入 `docs/engineering/seams.json` 现有交接处）

### 0. 一句话根因

临时编辑会话的回退基线挂在会被视口虚拟化卸载的组件局部 `useRef` 上、异步抠图的运行权在写回 `status`/`progress` 之后才检查、旧快照归一化入口绕开了共享的瞬时视图态摘除函数，三处都是**状态归属不在唯一会话 / 运行主人处**导致连修多轮仍反复漏口。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 白板视口移出重挂后按 Esc 无法恢复会话前状态，Undo 也不清草稿 | `InlineWhiteboard.tsx:80-84` 把 `initialSnapshotRef` 存在组件局部 `useRef`；React Flow 开启 `onlyRenderVisibleElements` 后，平移离屏会卸载组件而 `useWhiteboardSession` 保持会话开启，移回重挂时把已写入的草稿笔画与改大尺寸重新拍成「初始快照」 | 会话态错挂在视图实例生命周期上 |
| 抠图进行中切版本并启动新生成，旧版本抠图迟到失败把运行中的新生成打成 `success` 并清空进度条 | `useNodeImageEditing.ts:569-572` 在 `catch` 中先无条件执行 `updateNode(nodeId, { status: previousStatus, progress: undefined })`，到第 573 行才比对当前版本，从未检查该节点 `progress.runId` 是否仍归本次抠图所有 | 异步任务写回缺少运行所有权先验闸门 |
| 轻量快照归一化入口仍透传 `resultStackOpen` / `resultStackSide` | `workbenchPersistence.ts:13-33` 自行映射节点数组，未调用 `canvasGuards.ts:47` 的共享 `stripEphemeralNodeViewState` | 持久化边界多写口绕开共享清洗主人 |

### 2. 为什么这一类会一直出现

前几轮修补停留在「在故障现场补局部 ref / 补事后条件判断 / 补单点清理」：
1. 画布渲染层启用了可见元素虚拟化（`GenerationCanvasReactFlowViewport.tsx:302`），任何活过单次挂载周期的编辑基线（取消快照、原始缩放比、已存位图基线、首帧初始化标记）只要放在组件 `useRef` / `useState` 里，平移出屏再移回就会被静默重置。
2. 节点上可并发叠加本地异步派生任务（抠图、裁剪）与新一轮模型生成，二者共用同一个 `node.status` / `node.progress` 槽位；只要某条异步回调（进度、成功、失败）不以本次启动时签发的 `runId` 为写锁先验条件，后发任务就会被先发任务的迟到回执覆盖。
3. 会话态字段若不经单一清洗函数统一剥离，每多一个轻量加载/序列化入口就会重新漏出历史残留字段。

#### 三条体验铁律

| 铁律 | 适用性与结论 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用（本类问题不涉及意图抽取与模型参数投影） | — |
| ⑪ 能选到 | 不适用（本类问题不涉及模型能力清单与入口枚举） | — |
| ⑫ 点了=以为的 | **直接命中**：用户按 Esc 预期撤销整次白板会话改动、切换版本发起新生成后预期进度不受旧任务干扰、重开项目预期版本叠默认收起；此前三处交互实际观察与用户预期背离 | 见文末特征测试清单（虚拟化重挂后 Esc + Undo、迟到抠图失败/进度不覆写新运行、归一化剥离 `resultStackOpen`/`resultStackSide`） |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 白板开启并缩放或落笔后，缩放/平移画布让节点出视口再回到视口，不仅 Esc 失效，`resizeBoard` 也会按已改大的节点宽重算 `hostScale` 导致再次改比例尺寸跳变 | 在 `whiteboardEscapeCancel.test.tsx` 中模拟 `openWhiteboard` → 落笔 + 300ms 刷盘 + 改尺寸 → 卸载 `InlineWhiteboard` → 移动另一节点 → 重挂 `InlineWhiteboard` → 按 Esc → `undo()` |
| 2. 抠图进行中切版本并触发新生成，旧抠图在 `removeBackgroundBlob` 进度回调或迟到成功时同样会覆盖新生成的 `progress` / `status` / 主图 | 在 `NodeBelowFailureStrip.test.tsx` 中保持旧抠图 Promise 挂起，切版本并把节点置为 `status: 'running', progress.runId = 'gen-v1'`，再触发旧抠图进度/失败/成功回调，断言新运行状态未被篡改 |
| 3. 经 `normalizeGenerationCanvasSnapshot` 加载旧项目或模板数据时，`resultStackOpen` / `resultStackSide` 仍会透传进后续消费方 | 在 `generationCanvasStore.test.ts` 中对带 `resultStackOpen` / `resultStackSide` 的旧快照及模板调用 `normalizeGenerationCanvasSnapshot`，断言两字段均被摘除 |

### 4. 靶子独立性检查

- 本次缺陷复现来自独立评审对代码与内存状态机的直接推演，未复用前几轮实现线的假设；原有测试在白板测试里跳过卸载/重挂、在抠图测试里未叠加新生成运行态，导致测试全绿但真实路径仍坏。
- 未出现「修对了反而掉分」的先例；补齐的是此前完全缺失的虚拟化重挂与并发运行权特征测试，不放宽任何既有断言。

### 5. 这一整块归谁（P0）

这一整块：画布节点临时编辑会话与异步派生任务的状态归属
归谁：白板会话与取消基线唯一归 `src/workbench/generationCanvas/nodes/whiteboard/whiteboardSession.ts:6`（`useWhiteboardSession` + `openWhiteboard` / `closeWhiteboard`）；本地图片异步派生运行权归 `src/workbench/generationCanvas/nodes/useNodeImageEditing.ts:517`（每次启动签发唯一 `runId` 并在所有写回前校验所有权）；节点瞬时视图态剥离归 `src/workbench/generationCanvas/store/canvasGuards.ts:47`（`stripEphemeralNodeViewState` / `stripEphemeralTemplateViewState`）。
我们哪里绕开了它：`src/workbench/generationCanvas/nodes/whiteboard/InlineWhiteboard.tsx:80-84` 把取消快照与缩放基线放在组件局部 `useRef` 绕开了会话 store；`src/workbench/generationCanvas/nodes/useNodeImageEditing.ts:569-573` 在 `catch`（及进度/成功回调）未先验 `progress.runId === cutoutRunId` 就直接写 `updateNode`；`src/workbench/workbenchPersistence.ts:13-33` 归一化画布快照时未调用 `stripEphemeralNodeViewState` / `stripEphemeralTemplateViewState`。

**成熟实现对照（必填）**：
- **L1（通用状态管理 / 异步所有权）**：复用已在用的 Zustand 外部 store（[pmndrs/zustand](https://github.com/pmndrs/zustand)）承载跨虚拟化生命周期的会话态，并用单调 `runId` 代次租约（同 `AbortController` / 代次令牌模式）守住所有异步回调入口，无需引入额外状态机库。
- **L2（同类画布产品）**：[tldraw 的文档与会话快照分离](https://github.com/tldraw/tldraw/blob/main/packages/editor/src/lib/config/TLEditorSnapshot.ts) 将持久化文档态与会话态严格拆层，交互取消基线挂在编辑器会话而非单个 React 视图节点上。
- **L3（画布视口原语）**：复用已在用的 `@xyflow/react` 视口虚拟化（`onlyRenderVisibleElements`），遵循其「节点组件随时可能卸载重挂、不可在节点内部 ref 持有跨视图会话真源」的约束；保留自写的仅限 Nomi 领域内的白板节点编辑会话与版本堆叠语义。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `InlineWhiteboard` 里继续判断 `meta.whiteboardHasUnsavedChanges` 猜初始态，在 `catch` 里仅靠比对 `resultKey` 跳过部分写入 | 改动小但补丁叠加 | **会**：只要外框缩放后重挂、或同版本重启新生成、或旧抠图进度回调晚到，仍会破坏基线或覆写运行态 | 局部特例继续累积 | 不选 |
| 换一种做法 | 1）取消基线、原始缩放比、已存位图基线与首帧标记整体迁入唯一会话主人 `useWhiteboardSession`（`whiteboardSession.ts`，由 `openWhiteboard` 采集、`closeWhiteboard` / `releaseProject` 清理，删除 `InlineWhiteboard` 局部 `initialSnapshotRef`）；2）`useNodeImageEditing.ts` 统一签发 `cutoutRunId` / `editRunId`，进度/成功/失败写回前一律先验 `isOwnedRun()`，失权成功仅经 `appendNodeResultVersion` 保留版本不碰运行态；3）`workbenchPersistence.ts` 直接复用 `stripEphemeralNodeViewState` / `stripEphemeralTemplateViewState` | 补齐 `whiteboardSessionLifetime` 与 `PROJECT_SESSION_FIELD_ROLES` 登记，更新单测 | **不会**：`InlineWhiteboard` 物理上不再持有挂载期基线 ref；异步回调未持 `runId` 物理上无法改写 `status`/`progress`；持久化入口全部收口到同一剥离函数 | 需同步验证 `check:store-lifetime`、资产存活普查与既有白板单测 | **推荐** |
| 删掉 | 最小可删单位：关掉 React Flow `onlyRenderVisibleElements` 或移除白板内联取消恢复机制 | 长剧大画布节点数多时掉帧，或破坏用户按 Esc 取消草稿的既有体验 | 关闭虚拟化不能解决异步抠图运行权与持久化透传问题 | 画布性能回退或丢失核心取消能力 | 不选 |

### 7. 用户要权衡的核心

画布开启视口虚拟化与节点异步派生并行时，所有会话回退基线与任务运行权都必须绑定到会话/运行代次而非组件挂载周期，以确保平移出屏后按 Esc 仍能完整回退、迟到异步回执永不打断当前运行任务。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/nodes/whiteboard/whiteboardEscapeCancel.test.tsx`：覆盖 `openWhiteboard` → 落笔 + 300ms 刷盘 + 缩放 → 卸载 `InlineWhiteboard` → 移动另一节点 → 重挂 `InlineWhiteboard` → 按 Esc 完整恢复会话前位置/尺寸/元数据 → `undo()` 只撤另一节点而不复活已取消草稿。
- `src/workbench/generationCanvas/nodes/NodeBelowFailureStrip.test.tsx`：覆盖版本 A 发起抠图 → 切主图到版本 B → 版本 B 进入新一轮运行（`status: 'running', progress.runId: 'gen-v1'`）→ 版本 A 抠图迟到进度/失败，断言版本 B 保持运行态与原 `runId` 且零失败条。
- `src/workbench/generationCanvas/store/generationCanvasStore.test.ts`：覆盖 `normalizeGenerationCanvasSnapshot` 对历史节点与模板统一摘除 `resultStackOpen` / `resultStackSide`。
