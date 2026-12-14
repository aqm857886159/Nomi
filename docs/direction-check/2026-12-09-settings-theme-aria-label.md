# 方向检查（RW）：设置外观分段选项无障碍名称透传（NomiSegmented ariaLabel）

**这一处的全图在哪**：表外（设置弹窗通用页主题切换控件与 `src/design/NomiSegmented.tsx` 共享原语契约）。

### 0. 一句话根因

`NomiSegmentedOption` 先前只声明了 `title` 和 `dataAttrs` 而未暴露 `ariaLabel`，导致 `SettingsDialog` 从 `<UnstyledButton aria-label={switchAriaLabel}>` 迁入方案 C `<NomiSegmented>` 时把「切换到浅色模式 / 切换到深色模式」塞进了 `title`（tooltip）而非 `aria-label`（accessible name）。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| PR #1846 R2 CI `smoke.e2e.mjs` (`_composerFixedFooter.mjs:52`) / `canvas-batch-production.walk.mjs:334` 超时 | `NomiSegmentedOption` 缺少 `ariaLabel?: string` 透传，`SettingsDialog` 外观切换仅传 `title` 未传 `aria-label`，使 `getByRole('button', { name: '切换到浅色模式' })` 与 `button[aria-label="切换到深色模式"]` 失配 | 设计系统原语属性面缺口（迁移控件时 `title` 与 `aria-label` 语义混用） |

### 2. 为什么这一类会一直出现

从自定义按钮或 Mantine 原生控件迁移到统一原语（如 `NomiSegmented`）时，若原语 props 类型未显式建模可选 `ariaLabel`，调用方容易顺手放到 `title` 属性里；`title` 在无障碍计算中只做 description fallback，且按钮有可见文字「浅色模式 / 深色模式」时，`title` 不会覆盖 `<button>` 的可访问名称。

#### 三条体验铁律

| 铁律 | 回答 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用：本修补不涉及 Agent 意图与画布参数抽取 | — |
| ⑪ 能选到 | 不适用：本修补不涉及模型能力参数清单元 | — |
| ⑫ 点了=以为的 | 原「切换到浅色模式 / 切换到深色模式」外观按钮在切换后失去可访问名称，现通过 `ariaLabel` 恢复并由真实点击走查验证 | `tests/ux/smoke.e2e.mjs`、`tests/ux/canvas-batch-production.walk.mjs`、`src/workbench/settings/settingsDialogStructure.test.ts` |

### 3. 不改结构的可验证预测

| 预测 | 怎么验证 |
|---|---|
| 任意新增使用 `NomiSegmented` 且需覆盖可见文本的切换按钮若只写 `title` 不写 `ariaLabel`，`getByRole('button', { name: '切换到…' })` 必失败 | `src/workbench/settings/settingsDialogStructure.test.ts` 中对 `NomiSegmented` 渲染产物及 `ariaLabel` 属性透传的断言 |
| 真机中从深色切浅色或浅色切深色两次往返均能定位并切换 `<html data-mantine-color-scheme>` | `node tests/ux/smoke.e2e.mjs` 与 `node tests/ux/canvas-batch-production.walk.mjs` |

### 4. 靶子独立性检查

- 验证靶子是既有 `origin/main` 上的端到端走查（`tests/ux/_composerFixedFooter.mjs:52`、`tests/ux/canvas-batch-production.walk.mjs:334`），并非本次新写的自证脚本。
- 不存在「修对了反而掉分」的矛盾：`aria-label` 未传时渲染器省略属性，原有选项保持可见文字名。

### 5. 这一整块归谁（P0）

这一整块：设计系统分段控制器原语的选项无障碍名称（accessible name）接口透传
归谁：仓库共享原语 `NomiSegmented` 与 `NomiSegmentedOption`（`src/design/NomiSegmented.tsx:13`）及 WAI-ARIA Button / Switch Accessible Name 规范（<https://www.w3.org/WAI/ARIA/apg/patterns/button/>）
我们哪里绕开了它：`src/workbench/settings/SettingsDialog.tsx:377` 在迁移到 `NomiSegmented` 时因 `NomiSegmentedOption` 缺少 `ariaLabel` 而绕道传 `title`，导致无障碍名称退化为可见短文案，现已在原语补齐 `ariaLabel?: string` 并从 `SettingsDialog` 直接透传。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `NomiSegmentedOption` 增加 `ariaLabel?: string` 并透传至 `<button aria-label={option.ariaLabel}>`，同时在 `SettingsDialog` 恢复主题切换 `ariaLabel` | 改 2 个源码文件 + 补 1 条特征测试，无迁移成本 | 同类分段控件只需声明 `ariaLabel` 即可正确暴露无障碍名称 | 极低 | **推荐** |
| 换一种做法 | 改用原生 `<UnstyledButton>` 或 Mantine `<SegmentedControl>` | 违背方案 C 统一原语且重引多处风格漂移 | 可能破坏统一紧凑分段器视觉与焦点环 | 高 | 不选 |
| 删掉 | 删掉深浅主题切换动作语义与测试锚点 | 破坏无障碍语义与已有 E2E 契约 | 破坏老用户与屏幕阅读器可用性 | 不可接受 | 不选 |

### 7. 用户要权衡的核心

在保持方案 C 统一 `NomiSegmented` 紧凑外观的前提下，以 3 行原语类型扩展一次补齐全部选项的 `aria-label` 透传契约，不再退回散装按钮也不修改既有 E2E 选择器。

## 特征测试清单

- `src/workbench/settings/settingsDialogStructure.test.ts`（含 `NomiSegmented` `ariaLabel` 静态渲染断言与 `SettingsDialog` 主题切换表达式锁定）
- `tests/ux/smoke.e2e.mjs`（实际 Electron 窗口验证设置面板浅/深模式往返切换）
- `tests/ux/canvas-batch-production.walk.mjs`（实际 Electron 窗口验证通用页主题切换到深色）
