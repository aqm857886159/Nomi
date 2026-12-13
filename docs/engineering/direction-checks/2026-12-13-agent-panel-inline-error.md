# 方向检查：Agent 面板错误横幅外挂顶推头栏与减高补丁收口（UI-3）

**这一处的全图在哪**：表外（相关概念归属见 `docs/engineering/concept-owners/agent-panel.action-failure-projection.json`，面板布局唯一宿主为 `src/workbench/ai/v4/AgentPanelV4Panel.tsx`）。

### 0. 一句话根因

面板级错误卡（`[data-agent-error="true"]`）与引用错误被挂在 `<AgentPanelV4Panel>` 外部上方，再由外壳硬算 `height={panelError ? size.height - 20 : size.height}` 试图补偿高度，导致真实 102–123px 错误卡把整个 Nomi 顶栏顶下去、破坏与左栏工具条齐平，并造成错误卡与输入栏割裂。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `8787a8606`（Wave 3 Batch H 面板走查修补） | 面板高度、槽位与走查契约跨壳与面板两层各自维护 | 面板壳与内部布局双轨维护 |
| `429d1de70`（#1904 闭联合错误投影与紧凑失败行） | 失败行与错误条投影分散，外挂顶部错误卡仍保留旧 `rounded-nomi-sm` 块与无关闭钮形态 | 错误面视觉与槽位归属未收口到唯一面板宿主 |
| 本次 UI-3（面板级报错把 Nomi 顶栏顶下 102–122.5px） | `ProjectAgentResidentShell.tsx` 在 `<AgentPanelV4Panel>` 外侧顶部渲染 `[data-agent-error="true"]` 并用硬编码 `size.height - 20` 补高度 | 面板内部状态（错误横幅）泄露到外壳层 + 魔法像素减法补丁 |

### 2. 为什么这一类会一直出现

`AgentPanelV4Panel` 已经拥有面板头、对话流、介入槽、排队行、`composerBanner` 与 `AgentPanelV4Composer` 的全部垂直弹性布局，却唯独没有给面板级错误卡留内部槽位。外壳只好在面板外部叠一块 DOM，再靠硬编码 `- 20` 去猜错误卡高度——一旦错误卡换行或英文变长（实测 102px / 122.5px），顶栏必然被整条顶下、底栏高度估算必然失真。
体验铁律归属：**⑫ 点了=以为的**（用户点发送后遇到错误，提示应紧贴刚刚操作的输入栏上方就地出现，且面板头不跳动；可关闭错误卡点 × 立即收起且不丢草稿）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 任何新的面板级错误或英文长提示继续把 `[data-board="agent.header.crisp-single-tier"]` 顶离 `y=44`（+100px 以上），导致停靠/浮窗顶部错位 | `npx vitest run src/workbench/ai/ProjectAgentResidentShell.errorBar.test.tsx src/workbench/ai/v4/agentPanelV4Blocks.test.ts` |
| 继续调大 `size.height - N` 魔法常量会在无错误 / 多行错误 / 展开技术详情之间反复裁切输入栏或留空洞 | `node tests/ux/agent-error-surface.walk.mjs` 与 `tests/ux/ui.mjs` 中英 × 明暗真窗几何探针 |

### 4. 靶子独立性检查

- 特征与回归靶子来自真实桌面窗口几何量测（`verify-nomi` 改前/改后 `headerRect.top` / `errorRect` / `composerRect`）及既有走查（`tests/ux/agent-error-surface.walk.mjs`、`tests/ux/onboarding-checkmark-honesty.walk.mjs`），不由单一实现猜测。
- 单元测试同步检查「`AgentPanelV4Panel` 不渲染 `errorBanner` 时外壳零 `[data-agent-error="true"]` 外挂」与「`height` 始终等于 `size.height`」，防止退回外挂写法。

### 5. 这一整块归谁（P0）

这一整块：常驻 Agent 面板内部垂直槽位布局（头栏、流区、介入槽、内联错误卡、提示条与输入栏）及面板级失败卡片展示。
归谁：`src/workbench/ai/v4/AgentPanelV4Panel.tsx:257`（`AgentPanelV4Panel` 的 `errorBanner` 槽位）与 `src/workbench/ai/v4/AgentPanelV4Receipt.tsx:507`（`V4ErrorBar`），唯一错误投影归 `src/workbench/ai/v4/useAgentPanelV4Actions.ts:36`（`projectActionFailure`）。
我们哪里绕开了它：此前 `src/workbench/ai/ProjectAgentResidentShell.tsx:534-551` 绕开 `AgentPanelV4Panel` 内部槽位，在面板外部顶部挂出 `referenceError` 与 `panelFailure` 并手动传 `height={panelError ? size.height - 20 : size.height}`。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 继续把错误条留在 `<AgentPanelV4Panel>` 外部顶部，改用 ResizeObserver 动态量错误条高度再从 `size.height` 扣减 | 增加第二套测量状态与重排抖动 | 会：Nomi 顶栏仍会被报错整条顶下去，视觉上仍与面板割裂 | 中（布局跳动 + 二次测量抖动） | 否 |
| 换一种做法 | 在唯一面板宿主 `AgentPanelV4Panel` 增加 `errorBanner` 槽位（紧贴 `AgentPanelV4Composer` 正上方），由 flex 布局自动分配流区与底栏空间；外壳彻底删掉外部挂载和 `size.height - 20`；`V4ErrorBar` 升级为紧凑圆角内联卡并支持可选 `onDismiss` | 仅改 4 个生产文件 + 1 个最小 i18n 键 + 1 个实验室态 + 2 个单测文件，零新依赖 | 不会：外壳不再存在外挂错误节点和减高补丁，单测锁死错误只能经 `errorBanner` 进面板且 `height === size.height` | 低（完全保留 `[data-agent-error="true"]`、`[data-v4-block="errorbar"]`、`localizedReason`/`raw`/`identity`/`onFeedback` 全部既有契约） | **是** |
| 删掉 | 删掉面板级 `V4ErrorBar` 错误条，改为只发右上角 Toast | 极简，但丢失技术详情展开、复制详情、带 `projectId` 反馈和重连主按钮 | 会：用户无法就地重连或展开错误诊断，破坏既有 `onboarding-checkmark-honesty` / `agent-error-surface` 契约 | 高（丢失可恢复入口与错误诊断） | 否 |

### 7. 用户要权衡的核心

把面板级报错收回 `AgentPanelV4Panel` 内部紧贴输入栏上方并删除 `size.height - 20` 补丁，换取 Nomi 顶栏零位移、输入栏不裁切以及一键关闭发送错误，且完全不影响模型菜单（M1）或其他面板模块。

## 特征测试清单（动结构前先锁住）

- `src/workbench/ai/ProjectAgentResidentShell.errorBar.test.tsx`（锁住 `errorBanner` 唯一进面板、`height === 620` 不减 20、保留 `localizedReason`/`raw`/`identity`/`withProjectAction` 反馈与可选关闭钮行为）
- `src/workbench/ai/v4/agentPanelV4Blocks.test.ts`（锁住 `AgentPanelV4Panel` 内 `header < flow < errorBanner < composer` DOM 顺序与紧凑 `V4ErrorBar` 样式/关闭钮契约）
- `tests/ux/agent-error-surface.walk.mjs` 与 `tests/ux/onboarding-checkmark-honesty.walk.mjs`（锁住真实 Electron 面板级报错与本地化文案契约）
