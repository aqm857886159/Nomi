# 方向检查：遥测隐私开关与告知卡的状态单一真源收口（O-loop L4）

**这一处的全图在哪**：表外（涉及 `onboardingState.ts` 一次性迁移边界、`TelemetrySection.tsx` 设置隐私双开关面板与 `AgentPanelV4Consent.tsx` 空态告知卡三处与主进程 `telemetryIpc.ts` 的状态交接）。

### 0. 一句话根因

`onboardingState.ts` 的 `ensureTelemetryMigrated()` 把「0.24 渲染层本地标记一次性迁入主进程的幂等副作用」和「读取当前生效的 `TelemetrySettingsView` 状态」混成一个入口并用 `WeakMap` 永久缓存首次返回值，导致设置页 `refresh()` 与告知卡 `syncSettings()` 在主进程状态变更后反复读回启动时的过期快照。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 设置页点击「删除全部」或「查看摘要」后双开关显示回退为启动时的旧状态，再点可能把遥测反向打开 | `TelemetrySection.tsx:26` 的 `refresh()` 用 `migrated ?? await api.get()`，命中 `ensureTelemetryMigrated()` 在启动时永久缓存的旧结果 | 一次性迁移副作用返回值被当成持久状态缓存 |
| 关闭开关后关窗重开设置弹窗，开关显示重新跳回启动时的开启态 | 设置重挂时 `useEffect` 调 `refresh()`，继续命中同一份 `WeakMap` 启动快照而不读主进程 `api.get()` | 一次性迁移副作用返回值被当成持久状态缓存 |
| 告知卡弹出前（`disclosedRef=false`）用户在设置页关闭遥测，后续达成首次生成里程碑仍误弹告知卡并解锁 `markDisclosed` | `AgentPanelV4Consent.tsx:55` 用 `disclosedRef.current ? api.get() : ensureTelemetryMigrated()`，同步事件触发时仍读回旧快照（`decidedAt: null`） | 一次性迁移副作用返回值被当成持久状态缓存 |

### 2. 为什么这一类会一直出现

#1850 为把 0.24 渲染层 `localStorage` 问过标记迁入主进程单一真源（`telemetry.consent`），在 `onboardingState.ts` 引入了按 bridge 实例去重的 `ensureTelemetryMigrated()`；但为了少写一次 IPC 调用，让它直接返回 `Promise<TelemetrySettingsView | null>` 并把 Promise 永久留在 `WeakMap` 里。只要一个函数同时承担「只跑一次的初始化」和「返回可变状态视图」，所有后续走刷新路径的消费者都会拿到t=0的冻结快照，而单测若只测 `applyChoice`（直接用 `api.set()` 返回值覆盖局部 state）就会漏掉所有 `refresh()` 路径。

#### 三条体验铁律

- **⑫ 点了=以为的**：用户在设置页点击开关、点击「删除全部」或重开设置弹窗后，界面两个隐私开关显示的开/关状态必须 100% 等于主进程此刻真实生效的状态，绝不因后台缓存发生反向跳变。证据：`src/workbench/settings/TelemetrySection.test.tsx`、`src/workbench/ai/v4/AgentPanelV4Consent.test.tsx`、`tests/ux/telemetry-consent.walk.mjs`（中英双轨）及 `verify-nomi` 真窗读回。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 任何新增的遥测状态消费者（如状态栏、诊断导出卡或 Agent 面板新入口）一旦调用 `ensureTelemetryMigrated()` 取值，都会读到过期的启动状态 | `pnpm exec vitest run src/workbench/onboarding/onboardingState.test.ts` 与 `tsc --noEmit`（返回 `Promise<void>` 后编译期直接报错） |
| 在默认关闭（`opt-in`）或默认开启（`CN` / `US`）地区切换任意开关后点「删除全部」或重开设置，UI 开关均会与主进程失步 | `pnpm exec vitest run src/workbench/settings/TelemetrySection.test.tsx` 与 `node tests/ux/telemetry-consent.walk.mjs` |

### 4. 靶子独立性检查

- 夜跑在 `4bfdefa13` 上先独立抓出 `tests/ux/telemetry-consent.walk.mjs`（产品 bug）与 `tests/ux/telemetry-failure-reason.walk.mjs`（旧定位器过时）两条红灯，经 L1 对账与协调定案后派本线 L4 修复。
- 本线在动生产代码前先补齐目标单测与全组合走查断言，确认在「什么都不做」版本上稳定判红，修复后全绿。

### 5. 这一整块归谁（P0）

这一整块：遥测隐私同意、一次性旧标记迁移与当前生效设置视图的跨进程状态读写边界（概念 `telemetry.consent`）。
归谁：唯一主人为主进程 `electron/telemetry/telemetrySettings.ts:101`（`writeTelemetrySettings` / `readTelemetrySettings`），经 `electron/settings/telemetryIpc.ts:21`（`nomi:settings:telemetry-get`）对外提供实时读视图。
我们哪里绕开了它：`src/workbench/onboarding/onboardingState.ts:171` 将一次性迁移 `ensureTelemetryMigrated()` 的返回值缓存在渲染层 `WeakMap` 中，而 `src/workbench/settings/TelemetrySection.tsx:26` 与 `src/workbench/ai/v4/AgentPanelV4Consent.tsx:55` 用该缓存返回值顶替了向主进程 `api.get()` 要实时状态。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `removeAll()` 或 `applyChoice()` 后手动调「清除 `ensureTelemetryMigrated` 缓存 / 强制刷新」参数 | 每个写入口都要记得清缓存，跨组件或主进程侧状态变化仍会漏清 | 会：任何漏加清缓存调用的入口继续读脏快照 | 高（隐私状态失步） | 不推荐 |
| 换一种做法 | 源头单源化（`type-or-schema` + `route-deletion`）：`ensureTelemetryMigrated()` 签名改为 `Promise<void>`，只保证迁移完成不返回状态；所有渲染层消费者（`TelemetrySection.tsx`、`AgentPanelV4Consent.tsx`）统一 `await ensureTelemetryMigrated()` 后读 `api.get()` | 仅改动 3 个渲染层生产文件共十余行，零新依赖、零界面改动 | 不会：TypeScript 类型层面物理禁止把迁移函数当状态源，状态读取唯一走主进程 `api.get()` | 低（单测与中英走查全绿） | **推荐（协调已拍板）** |
| 删掉 | 直接删掉 `ensureTelemetryMigrated()` 0.24 渲染层标记迁移 | 0.24 曾点过拒绝且无设置文件的老用户升级后会丢失拒绝记录 | 违反隐私升级承诺（`telemetryConsent.test.ts` T7/老用户保护） | 不可接受 | 不推荐 |

### 7. 用户要权衡的核心

把「一次性旧数据迁移」与「当前隐私状态读取」在类型与边界上彻底拆开：多一次微秒级本机 `api.get()` IPC，换取任何时刻界面隐私开关 100% 忠实反映主进程真实状态。

## 特征测试清单（动结构前先锁住）

- `src/workbench/settings/TelemetrySection.test.tsx`（双开关联动 + 迁移 `enabled:true` 删除后主进程变 `disabled` 刷新必为 `disabled` + `opt-in` 开启后删除刷新保持开启）
- `src/workbench/ai/v4/AgentPanelV4Consent.test.tsx`（4 种地区/老用户告知形态 + 告知前设置页关闭遥测跨组件同步读 `api.get()` 不再误弹卡）
- `src/workbench/onboarding/onboardingState.test.ts`（`ensureTelemetryMigrated` 同一 bridge 幂等返回 `void` 且失败清缓存可重试）
- `tests/ux/telemetry-consent.walk.mjs`（中英双轨：`(true,false)` 查看摘要刷新、`(true,true)` 删除全部刷新、`(false,false)` 重开设置刷新全组合对账）
- `tests/ux/telemetry-failure-reason.walk.mjs`（中英双轨：双开关开启后失败生成出站事件 `isProblemIdentity` 与隐私零泄漏）
