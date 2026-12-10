# 方向检查：渲染层诊断结构化提取与 E2E 焦点隔离（RW 类根因复盘）

**这一处的全图在哪**：表外（`electron/main.ts` 主窗口调试工具拉起与 `src/desktop/rendererLog.ts` 结构化 IPC 错误读取均未单独登记进 `docs/engineering/seams.json`）。两条链路分别为：（1）诊断链路：`electron/shared/contracts/ipcResult.ts` + `electron/projects/projectsIpc.ts` 经 `IpcResultError('project-save-failed', { kind: 'workspace-busy' })` 回传结构化原因 → `electron/shared/contracts/ipcInvokeFailure.ts` (`readStructuredIpcFailure`) 统一解码 → `src/desktop/rendererLog.ts` (`ownFacts`) 与 `electron/logging/redact.ts` 脱敏落盘；（2）窗口聚焦链路：`electron/main.ts` (`isE2eModeEnabled`) → 主窗口 `openDevTools({ mode: 'detach' })` 与 `_quietWalk.cjs` 无干扰采样门岗。

## 触发

- `electron/main.ts` 近 14 天已有 4 个 `fix` 提交；`src/desktop/` 近 14 天已有 4 个 `fix` 提交（涉及 2 个文件）。
- 复现事实：
  1. `renderer-failure-diagnostics.walk.mjs` 中，`281b22cdd` 把 `nomi:projects:save-async` 切换到结构化 `IpcResultError` 返回，使写入 `error.message` 不再携带原始英文异常类名；而 `src/desktop/rendererLog.ts` 的 `ownFacts` 仅对 `written.message` 调用 `ipcInvokeFailure`，丢弃了 `error.reason` 中的 `kind: 'workspace-busy'`，导致诊断日志只剩 `Error msg#c0bcb25a`。
  2. `remove-background.walk.mjs` 中，`electron/main.ts:313` 在 `isDev`（`NOMI_DESKTOP_DEV=1`）时无条件 `mainWindow.webContents.openDevTools({ mode: 'detach' })`，即便处于 `isE2eModeEnabled()` 也会在启动期弹出独立 DevTools 窗口抢走 macOS 前台焦点，触发 `_quietWalk.cjs` 前台门岗报错。

### 0. 一句话根因

下游消费者各自直接解析扁平字符串或局部开发环境标志，绕开了既有的结构化契约解码器（`readStructuredIpcFailure`）与运行模式单一入口（`isE2eModeEnabled`），导致上游契约切换或 E2E 运行时边界失效。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `281b22cdd` → `renderer-failure-diagnostics` | `save-async` 改用结构化 `IpcResultError` 后，`rendererLog.ts` `ownFacts` 只读 `ipcInvokeFailure(written.message)`，丢失 `reason.kind='workspace-busy'` | 下游绕开结构化契约解析类 |
| `electron/main.ts:313` → `remove-background` | 仅判断 `if (isDev)` 就调用 `openDevTools({ mode: 'detach' })`，未排除 `isE2eModeEnabled()` | 运行模式守卫遗漏入口类 |

### 2. 为什么这一类会一直出现

1. **错误元信息被二次字符串解析覆盖**：`ipcInvokeFailure.ts` 已提供统一的 `readStructuredIpcFailure(error)` 同时兼容传统 `Error` 字符串前缀与结构化 `IpcResultError.reason`，但 `rendererLog.ts` `ownFacts` 历史代码只对剥壳后的 `written.message` 调 `ipcInvokeFailure`，把结构化 `reason` 丢在外面。
2. **Dev/E2E 窗口副作用未统一挂在 `isE2eModeEnabled()`**：`electron/mainWindowPresence.ts` 已经收敛了窗口显隐与后台规则，但 `electron/main.ts` 中的 `openDevTools({ mode: 'detach' })` 仍只读 `isDev`。

#### 三条体验铁律

| 铁律 | 适用性与归因 | 证据与落点 |
|---|---|---|
| ⑩ 说的=摆的 | **不适用**：改动发生在主进程窗口调试开关与渲染层离线诊断日志，不改变模型意图与参数面板。 | `electron/main.ts:313`、`src/desktop/rendererLog.ts` |
| ⑪ 能选到 | **不适用**：不涉及模型参数清单。 | — |
| ⑫ 点了=以为的 | **部分适用**：导出诊断包时「含锁忙原因且零路径泄露」与预期一致；E2E 静默走查期间后台运行不再突然弹出抢焦点的 DevTools。 | `tests/ux/renderer-failure-diagnostics.walk.mjs`、`tests/ux/remove-background.walk.mjs` |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 若继续靠往 `Error.message` 拼装文本而非复用 `readStructuredIpcFailure`，后续任何新增 `IpcResultError`（如磁盘满、权限拒绝）都会在诊断日志中变成裸 `Error msg#...`。 | `pnpm exec vitest run src/desktop/rendererLog.test.ts electron/logging/rendererLog.test.ts` |
| 2. 若新增仅在开发态拉起的辅助窗口/DevTools 时未判断 `!isE2eModeEnabled()`，macOS 静默走查会在随机时刻被新窗口抢走前台焦点。 | `node tests/ux/remove-background.walk.mjs`（确认 `_quietWalk.cjs` 前台焦点门岗 0 漂移） |

### 4. 靶子独立性检查

- `tests/ux/renderer-failure-diagnostics.walk.mjs` 与 `tests/ux/remove-background.walk.mjs` 均早于本次修复存在，分别验证「真实诊断包脱敏 + workspace-busy 真因」与「抠图白板 E2E + 前台静默窗口契约」，无任何放宽断言。

### 5. 这一整块归谁（P0）

这一整块：渲染层 IPC 结构化错误诊断映射与 E2E 模式下 Electron 主窗口调试副作用门禁。
归谁：electron/shared/contracts/ipcInvokeFailure.ts:138（`readStructuredIpcFailure` 唯一 IPC 失败解码器）+ src/desktop/rendererLog.ts:62（渲染层报错唯一日志桥）+ electron/mainWindowPresence.ts:1（`isE2eModeEnabled` 唯一 E2E 运行模式判断）。
我们哪里绕开了它：src/desktop/rendererLog.ts:69 仅对 `written.message` 调用字符串版 `ipcInvokeFailure` 绕开了结构化 `readStructuredIpcFailure(error)`；electron/main.ts:313 仅判断 `isDev` 绕开了 `isE2eModeEnabled()` 守卫。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `save-async` 报错文本里重新拼回 `'WorkspaceManifestLockBusyError'`；在 `remove-background` 走查里跳过前台焦点检查 | 极低 | **会**。违背 `IpcResultError` 结构化边界，且掩盖真实前台焦点抢占 bug | 破坏 IPC 错误契约与走查门岗可信度 | 否 |
| **换一种做法（推荐）** | **在 `src/desktop/rendererLog.ts` 统一调用 `readStructuredIpcFailure(error)` 解码结构化 reason 并映射到标准错误名/code；在 `electron/main.ts` 对 `openDevTools` 显式加 `!isE2eModeEnabled()` 守卫** | 低 | **不会再以同类出现**：两处都接入仓库既有唯一契约与守卫函数 | 需配套单测锁定结构化 `IpcResultError` 与渲染→主进程日志往返 | **是（协调定）** |
| 删掉 | 删掉 `rendererLog` 错误类名提取或删掉 dev 模式 DevTools 自动打开 | 低 | 诊断日志失去根因分类或影响本地研发调试体验 | 降低线上问题可排查性 | 否 |

### 7. 用户要权衡的核心

诊断日志必须走唯一结构化错误契约（`readStructuredIpcFailure`）与 E2E 调试工具静默门禁（`isE2eModeEnabled`），不能在下游用字符串拼接或裸 `isDev` 旁路。

## 特征测试清单（动结构前先锁住）

- `src/desktop/rendererLog.test.ts`（`IpcResultError` / `workspace-busy` 映射到 `WorkspaceManifestLockBusyError` 与 `code=workspace-busy`）
- `electron/logging/rendererLog.test.ts`（渲染层携带结构化 IPC 错误经日志桥脱敏落盘）
- `tests/ux/renderer-failure-diagnostics.walk.mjs`（真实触发 `project-save-failed` 并检验导出诊断 zip 内容）
- `tests/ux/remove-background.walk.mjs`（`NOMI_DESKTOP_DEV=1` 下静默 E2E 零抢焦点验证）
