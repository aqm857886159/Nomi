# 方向检查：设置抽屉自检交接单与退出路由（2026-12-21）

**这一处的全图在哪**：表外（设置 → 模型抽屉与持久交接队列边界，涉及 `OnboardingDrawer.tsx`、`ModelSettingsPageSurface.tsx`、`IntegrationSelfCheckPanel.tsx`、`handoffQueue.ts`、`useIntegrationSelfCheckNotice.ts`）。

### 0. 一句话根因

`IntegrationSelfCheckPanel` 绕开统一子页壳 `ModelSettingsPageSurface` 独立渲染、仅在成功分支确认持久交接单，且队列删除后不广播变更、背景通知未同步移除，导致自检失败或读取失败后用户被永久困在无返回入口的页面并残留僵尸提示。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| PR #2177（ComfyUI 自检失败无返回） | 独立 `<section>` 无返回按钮与 `Escape` 链；仅成功路径调用 `integrationHandoffAck` | 子页绕开统一返回页壳 |
| 自检失败仍可点「开始自检」 | 未将失败投影写回本地 `session`，仍按旧 `ready_to_certify` 版本允许重复提交 | 终态未回写 UI 状态 |
| 读取会话失败时卡死 | 返回按钮误跟 `!session` 禁用 | 退出路径依赖业务数据加载 |
| 退出后仍残留右上角通知 | `handoffQueue.ts` ack/retire 未广播；`useIntegrationSelfCheckNotice.ts` 删除 `announced` 未调 `notify` 撤回 | 队列变更与消费者失步 |
| 无匹配地址时跨供应商跳错 | `resolveSelfCheckBackNavigation` 在 `sessionBaseUrl` 未命中时仍用 `matches[0]` 匹配同名模型 | 身份缺失时跨作用域猜测 |

### 2. 为什么这一类会一直出现

`src/ui/onboarding/` 内 13 个非首页视图中，12 个走了带 `onBack` 与 `data-model-settings-back` 的统一页壳，唯独异步交接单驱动的 `IntegrationSelfCheckPanel` 是特例直出 `<section>`；原来的 `manualCertificationBoundary.test.ts` 只测「导入是否进交接单」，没有覆盖「任意非首页分支必须走带返回页壳、失败/空会话也可退出、确认失败不假退」。

#### 三条体验铁律

| 铁律 | 适用性 | 最小证据 |
|---|---|---|
| ⑫ 点了=以为的 | 适用 | 点击「返回修改设置」/页头返回/按 `Esc` 必须撤掉交接单、不误启用工作流、回到原实例/工作流并清掉右上角提示（`IntegrationSelfCheckPanel.test.tsx` + 真实 Electron 中英复现） |

### 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证 |
|---|---|
| 未来新增其他持久交接页或子视图若绕开 `ModelSettingsPageSurface`，再次出现无法返回与 `Escape` 失效 | `npx vitest run --maxWorkers=1 src/ui/onboarding/onboardingDrawerExitContract.test.ts` 动态 AST 扫描全部非首页分支 |
| 其他消费者（AI 接入区、全局提示）因队列删改无广播而持续展示已失效交接单 | `npx vitest run --maxWorkers=1 electron/integrationCertification/handoffQueue.test.ts src/workbench/capability/useIntegrationSelfCheckNotice.test.tsx` |

### 4. 靶子独立性检查

- 本次修复前已先在真实 Electron 窗口复现无返回/僵尸提示症状，并由独立盲审 `REV-SELFCHECK-01` 发现未匹配地址时跨供应商误跳；修复后由 `REV-SELFCHECK-02` 复审 `PASS`。
- 退出门岗 `onboardingDrawerExitContract.test.ts` 直接基于 TypeScript AST 枚举 `OnboardingDrawer.tsx` 的返回分支，不依赖手抄清单。

### 5. 这一整块归谁（P0）

这一整块：设置 → 模型抽屉的非首页子视图导航与持久接入交接单生命周期
归谁：仓库唯一子页壳 `src/ui/onboarding/ModelSettingsPageSurface.tsx:6`、路由纯函数 `src/ui/onboarding/modelSettingsNavigation.ts:102`、主进程交接队列 `electron/integrationCertification/handoffQueue.ts:145` 与统一通知入口 `src/ui/notificationPolicy.ts:23`
我们哪里绕开了它：`src/ui/onboarding/IntegrationSelfCheckPanel.tsx:25`（修前）绕开 `ModelSettingsPageSurface` 直出裸 `<section>` 且仅在成功时 ack；`src/workbench/capability/useIntegrationSelfCheckNotice.ts:36`（修前）删除 `announced` 却未调用 `notify` 撤回；`electron/integrationCertification/handoffQueue.ts:185,194`（修前）ack/retire 后未调用广播

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修（PR #2177 原方案） | 只在裸 `<section>` 底部加一个返回按钮 | 小 | 会：`Esc` 不通、无会话仍禁用、ack 失败被 1s 轮询劫持、僵尸提示残留、跨供应商跳错 | 中 | 否 |
| 换一种做法（本次方案） | 收口进唯一页壳 `ModelSettingsPageSurface` + `notifyHandoffSubscribers` 统一广播 + `resolveSelfCheckBackNavigation` 确定性回退 + AST 退出普查门岗 | 需提取 `useIntegrationHandoffs.ts` 与 `useOnboardingCatalogActions` 控制抽屉体积 | 结构消灭：新非首页视图漏页壳或漏退出会被 `onboardingDrawerExitContract.test.ts` 直接拦红 | 低 | **是** |
| 删掉 | 删掉自检确认屏 | 无法给创作者呈现免费自检范围与失败原因，违背用户可见确认需求 | 破坏现有自检流程 | 高 | 否 |

### 7. 用户要权衡的核心

统一收口到共享页壳并补齐广播与自动门岗，比只贴一个按钮多改几处，但一次性消灭自检死胡同、多实例误跳、僵尸提示以及未来同类漏退出回归。

## 特征测试清单（动结构前先锁住）

- `src/ui/onboarding/IntegrationSelfCheckPanel.test.tsx`
- `src/ui/onboarding/onboardingDrawerExitContract.test.ts`
- `src/ui/onboarding/modelSettingsNavigation.test.ts`
- `src/ui/onboarding/manualCertificationBoundary.test.ts`
- `electron/integrationCertification/handoffQueue.test.ts`
- `src/workbench/capability/useIntegrationSelfCheckNotice.test.tsx`
