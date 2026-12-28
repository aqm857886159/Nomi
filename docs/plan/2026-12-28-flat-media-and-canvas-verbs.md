# 设计卡：拆平剩余多模态 XOR 动词（`look_at_media` → `search_media` + `inspect_media`；`arrange_canvas` → `link_canvas_nodes` + `tidy_canvas`）

> 状态：📋 已完成调研与设计拍板，按 `docs/engineering/model-facing-tool-checklist.md:30` 单独提交后进入实现。
> 基准：`origin/main@e4affff871`（`feat/flat-media-and-canvas-tools`）。
> 范围：纯文档设计卡（Commit 1）；代码、技能、基线与测试在 Commit 2 同 commit 完成加新删旧（P1）。

## 0. 目标与一句话结论

消灭应用内最后两只靠 `superRefine` 维护互斥分支的多模态 XOR 动词包：

1. **`look_at_media` → `search_media` + `inspect_media`**（同 commit 删净 `look_at_media`）
   - `search_media`：纯搜索（`query?`, `kinds?`, `limit?`），零 `superRefine`，`assetId` 根本写不出来（`.strict()` 在 wire schema 层直接拦截）。
   - `inspect_media`：纯单素材/帧区间检查（`assetId` 必填，`startFrame?`, `endFrame?`），零搜索字段，只保留 `rangeRefinement("startFrame", "endFrame")` 一条数学范围约束，完整保留画布镜头/版本 ID 诊断引导（`node-d-r1` 等）。
   - 对外 MCP `nomi_media_query` 对合法搜库调用（`{ leaseHandle, query?, kinds?, limit? }`）与合法单素材调用（`{ leaseHandle, assetId, startFrame?, endFrame? }`）保持无 `verb` 判别字段的 wire 兼容，并在 `parseDerivedCall` 经各自 `.strict()` schema 明确拒收混传 `{ query, assetId }` 的旧误用，`profile-schema-drift = 0`。
2. **`arrange_canvas` → `link_canvas_nodes` + `tidy_canvas`**（同 commit 删净 `arrange_canvas`）
   - `link_canvas_nodes`：常驻（1 换 1 顶替 `arrange_canvas`，`LANE_MODEL_TOOL_CATALOG.length = 10`，`always-on = 12 ≤ 12`），`links[]` 必填非空，零 `superRefine`，彻底消灭「不给动作 / 同时给 `links` 和 `tidy` / 非 tidy 给 `categoryId`」三类 XOR 误调用；因对外 `nomi_canvas_edit`（`connect_canvas_edges`）仍走手写传输，如实记为 `profileReason: "mcpHandwrittenTransport"`。
   - `tidy_canvas`：归入延迟组 `internalGroup: "maintenance"`（与 `delete_from_canvas` 同组），仅收 `{ categoryId? }`，零 `superRefine`，**直接解锁原生严格约束采样**（`constrainedSampling: { type: "json_schema", strict: "prefer" }`），走 `laneVerbTransport.ts` → `laneExtendedDesktopPorts.ts`（`lane: "canvas"`, `toolName: "nomi_canvas_edit"`）单一主人路由，并复用 `laneCanvasTools.ts` 的同一份回执文案；`profileReason: "headlessHost"`。
   - 棘轮基线：`scripts/tool-face-baseline.json` 的 `profile-reason-transitional` 保持 12 项不增（以 `link_canvas_nodes` 替换被删的 `arrange_canvas`）。

## ★0 先查别人（出处与逐项对照）

本设计先对照以下一手证据与规范：

- 内部调研正本 `briefs/agent/tool-research.md` §1（第 14–31 行）、§2（第 33–48 行）、§3.1–§3.2（第 50–51 行）、§3.6（第 55 行）、§4 ③（第 82–87 行）：实测统计与六家对照，指出 `look_at_media` 原为 7 字段 / 2 层的四合一工具且报错曾丢原因，明确要求按 OpenAI 指南「用结构让错的写法写不出来」。
- 模型可见工具必读 `docs/engineering/model-facing-tool-checklist.md:1-30`：
  - 第 5–11 行：踩坑清单（技能/提示词旧祈使句随改名必同步、拒绝文案给下一步、走查参数对照声明核、测试由真实用户话驱动、参考实现逐层对照）。
  - 第 13–15 行：schema 通用标准（JSON Schema 2020-12 + OpenAI function calling 官方支持范围；Zod 为唯一真相源，不给单个供应商另开特例）。
  - 第 17–21 行：唯一注册表 `VERB_DECLARATIONS`、`profiles` + `profileReason` 为内外唯一差异、顺序为 KV-cache 合同、改完必跑 `check:model-schema`。
  - 第 23–30 行：外部调研正本（MCP 分页规范、Anthropic《Writing effective tools for AI agents》、`docs/research/2026-10-01-pi-coding-agent-reference-conformance/report.md`）与「先提交设计卡、再动代码」硬顺序。
- Palmier Pro 源码：[`Sources/PalmierPro/Agent/Tools/ToolDefinitions.swift#L320-L522`](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolDefinitions.swift#L320-L522) 与 `briefs/agent/tool-research.md:19,26,36`（一事一名、平铺 1 层、每格写清单位与来源）。
- ChatCut 桌面版 0.12.14 声明（`briefs/agent/tool-research.md:19-22,31`）：`inspect_item` / `edit_item` 塞进数十属性的大杂烩模式（反例，不学）。
- OpenAI 官方指南 [Function calling](https://developers.openai.com/api/docs/guides/function-calling)（`briefs/agent/tool-research.md:36,54-56`）：用结构让错的写法写不出来；代码已知值不让模型填；每个字段写清格式与含义。
- Anthropic 官方指南 [Define tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools) 与 [Writing effective tools for AI agents](https://www.anthropic.com/engineering/writing-tools-for-agents)（`briefs/agent/tool-research.md:50-53`、`docs/engineering/model-facing-tool-checklist.md:26`）：每个参数说明含义/影响/边界，报错具体且可照做，工具边界清晰避免重叠。
- pi 参考实现逐层对照：`docs/research/2026-10-01-pi-coding-agent-reference-conformance/report.md`（工具定义、schema、执行、结果分层，顺序稳定保 KV-cache）。

### 逐项对照与偏差表（R5 / P5 ★0 / R5.5）

| 对照对象 | 维度 | 对方做法 | 本设计做法 | 判定 |
|---|---|---|---|---|
| **Palmier Pro**（`ToolDefinitions.swift:320-522`；`tool-research.md:19,36`） | 工具粒度与命名 | 一事一名，读工具拆成 3 个 1 层平铺小工具；每个参数说明写清来源与单位 | `search_media` / `inspect_media` / `link_canvas_nodes` / `tidy_canvas` 一事一名、平铺入参，参数说明指明 ID 来源（`look_at_canvas` / `search_media`） | **一致** |
| **Palmier Pro**（`ToolExecutor.swift:394-398`；`tool-research.md:29,122`） | 画布改动撤销与防护 | 撤销不区分人改与 Agent 改，无生成类节点护栏 | `link_canvas_nodes` 与 `tidy_canvas` 均走 `canvas.write` 可撤销提议收据，并在 `prepareArguments` 保留 `rejectGeneratingNodes`（收到生成类 `kind` 按 `wrong_verb` 点名 `add_shots`） | **有意不同及理由**：Nomi 的画布混有花钱生成的镜头卡与本地排版，禁止绕开 `add_shots` 造生成节点，且只撤自己的变更 |
| **ChatCut**（`tool-research.md:19-22,31`） | 单工具多模式聚合 | 单工具塞 10–36 个可选属性，靠隐式互斥或组合生效 | 拆掉 `look_at_media`（6 字段三模态）与 `arrange_canvas`（3 字段二模态），禁止再写互斥参数袋 | **有意不同及理由**：ChatCut 大包在实测中易触发参数混写；拆平后静态 schema 即排除非法组合 |
| **OpenAI Function Calling**（`tool-research.md:55`） | 用结构让错的写法写不出来 | 把互斥分支拆成独立函数，让必填/禁用由 JSON Schema 直接表达 | 彻底删除两处多模式 `superRefine` XOR：`search_media` 禁用 `assetId`、`inspect_media` 必填 `assetId` 且禁用搜索字段、`link_canvas_nodes` 必填非空 `links[]` 且禁用 `tidy`/`categoryId`、`tidy_canvas` 仅收 `categoryId?` | **一致** |
| **OpenAI / Anthropic 严格约束采样交集**（`electron/agentLane/laneTools.mts:143-196`） | `constrainedSampling` 与标准边界 | OpenAI strict 支持 `minimum`/`maximum`/`maxItems`，Anthropic strict 明确拒收（HTTP 400），Nomi 在 `laneTools.mts` 取协议交集 | 实核结果：`tidy_canvas` 零受限关键字，**自动解锁 `constrainedSampling: { type: "json_schema", strict: "prefer" }`**（`STRICT_VERBS` 14→15）；`search_media`（`kinds.max(3)` / `limit.min(1).max(100)`）与 `link_canvas_nodes`（`links.max(48)`）虽零 `superRefine` 且实现 **0 wire-vs-Zod 缺口**，但按 `model-facing-tool-checklist.md:14` 保留真实的 JSON Schema 2020-12 边界，与 `find_transcript`/`add_shots`/`add_clips` 一致，不为了迎合单家 strict 编译器而删掉真实上限 | **没想到 → 已实核并显式记录**：原先直觉以为「去 `superRefine` 就能让 3 个工具全开 strict」，查实 `laneTools.mts:153-160` 后发现 `maxItems`/`minimum`/`maximum` 也受 Anthropic 交集拦截；保持诚实边界（P3），4 工具中 3 个彻底消除 `superRefine` 与 wire 缺口、1 个（`tidy_canvas`）直接进 strict 采样 |
| **Anthropic Define Tools / Writing tools for agents**（`tool-research.md:50-51`） | 参数说明与可行动报错 | 参数说明讲清含义与边界；报错具体、给出可照做的下一步 | 每个字段给明确定位说明；`inspect_media` 保留画布镜头/版本 ID 识别与指引，且错误引导同步更新为 `search_media`；拒绝文案永不带付费提醒 | **一致** |
| **MCP 外部投影**（`modelFacingTools.ts:285-395`、`checklist.md:19`） | 内外同源与外部零破坏 | 内部按任务拆小工具，外部已发布的 `nomi_media_query` 需保持既有租约与无 `verb` 调用方式 | 在 `projectMcpTool` / `resolveMcpSpec` / `mcpToolDescription` 沿用 `timeline.read` 同一模式：排除 `asset.read` 自动生成 `verb` 判别字段，按 `args.assetId !== undefined` 分派到 `inspect_media` 或 `search_media` 并经其 `.strict()` schema 校验 | **有意不同及理由**：保护已上线外部 MCP 客户端与 E2E（`nomi_media_query({ leaseHandle, limit })`），同时 `declaredProfileDrift` 仍保持 0 漂移 |

## 1. 架构与不变量设计

### 1.1 四只平铺动词规格

| 新动词 | 替代旧动词 | `contractId` | `internalGroup` | `profiles` / `profileReason` | 入参 Schema | `superRefine` | wire-vs-Zod 缺口 | `constrainedSampling` |
|---|---|---|---|---|---|---|---|---|
| `search_media` | `look_at_media`（搜索支） | `asset.read` | `media` | `["internal", "mcp"]`（默认） | `{ query?: string(trim, max 200), kinds?: ("image"\|"video"\|"audio")[](max 3), limit?: int(1..100) }.strict()` | **无** | **0** | `false`（含标准 `maxItems`/`minimum`/`maximum`） |
| `inspect_media` | `look_at_media`（单素材/帧区间支） | `asset.read` | `media` | `["internal", "mcp"]`（默认） | `{ assetId: string(trim, 1..512), startFrame?: int(>=0), endFrame?: int(>=1) }.strict()` | 仅 `rangeRefinement("startFrame", "endFrame")` | **2**（原 4→2） | `false`（含 `minimum`） |
| `link_canvas_nodes` | `arrange_canvas`（连边支） | `canvas.write` | 常驻（无） | `["internal"]` / `"mcpHandwrittenTransport"` | `{ links: { fromId: string(trim, min 1), toId: string(trim, min 1), role: plannedEdgeSchema.shape.mode }[](min 1, max 48) }.strict()` | **无** | **0**（原 3→0） | `false`（含标准 `maxItems: 48`） |
| `tidy_canvas` | `arrange_canvas`（重排支） | `canvas.write` | `maintenance` | `["internal"]` / `"headlessHost"` | `{ categoryId?: string(trim, min 1) }.strict()` | **无** | **0** | **`strict: "prefer"`**（新增！） |

### 1.2 单一主人与路由（P0 / P1）

- **契约别名（`no-orphan-alias`）**：
  - `ASSET_READ_CAPABILITY`：`aliases.pi = "search_media"`，`additionalAliases.pi = ["inspect_media"]`（同契约内 `pi` 与 `method` 共享别名经 `registry.test.ts` 验证唯一归属 `asset.read`）。
  - `CANVAS_WRITE_CAPABILITY`：`aliases.pi = "link_canvas_nodes"`，`additionalAliases.pi = ["tidy_canvas", "make_artifact", "write_node_text"]`。
- **同效果组互相裁决（`mutual-tiebreak`）**：
  - `effectGroups: ["canvas-node-creation"]` 成员为 `add_shots`、`add_anchors`、`link_canvas_nodes`、`make_artifact`、`stage_shot`；两两 `notWhen` 双向点名同步更新为 `link_canvas_nodes`（`tidy_canvas` 不建节点、不连边，不进此组）。
- **常驻 vs 延迟单一注册（零重复注册）**：
  - `electron/agentLane/laneCanvasTools.ts`：`specs` 过滤 `.filter(spec => !spec.internalGroup)`，仅绑定常驻画布工具（`look_at_canvas`, `link_canvas_nodes`, `make_artifact`, `write_node_text`, `stage_shot`）。
  - `electron/agentLane/laneVerbTransport.ts`：
    - `search_media` / `inspect_media` → `lane: "media"`，由 `assetReadInputOf` / 固定 `ASSET_READ_ALIASES.search` 派发。
    - `tidy_canvas` → `lane: "canvas"`, `toolName: "nomi_canvas_edit"`, `args: canvasWriteInputOf("tidy_canvas", args)`，复用 `laneExtendedDesktopPorts.ts:297,488` 已有的 `lane === "canvas"` `prepare`/`execute` 链路；`laneExtendedTools.ts` 复用 `laneCanvasTools.ts` 导出的同一份 `canvasWriteReceiptText` / `canvasWriteNextAction`，不写第二份回执文案。
- **外部 MCP `nomi_media_query` 分派兼容（`modelFacingTools.ts`）**：
  - `projectMcpTool`：`contract.id !== "timeline.read" && contract.id !== "asset.read"` 跳过 `verb` 判别字段，维持 `required: ["leaseHandle"]` 并合并互不相交的 6 个字段。
  - `resolveMcpSpec`：`tool.contractId === "asset.read"` 时按 `args.assetId !== undefined ? "inspect_media" : "search_media"` 选中对应 spec，`parseDerivedCall` 随即执行该 spec 的 `.strict()` schema，MCP 侧混传 `{ query, assetId }` 同样当场拒收。
  - `mcpToolDescription`：对 `asset.read` 生成简洁两行（`Without assetId: ...` / `With assetId: ...`），守住 `check:mcp-payload` 棘轮。
- **KV-cache 与预算控制**：
  - `LANE_MODEL_TOOL_CATALOG.length` 维持 10，`always-on` 维持 12 ≤ 12。
  - 全部常驻总 token 严格控制在 `≤ 11,110`（改动前 10,948，余量 162 token），文案精炼无冗余。
  - `scripts/model-face-baseline/_meta.json` 顺序同步更新，`look_at_media.json` 与 `arrange_canvas.json` 同 commit 删除。
- **同 commit 清理与全仓同步（`stale-directives-outlive-tool-renames.md`）**：
  - 同步清扫 `skills/**/SKILL.md`、`agent-skills/`、系统提示与错误投影（`electron/ai/agentUserContent.ts`、`electron/capabilityCore/semanticGenerationCandidate.ts`、`electron/capabilityCore/mcpToolErrorResults.ts`、`electron/shared/agentCapabilities/admissionRejectionHints.ts`、`src/workbench/timeline/agent/mediaToolCall.ts`）、面板显示文案（`src/workbench/ai/resident/residentToolDisplay.ts` + `src/i18n/locales/agentResident.ts`）、`evals/`、`tests/`，并同步刷新受 `skills/` 影响的 `marketing/data/site-data.json` 与官网静态页。

## 2. 老用户兼容（P1 ★1c）

- **项目存档**：无格式变更，零迁移风险。
- **旧对话转录回放**：历史消息里可能出现旧名 `look_at_media` / `arrange_canvas`；`residentToolDisplay.ts` 对未知/历史工具名已有优雅回退，且不会触发新调用。
- **外部 MCP 客户端**：`nomi_media_query` 的合法搜库与合法单素材调用及 `nomi_canvas_edit` 对外名称、必填字段与语义保持兼容；按 ID 混带搜索条件的旧误用调用现由 `.strict()` 明确拒收。

## 3. 验证计划

1. 结构与契约门岗：`check-tool-face.ts`、`check:model-face-frozen`、`check-mcp-payload.ts`、`check:model-schema`、`check:verb-host-conformance`、`check:walkthroughs`、`check:i18n`、`check:site`、`typecheck`、`lint:changed`。
2. 单元与边界测试：更新并扩充 `lookAtMediaTool.test.ts`、`laneOutboundWireEvidence.test.ts`、`agentSameKernelPokaYoke.test.ts`、`laneExtendedDesktopPorts.test.ts`、`laneVerbTransport.test.ts`、`laneExtendedTools.test.ts`、`mcpSemanticOperationMatrix.test.ts`、`mcpEditingSurface.test.ts`、`mcpSurfaceCollapse.test.ts`、`residentToolDisplay.test.ts`、`registry.test.ts`、`verbDeclarations.test.ts`、`admissionRejectionHints.test.ts`、`builtinSkills.test.ts`、`tests/agent-runtime/lane-tool-output.test.mts` 等。
3. 本机不跑付费真模型调用（`NOMI_SPEND_OK=1`）；真模型写对率与回合成功率按 R13.3 留待合并前/后专项评测阶段核验（诚实标明「未验证」）。
