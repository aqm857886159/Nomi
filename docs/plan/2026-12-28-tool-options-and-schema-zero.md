# 设计卡：工具参数 1-Turn 自愈表、基线归零与常驻 Token 预算回收（Slice T3）

改动名：工具面顶级设计标准收敛（模型 `options` 1-Turn 自愈 + `model-schema-baseline.json` / `tool-face-baseline.json` 存量归零 + 参数说明紧缩与常驻 token 回收）  
类别：[其他]（模型可见工具契约、参数说明、MCP 工具描述与草稿/准入回执增强；不改扣钱、报价、权限与存盘格式）  
基准：`origin/main@e4affff871`（当前常驻工具总量 `10,948 / 11,110` token；`model-schema-baseline.json` 冻结 `thin-description=7`；`tool-face-baseline.json` 冻结 `field-descriptions-complete=1`；MCP `tools/list` 投影 `45,140 / 47,174` B，完整载荷 `49,825 / 52,525` B）。

> 遵守 `docs/engineering/model-facing-tool-checklist.md:1-30`（特别是 `:3` 与 `:30`）：先读必读清单与外部调研，将调研结论、逐项对照偏差表与架构收口写进本设计卡并**单独提交（Commit 1）**，随后再动实现代码（Commit 2）。

---

## 0. 调研原文引用（必读基线）

1. **`docs/engineering/model-facing-tool-checklist.md:1-30`**
   - `:3, :30`：适用于新增、改名、改参数、改说明、改错误文案的模型可见动词；顺序固定为「先调研，把结论写进设计卡并单独提交；再动代码」，并按 R5、P5 ★0、R5.5 写偏差表。
   - `:8`：拒绝文案也要给 Agent 下一步（`refusal-text-must-also-tell-the-agent-a-path.md`）——错误必须告诉模型下一步能调什么、填什么，不能只解释为什么拒绝。
   - `:12`：参考实现要逐层对照——逐字段写「一致 / 有意不同及理由 / 没想到」，不能只贴链接。
   - `:20-22`：唯一注册表是 `VERB_DECLARATIONS`；顺序是 prompt / KV-cache 合同，不得重排；改完必跑 `check:model-schema`。
   - `:27`：引用 Anthropic *Writing effective tools for AI agents*（返回高信号上下文，并用可验证测试检查工具选择、参数错误与回合成功）。
2. **`briefs/agent/tool-research.md`（协作仓 `origin/main`）**
   - `§2`（`:36, :40, :44-47`）：参数名清楚，但参数说明存在大量空话（如 `Target` / `Start` / `End` / `Mode` / `Edit`）且模型参数格看不出该抄谁的键；报错在参数层有近似键与合法值，但在模型动态选项维度缺直接可抄的当前模型合法表。
   - `§3.1`（`:50`）：Anthropic *Define tools* 要求每个参数讲清含义、影响与局限；存量空话与无描述字段违反该标准。
   - `§3.2`（`:51`）：Anthropic *Writing tools for agents* 要求报错具体、能照做，不能返回不透明码或逼模型多绕一轮查表。
   - `§4 ④`（`:89-94`）：真实日志里 62 次工具失败中有 33 次落在起草镜头，其中 19 次是「这个模型没有这个参数」；建议把空话参数说明紧缩/替换为高信号约束（明确 `options` 键和取值来自 `list_models`，时长和比例写在专用顶层格子），并回收冗余散文 token 预算。
3. **`scripts/model-schema-baseline.json:1-18`**
   - `:7`（G7 铁律）：`归零时点：方案阶段 4（切换 PR）。基线不归零 = 重做没做完（G7）。`
   - `:9-17`：当前仅剩 7 条外部 MCP `thin-description` 存量债务（`nomi_artifact_review`、`nomi_asset_import`、`nomi_canvas_maintenance`、`nomi_operation_execute`、`nomi_operation_preview`、`nomi_project_create`、`nomi_session_open`），全部补厚至高信号 `>= 120` 字符即可实现 0 冻结债务。
4. **`scripts/tool-face-baseline.json:1-11`**
   - `:8-10`：`field-descriptions-complete` 仅剩最后 1 条（`delete_from_canvas#/nodeIds`），补齐 `nodeIds`（与 `reason`）字段描述即可归零。

---

## 1. 外部参考逐项对照与偏差表（R5 / P5 ★0 / R5.5）

| 维度 | 参考标准与实现 | 本次 Nomi 方案 | 判定（一致 / 有意不同及理由 / 没想到） |
|---|---|---|---|
| **工具描述厚度与边界** | **Anthropic *Define tools***：工具描述是最关键性能因子，应讲清行为、前置条件、副作用边界与相邻工具分工；**Anthropic *Writing tools for agents***：无凑字散文，只给高信号上下文。 | 7 个存量薄 MCP 工具全部补至 `>= 120` 高信号字符（明确效果、租约/前置条件、安全/幂等/体积边界与兄弟工具分界），`model-schema-baseline.json` 归零（7 → 0）；同时保持总投影字节低于既有 `47,174` B 棘轮上限，不抬基线。 | **一致** |
| **参数说明高信号与零空白** | **Anthropic *Define tools***（`tool-research.md:50`）与 **OpenAI *Function calling***（`tool-research.md:36`）：每个字段写清格式、单位、来源与局限，删除重复字段名的空话。 | ① `canvasDelete.ts` 补齐 `nodeIds` 与 `reason` 描述，`tool-face-baseline.json` 的 `field-descriptions-complete` 归零（1 → 0）；② `writeVerbs.ts` 的 `option`/`options` 写清「键/值来自 `list_models`，绝不传 `duration` 或 `aspectRatio`」；③ `timelineOperations.ts` 把 `"Target"` / `"Start"` / `"End"` / `"Text"` / `"Edit"` / `"Mode"` / `"Silence"` 等单字空话替换为带来源/单位/开闭区间的高信号短约束；④ 收紧 `ask_user` / `add_shots` / `update_shots` / `read_timeline` / `preview_timeline` / `generate` / `stage_shot` 等冗余散文，净回收 `>= 180` 常驻 token。 | **一致**（且此前未注意到 1 字空话占预算却不防错，属**没想到**→本轮补齐） |
| **动态模型选项 1-Turn 自愈** | **Anthropic *Writing tools for agents***（`tool-research.md:51`）：报错和回执必须具体、能直接照做；**Palmier Pro**（`tool-research.md:40`）：报错直接带出真实状态与合法范围，不逼模型多调一轮查询。 | 新增单一真源纯函数 `formatAllowedModelOptions(parameterSchema)`（过滤时长、画幅控件与规划提示键，按字典序稳定输出如 `generate_audio: boolean, resolution: "720p"\|"1080p", seed: integer(0..2147483647)` 或 `(none — this model takes no extra options)`）：**路径 A**（草稿准入丢弃未知键或吸附越界选项时）随 `DraftSettingReceipt.availableOptions` 透出并在 `summarizeDraftedShotsForModel` 紧邻 `Not used:` / `Changed to fit:` 渲染；**路径 B**（`compileParameters` 硬拒 `unknown_parameter` / `parameter_not_in_enum` / `parameter_type_mismatch` / `parameter_out_of_range`）直接在拒收文案里附带同一份 `Allowed options: ...`。合法调用零噪音。 | **有意不同，更进一步**：Palmier Pro 工具参数是静态列死的，而 Nomi 接入上百个动态模型与模式；用运行期单一真源按「已解析 `providerId/modelId + variantId + modeId`」当场回传精确选项表，避免把数百个模型选项塞进常驻 schema 爆预算，又省去一轮 `list_models` 往返。 |
| **工具表前缀稳定与单源投影** | **`pi`**（`earendil-works/pi@24110871`、`model-facing-tool-checklist.md:21, :28`）：工具定义、schema、执行与结果分层；声明顺序固定以保护 prompt / KV-cache；**OpenAI *Function calling***：不让模型填宿主已知值，结构上消除歧义。 | 严格保持 `VERB_DECLARATIONS` 与 `scripts/model-face-baseline/_meta.json` 顺序 0 改动；不新增/重排工具名；`formatAllowedModelOptions` 复用 `SECONDS_KEYS`、`generationPlanningHintType` 与 `shapeControlKey`（单一真源，不另写黑名单）；`ParameterRejection` 既有结构化字段保持完全兼容。 | **一致** |
| **常驻工具数与示例位置** | **OpenAI *Function calling***（`tool-research.md:56`）：建议起步 `< 20` 个工具并警示示例可能拖累推理模型；**`pi`**（`tool-research.md:46`）：描述留在工具定义上。 | Nomi 保持 `always-on ≤ 12`、按组延迟披露，并由 `laneToolModelDescription` 默认省略 `examples`（保护推理模型与 KV-cache）；本轮通过收紧冗余散文从 `10,948` token 回收 `>= 180` token（落到 `<= 10,768`，远低于 `11,110` 预算上限），为后续能力留足余量。 | **有意不同及理由**：漫剧工作台跨脚本/画布/生成/剪辑/导出五大域，全量 44 工具靠 `always-on ≤ 12` + 按需拉组平衡覆盖度与上下文成本。 |

---

## 2. 设计卡核心格（P5）

| 格 | 结论 | 证据 / 落点 |
|---|---|---|
| ★1 目标与非目标 | ① 模型在 `add_shots`/`update_shots`/`add_anchors` 写错 `options` 键或值时，**1 轮内**直接从回执/拒收拿到当前解析模型的合法 `options` 表，无需多跑 `list_models`；② `model-schema-baseline.json` 违规归 0（G7 完成）；③ `tool-face-baseline.json` 的 `field-descriptions-complete` 归 0；④ 净回收 `>= 180` 常驻 token 且所有工具 `saidAbout >= 120`、clarity 只升不降。不做：不改工具名/顺序、不改扣费与审批闸、不抬 MCP payload 上限。 | 本设计卡 + 单测 |
| ★1c 老用户与兼容 | 纯描述/回执增补与可选字段 `DraftSettingReceipt.availableOptions`；`ParameterRejection` 结构化字段逐字不变；外部 MCP 客户端每次连接动态拉取 `tools/list`，无需迁移。 | `executionContract.ts`、`generationAuthoredSettings.ts` |
| ★2 唯一主人（Single Source of Truth） | ① 合法选项格式化：`formatAllowedModelOptions(parameterSchema)` 住 `electron/capabilityCore/executionContract.ts`（复用于 `compileParameters` 与 `generationAuthoredSettings.ts`），排除规则复用 `SECONDS_KEYS`、`generationPlanningHintType`、`shapeControlKey`；② 草稿摘要渲染：`summarizeDraftedShotsForModel`（`electron/shared/agentLane/draftCanvasLanding.ts`）；③ 内部动词声明：`electron/shared/agentCapabilities/verbs/` + `timelineOperations.ts` + `canvasDelete.ts`；④ 外部 MCP 描述：`mcpProjectSessionTool.ts`、`mcpGenerationToolCatalog.ts`、`mcpToolCatalog.ts`、`mcpCapabilityProjection.ts`。 | 唯一入口，零双份表 |
| ★3 源头无错（Impossible by Construction） | 选项表直接从准入边界拿到的同一份 `parameterSchema` 现算，不存在「文案里抄一份、准入表里另一份」的漂移；`check:model-schema`、`check:tool-face`、`check:model-face-frozen`、`check:mcp-payload`、`check:verb-host-conformance`、`laneOutboundWireEvidence.test.ts` 六道门共同锁死 0 存量违规与预算上限。 | 门岗 + 回归单测 |
| ★4 全状态与边界 | ① 有效 `options`：不输出 `availableOptions`，零噪音；② 未知 `options` 键（如 `foo: "bar"`）：草稿收下并清掉 `foo`，回执紧邻 `Not used: foo` 输出 `Allowed options for <model>: ...`；③ 越界/非枚举 `options` 值（如 `resolution: "8k"` 或 `"ultra"`）：吸附/重置并紧邻 `Changed to fit:` 输出 `Allowed options for <model>: ...`；④ 硬拒（`unknown_parameter` / `parameter_not_in_enum` / `parameter_type_mismatch` / `parameter_out_of_range`）：`ContractCompilationError.message` 带 `Allowed options: ...`（控制在 400 字符安全截断内）；⑤ 无额外选项的模型：明确输出 `(none — this model takes no extra options)`。 | `laneToolInputBoundary.test.ts`、`executionContract.test.ts`、`draftCanvasLandingEdges.test.ts` |
| ★9 验收与回滚 | 全量跑通 `check:tool-face`、`check:model-face-frozen`、`check:mcp-payload`、`check:model-schema`、`check:verb-host-conformance`、`check:walkthroughs`、`typecheck`、`lint:changed` 与所有受影响 Vitest 套件；验证 `model-schema-baseline.json` 0 违规、`tool-face-baseline.json` `field-descriptions-complete=0`、常驻 token 净降 `>= 180`。回滚直接 revert Commit 2 即可，无存盘结构变更。 | 门岗与单测收据 |
