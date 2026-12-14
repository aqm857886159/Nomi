# 方向检查：Agent 面板流式跟滚帧延迟与卸载前异步落盘竞态（RW 类根因复盘）

**这一处的全图在哪**：表外（涉及两条交接边界：① `AgentPanelV4Panel.tsx` / `useAgentPanelV4Data.ts` / `agentPanelV4Collapse.ts` 构成的流式消息列表渲染与自动贴底边界；② `workbenchProjectSession.ts` → `projectRepository.ts` → `localProjectStore.ts` → `projectPersistenceService.ts` → `electron/projects/repository.ts` 构成的项目状态卸载落盘与回读序列化边界）。

## 触发

- 本批提交同时命中 `AgentPanelV4Panel.tsx`、`useAgentPanelV4Data.ts`、`workbenchProjectSession.ts`、`projectPersistenceService.ts`、`projectRepository.ts`、`localProjectStore.ts` 及概念「Agent 面板流条目的身份（一次流式更新只重画变了的行）」「项目名（改名只有一个主人，内容保存不写名字）」「打开项目后哪些改动需要写入项目文件」的 14 天热点阈值。
- 复现事实：
  1. `tests/ux/agent-conversation-follow.walk.mjs` 中，`AgentPanelV4Panel.tsx` 依赖 `requestAnimationFrame` 执行流式跟滚，使流内容更新后出现 1 帧贴底滞后（基线 `maxGap` 达 `107px`）。
  2. `tests/ux/agent-panel-form.walk.mjs` 中，页面在提交表单后立即刷新，触发 `pagehide` / `beforeunload` 调 `flushPendingSave()`；因保存链路同步调用阶段先 `await readAsync`、`await stashQuarantineBeforeWrite` 且在队列忙碌时只排队不立即派发，`window.reload()` 在 `nomi:projects:save-async` IPC 发出前即卸掉页面，导致新表单状态丢失；同时尾段流式 `task` 卡在回合结束前被过早折叠成非运行态。

### 0. 一句话根因

两处热点都在「状态变化与边界动作之间的异步微任务间隙」失守：流式跟滚把本可同步完成的贴底延后到下一动画帧，卸载前落盘与重载回读把必要的同步上下文查询（`previousRecord`、`quarantine` 检查、持久化排空）拆成必须先 `await` 才能派发 IPC 的串行门槛。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / 场景 | 直接原因 | 类 |
|---|---|---|
| `ae3105e20` / `0b4901265` 等（`AgentPanelV4Panel.tsx` 与 `useAgentPanelV4Data.ts` 近期连续演进） | 流式跟滚依赖异步 `rAF`，且列表更新与内容高度变化（图片/表单展开）时未在布局阶段同步贴底；`computeFlowCollapse` 仅按工具收尾而未感知实时活跃尾巴 | 异步帧延迟与状态边界不同步类 |
| `968e0db7b` / `26cbfdf9c` 及本案 `agent-panel-form.walk.mjs` | `flushPendingSave()` 触发后 `saveProject()` 须先 `await readAsync` 与空 `quarantine` 盘存才能调用 `nomi:projects:save-async`，卸载窗口期直接丢写；且 `readProjectAsync` 未等前序异步写入排空 | 卸载前异步串行阻塞派发与读写序列化缺口类 |

### 2. 为什么这一类会一直出现

1. **视觉布局与滚动锚定脱节**：流式消息由 React `flow` 变更及内部图片/表单测量两次撑高，若仅在异步 `rAF` 里 `scrollToBottom`，在渲染 commit 之后到下一帧之前永远存在一帧未贴底窗口。
2. **异步读取门槛卡在 IPC 派发之前**：`pagehide` / `beforeunload` 只有同步事件回调窗口可以发出 `ipcRenderer.invoke`；只要在 `invoke('nomi:projects:save-async')` 之前插入 `await readAsync` 或无条件 `await stashQuarantineBeforeWrite`，卸载流程就会在微任务恢复前被销毁。

#### 三条体验铁律

| 铁律 | 适用性与归因 | 证据与落点 |
|---|---|---|
| ⑩ 说的=摆的 | **直接命中**：Agent 正在流式执行/提问后，用户看到列表没跟到底或刷新后表单丢失，与已呈现的工作态不一致。 | `src/workbench/ai/v4/AgentPanelV4Panel.tsx:321-413`、`src/workbench/project/workbenchProjectSession.ts:304-322` |
| ⑪ 能选到 | **不适用**：不涉及模型目录或能力选项清单生成。 | — |
| ⑫ 点了=以为的 | **直接命中**：用户未手动上滑时默认期望流内容始终贴底跟随；提交/刷新后期望已确认的运行与持久化状态被留存。 | `tests/ux/agent-conversation-follow.walk.mjs`、`tests/ux/agent-panel-form.walk.mjs` |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 只要在 `flushPendingSave()` 到 `nomi:projects:save-async` 之间再引入任意无条件 `await`（例如迁移校验或重复读取），`pagehide` 紧跟 `reload()` 必再次丢写。 | `pnpm exec vitest run src/workbench/project/workbenchProjectSession.saveReceipt.test.ts src/workbench/project/projectPersistenceService.test.ts` 与 `node tests/ux/agent-panel-form.walk.mjs` |
| 2. 若 `AgentPanelV4Panel` 只监听 `flow` 变化而忽略子元素异步撑高（如卡片展开/表单高度变化），流内高度突变仍会产生贴底缺口。 | `pnpm exec vitest run src/workbench/ai/v4/agentPanelV4Follow.test.tsx` 与 `node tests/ux/agent-conversation-follow.walk.mjs` |

### 4. 靶子独立性检查

- `tests/ux/agent-conversation-follow.walk.mjs` 与 `tests/ux/agent-panel-form.walk.mjs` 均属既有独立走查，测试「流式跟随时不落后、用户上滑即停、跨刷新留存与实时态呈现」，未修改任何断言口径。
- 单测 `agentPanelV4Follow.test.tsx`、`workbenchProjectSession.saveReceipt.test.ts`、`projectPersistenceService.test.ts`、`agentPanelV4Collapse.test.ts` 均独立验证不变量。

### 5. 这一整块归谁（P0）

这一整块：Agent 面板流式跟随与实时折叠状态投影，以及项目会话跨刷新卸载保存与回读排空机制。
归谁：src/workbench/ai/v4/AgentPanelV4Panel.tsx:321（唯一流式滚动容器与 `syncStickToBottomNow` 宿主）+ src/workbench/ai/v4/agentPanelV4Collapse.ts:82（唯一回合折叠纯函数）+ src/workbench/project/workbenchProjectSession.ts:304（唯一会话保存调度与卸载抢占点）+ electron/projects/repository.ts:257（主进程读取前排空唯一入口）。
我们哪里绕开了它：src/workbench/ai/v4/AgentPanelV4Panel.tsx:362 此前仅靠异步调度跟滚而未在 `useLayoutEffect` 与 `ResizeObserver` 同步贴底；src/workbench/project/workbenchProjectSession.ts:311 与 src/workbench/project/projectRepository.ts:362 此前未将内存 `previousRecord` 同步传入且无条件 `await` 空 quarantine 检查，阻塞了 `pagehide` 同帧发出保存 IPC。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 仅在个别走查里延长等待时间或跳过刷新 | 掩盖真缺陷 | **会**：真实用户流式跟滚继续掉帧、刷新继续丢数 | 高（用户数据丢失与体验退化） | 否 |
| **换一种做法（推荐）** | **① 在 `AgentPanelV4Panel` 用 `useLayoutEffect` + `ResizeObserver` 通过同一 `syncStickToBottomNow` 同步贴底（用户上滑则尊重 `followingRef = false`），并让 `computeFlowCollapse` 以 `live` 标志保住实时尾段；② `flushPendingSave` 同步透传 `previousRecord` 并跳过空 `quarantine` 的无谓 `await` 以便同帧派发保存 IPC，同时在主进程 `readProjectAsync` 读前统一 `drainWorkspacePersistenceWrites`** | 中 | **不会再以同类出现**：滚动贴底由布局/尺寸观测统一收口，卸载落盘消除了 `invoke` 前的可中断微任务等待，主进程读前统一排空写队列 | 已通过 4 组 Vitest 特征测试与相关真实 Electron 走查验证 | **是（协调定）** |
| 删掉 | 删掉自动跟滚或卸载保存防抖 | 不可接受 | 自动跟滚是对话核心体验，删卸载保存必丢最近编辑 | 破坏核心功能 | 否 |

### 7. 用户要权衡的核心

在不牺牲用户上滑自由度、项目改名唯一主人边界与旧项目保护的前提下，消除流式布局贴底的一帧滞后与页面卸载前异步保存的微任务阻塞窗口。

## 特征测试清单（动结构前先锁住）

- `src/workbench/ai/v4/agentPanelV4Follow.test.tsx`（锁住流内容更新与容器高度变化同步贴底及用户上滑释放跟随）
- `src/workbench/ai/v4/agentPanelV4Collapse.test.ts`（锁住 `live` 模式下尾段 `task` 卡片保活与历史折叠不变性）
- `src/workbench/project/workbenchProjectSession.saveReceipt.test.ts`（锁住 `pagehide` / `beforeunload` 立即透传 `previousRecord` 派发保存）
- `src/workbench/project/projectPersistenceService.test.ts`（锁住主进程 `saveProjectAsync` 与 `drainWorkspacePersistenceWrites` 串行一致性）
- `tests/ux/agent-conversation-follow.walk.mjs`、`tests/ux/agent-panel-form.walk.mjs`
