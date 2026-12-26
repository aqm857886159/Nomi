# 方向检查：显式零槽模式（如 `t2v` / `t2i`）携带参考图或视觉锚点时当场拒收（#299）

**这一处的全图在哪**：表外（生成草稿与改稿的显式 `modeId` 准入，位于 `electron/capabilityCore/mcpGenerationVideoResolve.ts:336` `admitExplicitModeInputs`，与 `generationPlanPatch.ts:261`、`generationDraftAdmission.ts:102` 共用同一函数）。

### 0. 一句话根因

`admitExplicitModeInputs` 此前只校验「吃图模式缺少必填参考槽」，漏掉了对称方向「零槽模式（`mode.slots.length === 0`）却传入了参考素材或视觉锚点」，导致显式 `modeId: "t2v"` / `"t2i"` 带图仍能落草稿。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| #299（显式 `t2v` + 图片/视觉锚点） | `admitExplicitModeInputs` 只调用 `validateModeConstraints` 检查 `slotMissing` / `companionMissing` / `optionNeedsSlot`，未拒绝 `demands.length > 0 && mode.slots.length === 0` | 准入不对称（单向检查） |

### 2. 为什么这一类会一直出现

`validateModeConstraints` 按模式自己的 `slots` 判定缺槽或选项冲突，但 `mode.slots` 为空时没有任何槽会产生 `slotMissing`；而 `modeForInputs` 只在未显式锁定时挑方式。显式 `modeId` 由单一准入函数守门时，必须双向校验：要图但没给（已有）、不要图却给了（本次补齐）。

#### 三条体验铁律

| 铁律 | 本次回答 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 显式声明 `t2v` / `t2i` 却附带参考图或视觉锚点时，发送与草稿预期不一致；当场拒收并给出可落地的替代 `modeId` 或删参考提示 | `draftTimeParameterAdmission.test.ts` 与 `generationPlanPatch.test.ts` 覆盖 create / anchor / patch / 空参考正例 |
| ⑪ 能选到 | 零硬编码模式名列表，全部读取档案 `mode.slots.length === 0` 与 `archetype.modes.filter(m => m.slots.length > 0)` | `mcpGenerationVideoResolve.ts:346` |
| ⑫ 点了=以为的 | 不适用（本改动仅收紧起草与改稿准入，不改可点击控件） | — |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 新增其他零槽模式（音频/图像/视频档案）显式带参考时仍会被放行到发送前才失败 | 在 `admitExplicitModeInputs` 按 `mode.slots.length === 0` 统一拦下，任意新档案无需改名单 |
| `add_shots` 引用视觉锚点时 `t2v` 误落草稿，纯文字锚点则本不应占图槽 | `draftTimeParameterAdmission.test.ts` 同循环覆盖 `carrier: "visual"` 拒、`carrier: "text"` 放行 |

### 4. 靶子独立性检查

- 测试覆盖 `draftShots`（Agent `add_shots` 入口，含 `references` 与 `anchorIds` 的 `visual` / `text` 两种载体）、`direct("plan")`（MCP 改稿入口）、`resolvePlanPatch`（`t2i` + `IMG_REF`）及空 `references: []` 正例，无 mock 绕过生产准入。
- 未新增 `AdmissionRejectionCode`，复用既有 `refuseArgument`（`parameter_not_allowed` + `field: "references"` + `allowed`）。

### 5. 这一整块归谁（P0）

这一整块：显式 `modeId` 与参考输入（`references` + 视觉锚点 `extraReferenceDemands`）的起草/改稿双向一致性准入。
归谁：`electron/capabilityCore/mcpGenerationVideoResolve.ts:336`（`admitExplicitModeInputs`）为唯一准入主人；模式槽能力与自动匹配归 `electron/shared/modelArchetypes/modeForInputs.ts:194`（`modeForInputs`）。
我们哪里绕开了它：`electron/capabilityCore/mcpGenerationVideoResolve.ts:345` 算出了 `demands`，但此前只检查了 `validateModeConstraints` 的缺槽分支，未拦 `demands.length > 0 && mode.slots.length === 0`。

**成熟实现对照**：L1/L2 中 OpenAI/Anthropic 严格 schema 契约（[function-calling strict mode](https://developers.openai.com/api/docs/guides/function-calling#strict-mode)）对不可接受字段直接拒绝并给出合法替代而非静默丢弃；本仓复用自有模型档案 `mode.slots` 与 `modeForInputs`，无通用库可替代领域语义（跨模态参考槽与视觉/文字锚点区分）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `admitExplicitModeInputs` 按 `mode.slots.length === 0` 拒绝非空 `demands` 并用 `modeForInputs` 提示替代方式 | 约 15 行，零新错误码 | 不会（覆盖所有零槽模式、所有档案与 create/anchor/patch 入口） | 低，空 `references: []` 与纯文字锚点均放行 | 推荐 |
| 硬编码 `t2v`/`t2i` 名单 | 仅拦截列举的 modeId | 漏掉新档案自定义零槽模式名 | 会（换模式名即逃逸） | 违背 R5.1 档案驱动 | 不推荐 |
| 删掉检查 | 允许带参考落草稿 | 脏草稿进入付费卡并在发送前才炸 | 会 | 高 | 不推荐 |

### 7. 用户要权衡的核心

在起草/改稿时立即拒绝「零槽模式 + 参考/视觉锚点」并指路替代模式，比静默丢参考或留到发送前失败更诚实。

## 特征测试清单

- `electron/capabilityCore/draftTimeParameterAdmission.test.ts`（显式 `modeId: "t2v"` + `references`、`anchorIds` 视觉/文字载体、`plan` 改稿切换、`references: []` 放行）
- `electron/capabilityCore/generationPlanPatch.test.ts`（`resolvePlanPatch` 显式切到 `t2i` 且带 `IMG_REF`）
