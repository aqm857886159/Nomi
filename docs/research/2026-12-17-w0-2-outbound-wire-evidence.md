# W0-2a 出站工具与入参证据

四条协议的 8 个配置都完整送出 25 个内部工具，未发现已有约束被静默剥离或误发 `strict: true`，但 108 组输入中有 **55 组通过出站校验却被动词声明拒绝**，建议 W0-2b 先处理下表 8 个有动作或跨字段差异的动词，另在共用发布边界处理文本长度。

基准提交 `eafea573d2f97ed30b75e67d6b47a2c1e8927948`，安装版 `pi-ai 1.10.0`。验收对象是调用者能否按收到的声明构造可用参数。缺一条请求、漏一个工具、拒绝全部正例或放行全部反例都会使测试失败。只测本地最终请求、声明和入参处理，不推断远端接受率或实际生成成功率。

## 出站请求

每个配置在内存中截获一次 POST。分母 25 只取内部动词，另有 9 个辅助工具随请求一起核验。完全相等按 JSON 对象深比较，忽略键的顺序，保留数组顺序。“只补空数组”和“必填可空”两列分别统计只补根级 `required: []` 和把可选字段改成必填可空的工具。两种改写互斥，加上完全相等恰为 25。

| 协议 | compat | 实际 URL path | 完全相等 | strict 为真 | 只补空数组 | 必填可空 | 既有约束丢失 |
|---|---|---|---:|---|---:|---:|---|
| Protocol-1 (chat/completions) | supportsStrictMode=false | `/v1/chat/completions` | 25/25 | 无 | 0 | 0 | 0 |
| Protocol-1 (chat/completions) | supportsStrictMode=true | `/v1/chat/completions` | 18/25 | A+B | 1 | 6 | 0 |
| Protocol-2 (responses) | 默认 | `/v1/responses` | 25/25 | 无 | 0 | 0 | 0 |
| Protocol-2 (responses) | supportsStrictMode=true | `/v1/responses` | 18/25 | A+B | 1 | 6 | 0 |
| Protocol-3 (messages) | 默认 | `/v1/messages` | 16/25 | 无 | 9 | 0 | 0 |
| Protocol-3 (messages) | supportsStrictTools=true | `/v1/messages` | 12/25 | A+B | 7 | 6 | 0 |
| Protocol-4 (generative-contents) | 默认 | `/v1/models/probe:streamGenerateContent` | 25/25 | 无 | 0 | 0 | 0 |
| Protocol-4 (generative-contents) | supportsStrictMode=true | `/v1/models/probe:streamGenerateContent` | 18/25 | 无，整请求 VALIDATED | 1 | 6 | 0 |

- **A，11 个内部工具**。`look_at_canvas`、`read_script`、`write_script`、`make_artifact`、`write_node_text`、`start_model_setup`、`check_job`、`search_library`、`undo`、`export_video`、`cancel_job`。均声明 `constrainedSampling={type:"json_schema",strict:"prefer"}`。其余内部工具中 13 个为 false，原生装配的 `list_models` 未设置。
- **B，5 个原生工具**。`read`、`edit`、`write`、`bash`、`powershell`。前两条协议开启时其余 18 个工具显式发 false，第三条开启时其余 18 个省略该字段。四条普通配置均省略。第四条开启时只改变整体模式及相应 schema。
- **6 个工具的 11 个可选字段**。`read_script.scope`、`write_node_text.mode`、`start_model_setup.provider`、`search_library.{kind,language,model}`、`undo.expectedRevision`、`export_video.{outputName,aspectRatio,resolution,quality}`。开启后必须提供键，值用 `anyOf` 保留原分支并增加 null。对原始 JSON，省略键的写法收紧，值域扩至 null。6 个最小正例在开启后均被出站校验拒绝，逐个补 null 后均通过，本地以原 parameters 校验又得到原最小输入，6/6 通过 Zod。这 6 次配对复核单列，未扩充语料分母。

### 捕获点与可证范围

1. `laneHost.mts:157`、`laneHostDrive.mts:177` 和 `laneProviderGuard.mts:296` 给出装配与流入口。测试用 `bindLaneTool` 和 `createLaneTools` 装配 24 项，另用 `createLaneModelRead` 装配 1 项。原生工厂和分组定义按普查口径加入，走 `toToolDeclaration → createInitialSystemMessage → createLaneStreamFn → models.streamSimple`。没有附件改写、历史增删或真实凭据。
2. `laneModelProvider.mts:252–258,312–400` 负责配置与注入。第一条协议仅显式 true 开启。测试除第一条显式 false 外，普通组传空 compat，另测四个显式开启分支。使用统一测试标识 `probe` 与基址 `https://wire.invalid/v1`。未设置 `requestBodyOverrides`，其可选字段为温度和思考开关。第三条路由经宿主去掉重复版本段。第四条默认还受标识识别影响，表内结论限本配置。
3. 已安装包 `dist/api` 中，按上表协议顺序，第一条入口 125–136、1091–1120 行经 `tools[].function.parameters`，第二条入口 139–150 行及共享转换 363–394 行经 `tools[].parameters`，第三条入口 513–543、1415–1450 行经 `tools[].input_schema`，第四条入口 40–42、270–305 行及共享转换 432–480 行经 `tools[].functionDeclarations[].parametersJsonSchema`。各入口文件由 `laneModelProvider.mts:75` 的协议表及对应懒加载模块定位。共用 `constrained-sampling.js` 处理严格转换。
4. 在传给 `createNomiProvider` 的 fetch 中用 `new Request(input, init)` 保留 SDK 序列化结果，核对来源、路径、方法、内容类型、唯一请求及正文。全局 fetch 设为禁止调用，注入点返回本地 400 结束流，重试为零。无监听端口、外网或付费请求。未用 `onPayload` 充当出站证据。
5. `mcpProtocol.ts:329` 的 `createMcpProtocol` 接收 JSON-RPC `tools/list`，经 `mcpPassiveDiscovery.ts:49,120` 返回结果。对 send 帧做 JSON 往返后按顺序逐项核对 name、description 和 inputSchema。未调用 MCP 领域操作，未把 MCP 的 `runtimeInputSchema` 当作广播内容。

## 主表与交集

`scripts/check-model-schema.ts:103–130` 的主表有 **50 个发布项**。内部为常驻 10、分组 14、原生目录 1，MCP 为 25。按实际工具名交集 0，并集 50。按注册表的动词身份交集 8，映射为 6 个投影名，其中画布读取被合入 `nomi_read`。其余手写传输工具即使业务类似也不强配。表中序号只用于本报告。

`scripts/check-model-schema.node-test.mjs:154–174` 普查再加 8 个工厂工具 `read/grep/find/ls/edit/write/bash/powershell` 和 `nomi_request_tools`，共 **59**。本测试每个 POST 取整套 34 项，另查 25 项 MCP。普通桌面非 Windows 菜单按 `laneCodingTools.mts` 去掉 `powershell` 后是 33 项，59 项普查没有假设一台机器会同时使用所有工具。

### 1–25 内部工具逐协议明细

协议列按上表顺序，箭头左为普通配置、右为开启配置。“=”表示全等，“空”表示仅补空 required，“补”表示可选键改成必填可空。关键字按 `properties/required/enum/additionalProperties/anyOf` 递归统计出现次数。右端为该动词的出站通过且预处理后声明拒绝数 / 固定输入数。

| 序 | 工具 | 组 | 共用投影 | 发布关键字 | Protocol-1 (chat/completions) | Protocol-2 (responses) | Protocol-3 (messages) | Protocol-4 (generative-contents) | 采样 | 差异/输入 |
|---:|---|---|---|---|---|---|---|---|---|---:|
| 1 | `look_at_canvas` | 常驻 | nomi_read¹ | 1/0/0/1/0 | =→空 | =→空 | 空→空 | =→空 | 偏好 | 0/2 |
| 2 | `read_script` | 常驻 | nomi_document_read | 1/0/1/1/0 | =→补 | =→补 | 空→补 | =→补 | 偏好 | 1/4 |
| 3 | `read_timeline` | 常驻 | nomi_timeline_read | 1/0/0/1/0 | =→= | =→= | 空→空 | =→= | 关闭 | 2/3 |
| 4 | `write_script` | 常驻 | nomi_document_edit | 1/1/1/1/0 | =→= | =→= | =→= | =→= | 偏好 | 1/3 |
| 5 | `arrange_canvas` | 常驻 | — | 2/1/1/2/0 | =→= | =→= | 空→空 | =→= | 关闭 | 3/5 |
| 6 | `make_artifact` | 常驻 | — | 1/1/1/1/0 | =→= | =→= | =→= | =→= | 偏好 | 1/2 |
| 7 | `write_node_text` | 常驻 | — | 1/1/1/1/0 | =→补 | =→补 | =→补 | =→补 | 偏好 | 1/3 |
| 8 | `stage_shot` | 常驻 | — | 28/26/32/30/4 | =→= | =→= | 空→空 | =→= | 关闭 | 5/7 |
| 9 | `start_model_setup` | 常驻 | — | 1/0/0/1/0 | =→补 | =→补 | 空→补 | =→补 | 偏好 | 1/3 |
| 10 | `ask_user` | 常驻 | — | 3/3/0/3/0 | =→= | =→= | =→= | =→= | 关闭 | 1/3 |
| 11 | `preview_timeline` | timeline | nomi_timeline_read | 1/1/0/1/0 | =→= | =→= | =→= | =→= | 关闭 | 0/2 |
| 12 | `look_at_media` | media | nomi_media_query | 2/0/1/2/0 | =→= | =→= | 空→空 | =→= | 关闭 | 4/7 |
| 13 | `check_job` | generation | — | 1/1/1/1/0 | =→= | =→= | =→= | =→= | 偏好 | 1/2 |
| 14 | `search_library` | skills | — | 1/1/2/1/0 | =→补 | =→补 | =→补 | =→补 | 偏好 | 1/3 |
| 15 | `read_transcript` | media | nomi_transcript_read | 1/0/0/1/0 | =→= | =→= | 空→空 | =→= | 关闭 | 1/2 |
| 16 | `find_transcript` | media | nomi_transcript_read | 1/1/0/1/0 | =→= | =→= | =→= | =→= | 关闭 | 1/2 |
| 17 | `draft_shots` | generation | — | 4/1/7/5/0 | =→= | =→= | =→= | =→= | 关闭 | 10/14 |
| 18 | `generate` | generation | — | 1/1/0/1/0 | =→= | =→= | =→= | =→= | 关闭 | 1/2 |
| 19 | `edit_timeline` | timeline | — | 5/3/7/5/0 | =→= | =→= | =→= | =→= | 关闭 | 14/24 |
| 20 | `undo` | timeline | — | 1/1/0/1/0 | =→补 | =→补 | =→补 | =→补 | 偏好 | 1/3 |
| 21 | `delete_from_canvas` | maintenance | — | 1/1/0/1/0 | =→= | =→= | =→= | =→= | 关闭 | 1/2 |
| 22 | `export_video` | media | — | 1/1/3/1/0 | =→补 | =→补 | =→补 | =→补 | 偏好 | 1/3 |
| 23 | `cancel_job` | media | — | 1/1/1/1/0 | =→= | =→= | =→= | =→= | 偏好 | 1/2 |
| 24 | `save_skill` | skills | — | 1/1/0/1/0 | =→= | =→= | =→= | =→= | 关闭 | 1/3 |
| 25 | `list_models` | models | — | 1/0/1/1/0 | =→= | =→= | 空→空 | =→= | 未设 | 1/2 |

¹ 注册表投影名为 `nomi_canvas_read`，线上通过 `nomi_read` 的 canvas 目标访问。

25 项发布树共 63 处 properties、47 处 required、60 处 enum、66 处 additionalProperties 和 4 处 anyOf。既有键、枚举、额外属性规则及 `stage_shot` 的 4 处嵌套 anyOf 全部保留。内部原树的 allOf、if、then、oneOf 均为零，无法从本批证明任意将来条件都能透传。尤其 Protocol-3 (messages) 的普通分支重建根对象，只复制指定键，新增根条件前须再验。每项均有完整树断言，严格转换另按上面 11 个字段独立核对。

### 26–50 MCP 工具与 14 条存量

25/25 与 `MCP_TOOL_RESOLVER.list()` 一致，包括 12 对 if/then、7 个 else、2 个 anyOf。allOf、oneOf 各 0。字段数取根 properties，字符数取描述 trim 后的长度。每条违规的冻结身份是 `mcp/` 加工具名，规则列逐个列出，同行两项分开计。

| 序 | MCP 工具 | 字段 | 字符 | 条件与联合 | 冻结规则 |
|---:|---|---:|---:|---|---|
| 26 | `nomi_session_open` | 2 | 50 | — | thin-description |
| 27 | `nomi_read` | 13 | 217 | if×1、then×1 | missing-example |
| 28 | `nomi_canvas_edit` | 34 | 739 | if×7、then×7、else×6 | — |
| 29 | `nomi_asset_import` | 3 | 74 | — | thin-description |
| 30 | `nomi_operation_plan` | 21 | 84 | anyOf×2 | thin-description、missing-example |
| 31 | `nomi_operation_preview` | 3 | 39 | — | thin-description |
| 32 | `nomi_operation_gate` | 8 | 151 | if×1、then×1 | — |
| 33 | `nomi_operation_execute` | 6 | 14 | — | thin-description |
| 34 | `nomi_operation_control` | 5 | 103 | if×1、then×1 | thin-description |
| 35 | `nomi_run_start` | 6 | 52 | — | thin-description |
| 36 | `nomi_run_control` | 5 | 57 | — | thin-description |
| 37 | `nomi_artifact_review` | 8 | 42 | — | thin-description |
| 38 | `nomi_run_gate` | 9 | 72 | — | thin-description |
| 39 | `nomi_project_create` | 1 | 21 | — | thin-description |
| 40 | `nomi_canvas_maintenance` | 7 | 75 | — | thin-description |
| 41 | `nomi_document_read` | 4 | 141 | — | — |
| 42 | `nomi_document_edit` | 5 | 123 | — | — |
| 43 | `nomi_timeline_read` | 5 | 163 | — | — |
| 44 | `nomi_timeline_edit` | 7 | 594 | if×2、then×2、else×1 | — |
| 45 | `nomi_export_job` | 5 | 126 | — | — |
| 46 | `nomi_media_query` | 9 | 146 | — | — |
| 47 | `nomi_transcript_read` | 9 | 282 | — | — |
| 48 | `nomi_model_setup` | 12 | 716 | — | — |
| 49 | `nomi_try_model` | 6 | 130 | — | — |
| 50 | `nomi_remove_provider` | 3 | 271 | — | — |

`scripts/check-model-schema.ts:56–58,137–139,187–190,222–238` 规定少于 120 字符计 thin-description，根字段至少 10 个又没有内联 JSON 对象示例计 missing-example。实测分别为 12 和 2，`nomi_operation_plan` 两项均中，故共 13 个工具、14 条身份。测试按规则与 `scripts/model-schema-baseline.json` 逐项比较。它们是说明和示例欠账，不能用于推算入参错误率。

## 108 组冻结输入

主指标 **55/108** 计入同一原始输入上“出站通过，动词 prepareArguments 后 safeParse 拒绝或预处理直接拒绝”的行。四条协议各两组独立重放，分别得到相同分数。每个工具至少一正一反，时间轴覆盖全部 10 种 kind。按工具名和 caseId 去重，8 次重放共 864 次出站判定，分母仍是 108 个输入。样本有意覆盖边界，不代表线上出错概率。

| 判据 | 普通 | 开启 |
|---|---:|---:|
| 出站通过 | 102/108 | 96/108 |
| 原始 Zod 通过 | 50/108 | 50/108 |
| 预处理后声明通过 | 49/108 | 49/108 |
| 出站通、原始 Zod 拒 | 52/108 | 52/108 |
| 出站通、预处理后声明拒 | 55/108 | 55/108 |
| 出站拒、预处理后声明通 | 2/108 | 8/108 |
| 出站与预处理后声明均通 | 47/108 | 41/108 |
| 出站与预处理后声明均拒 | 4/108 | 4/108 |

- **52 到 55**。额外 3 行是 `stage_shot/reference`、`draft_shots/ratio`、`draft_shots/duration`。另有 `stage_shot/window` 同时违反原始 Zod 和预处理规则，只计一次。反向差异中 `look_at_canvas/extra` 和 `write_script/alias` 可由预处理修正，开启后还多 6 个缺省键正例。
- **55 到 53**。出站验证使用 `pi-ai/dist/utils/validation.js:49` 的 `validateToolArguments`，有类型归一化能力。声明列独立接收原输入，避免用已归一化的值掩盖差异。另按 `laneToolInputBoundary.mts:98,145,206`、`pi-agent-core/dist/agent-loop.js:497–498` 和 `laneTools.mts:208` 的次序，重放普通出站通过项的预处理、本地原 parameters 校验、领域 Zod。此时 `read_script/null` 的 scope 被移除，校验通过。`list_models/blank` 则由 `laneModelRead.mts` 原生处理，空目录实测返回 `unknown_model_identity`，没有走领域工具的 Zod 拒绝路径。余下 **53 行**触发领域入参拒绝，未执行任何领域写操作。
- **旧摘要的 11/50**。本提交可定位 50 个发布项，在此工作树中未找到 S2 原始的逐行输入、选择规则或断言，无法逐条复验那 11 条反例，也无法确认其与本表重叠数。这里不将旧数字作为验收基线。严格偏好的 11 个内部工具和可空化的 11 个字段也与旧反例数口径不同。

### 逐行对照

“出站”两值依次为普通、开启，四条协议逐行相同。“原”是 `schema.safeParse(input)`，“预后”是先运行声明的 `prepareArguments` 再做同一校验，无钩子时直接校验。“预拒”指钩子抛出领域失败。末列保留首个 Zod 问题码与路径或预处理失败码。输入均为完整 JSON。

| 序 | 工具 | caseId | 输入 | 出站 | 原 | 预后 | 判据或根因 |
|---:|---|---|---|---|---|---|---|
| 1 | `look_at_canvas` | empty | `{}` | 通/通 | 通 | 通 | 无参数 |
| 2 | `look_at_canvas` | extra | `{"scope":"full"}` | 拒/拒 | 拒 | 通 | 预处理忽略多余字段 · `unrecognized_keys:` |
| 3 | `read_script` | default | `{}` | 通/拒 | 通 | 通 | 省略 scope |
| 4 | `read_script` | selection | `{"scope":"selection"}` | 通/通 | 通 | 通 | 合法范围 |
| 5 | `read_script` | bad | `{"scope":"page"}` | 拒/拒 | 拒 | 拒 | 范围枚举外 · `invalid_enum_value:scope` |
| 6 | `read_script` | null | `{"scope":null}` | 通/通 | 拒 | 拒 | 空值与缺省不同 · `invalid_type:scope` |
| 7 | `read_timeline` | range | `{"startFrame":1,"endFrame":2}` | 通/通 | 通 | 通 | 成对递增 |
| 8 | `read_timeline` | half | `{"startFrame":1}` | 通/通 | 拒 | 拒 | 缺右端 · `custom:endFrame` |
| 9 | `read_timeline` | back | `{"startFrame":2,"endFrame":1}` | 通/通 | 拒 | 拒 | 范围倒置 · `custom:endFrame` |
| 10 | `write_script` | end | `{"where":"end","content":"x"}` | 通/通 | 通 | 通 | 正文非空 |
| 11 | `write_script` | blank | `{"where":"end","content":""}` | 通/通 | 拒 | 拒 | 正文至少一字 · `too_small:content` |
| 12 | `write_script` | alias | `{"where":"end","body":"x"}` | 拒/拒 | 拒 | 通 | 预处理接受别名 body · `invalid_type:content` |
| 13 | `arrange_canvas` | tidy | `{"tidy":true}` | 通/通 | 通 | 通 | 单独重排 |
| 14 | `arrange_canvas` | link | `{"links":[{"fromId":"a","toId":"b"}]}` | 通/通 | 通 | 通 | 单独连边 |
| 15 | `arrange_canvas` | neither | `{}` | 通/通 | 拒 | 拒 | 缺少动作 · `custom:links` |
| 16 | `arrange_canvas` | both | `{"tidy":true,"links":[{"fromId":"a","toId":"b"}]}` | 通/通 | 拒 | 拒 | 两动作互斥 · `custom:links` |
| 17 | `arrange_canvas` | category | `{"categoryId":"c","links":[{"fromId":"a","toId":"b"}]}` | 通/通 | 拒 | 拒 | 类别仅用于重排 · `custom:categoryId` |
| 18 | `make_artifact` | text | `{"fileType":"text","title":"t","content":"x"}` | 通/通 | 通 | 通 | 内容与标题齐全 |
| 19 | `make_artifact` | blank | `{"fileType":"text","title":" ","content":"x"}` | 通/通 | 拒 | 拒 | 标题去空白后为空 · `too_small:title` |
| 20 | `write_node_text` | default | `{"nodeId":"n","text":"x"}` | 通/拒 | 通 | 通 | 省略 mode |
| 21 | `write_node_text` | append | `{"nodeId":"n","text":"x","mode":"append"}` | 通/通 | 通 | 通 | 追加正文 |
| 22 | `write_node_text` | blank | `{"nodeId":"n","text":"","mode":"append"}` | 通/通 | 拒 | 拒 | 正文为空 · `too_small:text` |
| 23 | `stage_shot` | edit | `{"target":{"directorNodeId":"n"},"baseRevision":"r","edits":[{"op":"replace","path":"/shots/a/window","value":[0,2]}]}` | 通/通 | 通 | 通 | 修改具备目标与版本 |
| 24 | `stage_shot` | empty | `{}` | 通/通 | 拒 | 拒 | 计划与修改至少一个 · `custom:plan` |
| 25 | `stage_shot` | revision | `{"target":{"directorNodeId":"n"},"edits":[{"op":"replace","path":"/shots/a/window","value":[0,2]}]}` | 通/通 | 拒 | 拒 | 修改缺版本 · `custom:edits` |
| 26 | `stage_shot` | target | `{"target":{"directorNodeId":"n","shotId":"s"},"baseRevision":"r","edits":[{"op":"replace","path":"/shots/a/window","value":[0,2]}]}` | 通/通 | 拒 | 拒 | 目标互斥 · `custom:target` |
| 27 | `stage_shot` | create | `{"plan":{"scene":{"environment":"day","template":"room","tags":["x"]},"actors":[{"id":"a","kind":"person","desc":"x","placement":{"relation":"at","ref":"s1-room-floor"}}],"shots":[{"id":"s","window":[0,2],"transitionIn":"cut","subject":"a","size":"中景","angle":{"over_shoulder":"a"},"height":"eye","move":{"kind":"static"}}]}}` | 通/通 | 通 | 通 | 完整计划 |
| 28 | `stage_shot` | reference | `{"plan":{"scene":{"environment":"day","template":"room","tags":["x"]},"actors":[{"id":"a","kind":"person","desc":"x","placement":{"relation":"at","ref":"s1-room-floor"}}],"shots":[{"id":"s","window":[0,2],"transitionIn":"cut","subject":"missing","size":"中景","angle":{"over_shoulder":"a"},"height":"eye","move":{"kind":"static"}}]}}` | 通/通 | 通 | 预拒 | 计划引用未声明角色 · `capability_input_invalid` |
| 29 | `stage_shot` | window | `{"plan":{"scene":{"environment":"day","template":"room","tags":["x"]},"actors":[{"id":"a","kind":"person","desc":"x","placement":{"relation":"at","ref":"s1-room-floor"}}],"shots":[{"id":"s","window":[2,1],"transitionIn":"cut","subject":"a","size":"中景","angle":{"over_shoulder":"a"},"height":"eye","move":{"kind":"static"}}]}}` | 通/通 | 拒 | 预拒 | 窗口倒置 · `custom:plan.shots.0.window` · `capability_input_invalid` |
| 30 | `start_model_setup` | default | `{}` | 通/拒 | 通 | 通 | 省略 provider |
| 31 | `start_model_setup` | named | `{"provider":"p"}` | 通/通 | 通 | 通 | 名称非空 |
| 32 | `start_model_setup` | blank | `{"provider":" "}` | 通/通 | 拒 | 拒 | 名称去空白后为空 · `too_small:provider` |
| 33 | `ask_user` | ask | `{"questions":[{"question":"x"}]}` | 通/通 | 通 | 通 | 问题非空 |
| 34 | `ask_user` | option | `{"questions":[{"question":"x","options":[{"label":" "}]}]}` | 通/通 | 拒 | 拒 | 选项去空白后为空 · `too_small:questions.0.options.0.label` |
| 35 | `ask_user` | empty | `{"questions":[]}` | 拒/拒 | 拒 | 拒 | 至少一个问题 · `too_small:questions` |
| 36 | `preview_timeline` | first | `{"frame":0}` | 通/通 | 通 | 通 | 首帧 |
| 37 | `preview_timeline` | negative | `{"frame":-1}` | 拒/拒 | 拒 | 拒 | 帧号非负 · `too_small:frame` |
| 38 | `look_at_media` | search | `{"query":"x"}` | 通/通 | 通 | 通 | 搜索 |
| 39 | `look_at_media` | frames | `{"assetId":"a","startFrame":0,"endFrame":1}` | 通/通 | 通 | 通 | 有效素材区间 |
| 40 | `look_at_media` | wave | `{"assetId":"a","waveform":{"startSeconds":0,"endSeconds":1}}` | 通/通 | 通 | 通 | 有效波形区间 |
| 41 | `look_at_media` | asset | `{"waveform":{}}` | 通/通 | 拒 | 拒 | 波形缺素材 · `custom:assetId` |
| 42 | `look_at_media` | half | `{"assetId":"a","startFrame":1}` | 通/通 | 拒 | 拒 | 帧缺右端 · `custom:endFrame` |
| 43 | `look_at_media` | reverse | `{"assetId":"a","waveform":{"startSeconds":2,"endSeconds":1}}` | 通/通 | 拒 | 拒 | 波形范围倒置 · `custom:waveform.endSeconds` |
| 44 | `look_at_media` | mix | `{"query":"x","assetId":"a","waveform":{}}` | 通/通 | 拒 | 拒 | 搜索与波形互斥 · `custom:assetId` |
| 45 | `check_job` | job | `{"domain":"generation","jobId":"a"}` | 通/通 | 通 | 通 | 任务号非空 |
| 46 | `check_job` | blank | `{"domain":"generation","jobId":""}` | 通/通 | 拒 | 拒 | 任务号为空 · `too_small:jobId` |
| 47 | `search_library` | query | `{"query":"x"}` | 通/拒 | 通 | 通 | 仅给关键词 |
| 48 | `search_library` | full | `{"query":"x","kind":"video","language":"en","model":"m"}` | 通/通 | 通 | 通 | 过滤条件齐全 |
| 49 | `search_library` | blank | `{"query":"","kind":"video","language":"en","model":"m"}` | 通/通 | 拒 | 拒 | 关键词为空 · `too_small:query` |
| 50 | `read_transcript` | from | `{"fromFrame":1}` | 通/通 | 通 | 通 | 允许单端 |
| 51 | `read_transcript` | equal | `{"fromFrame":1,"toFrame":1}` | 通/通 | 拒 | 拒 | 双端须递增 · `custom:toFrame` |
| 52 | `find_transcript` | query | `{"query":"x"}` | 通/通 | 通 | 通 | 关键词非空 |
| 53 | `find_transcript` | blank | `{"query":" "}` | 通/通 | 拒 | 拒 | 关键词去空白后为空 · `too_small:query` |
| 54 | `draft_shots` | create | `{"shots":[{"prompt":"x"}]}` | 通/通 | 通 | 通 | 新建带提示词 |
| 55 | `draft_shots` | append | `{"operationId":"o","shots":[{"prompt":"x","title":"t"}]}` | 通/通 | 通 | 通 | 追加新镜 |
| 56 | `draft_shots` | revise | `{"operationId":"o","shots":[{"shotId":"s","prompt":"y"}]}` | 通/通 | 通 | 通 | 按编号修订 |
| 57 | `draft_shots` | prompt | `{"shots":[{}]}` | 通/通 | 拒 | 拒 | 新建缺提示词 · `custom:shots.0.prompt` |
| 58 | `draft_shots` | orphan | `{"shots":[{"shotId":"s","prompt":"y"}]}` | 通/通 | 拒 | 拒 | 修订缺计划号 · `custom:shots.0.shotId` |
| 59 | `draft_shots` | empty | `{"operationId":"o","shots":[{"shotId":"s"}]}` | 通/通 | 拒 | 拒 | 修订无改动 · `custom:shots.0` |
| 60 | `draft_shots` | mixed | `{"operationId":"o","shots":[{"shotId":"s","prompt":"y"},{"prompt":"x"}]}` | 通/通 | 拒 | 拒 | 修订追加混排 · `custom:shots.1.shotId` |
| 61 | `draft_shots` | duplicate | `{"operationId":"o","shots":[{"shotId":"s","prompt":"y"},{"shotId":"s","prompt":"y"}]}` | 通/通 | 拒 | 拒 | 重复镜号 · `custom:shots.1.shotId` |
| 62 | `draft_shots` | new | `{"operationId":"o","shots":[{"shotId":"s","prompt":"y"}],"newPlan":true}` | 通/通 | 拒 | 拒 | 新建与旧计划互斥 · `custom:newPlan` |
| 63 | `draft_shots` | title | `{"operationId":"o","shots":[{"shotId":"s","prompt":"y","title":"t"}]}` | 通/通 | 拒 | 拒 | 修订禁改标题 · `custom:shots.0.title` |
| 64 | `draft_shots` | role | `{"operationId":"o","shots":[{"shotId":"s","prompt":"y","role":"shot"}]}` | 通/通 | 拒 | 拒 | 修订禁改角色 · `custom:shots.0.role` |
| 65 | `draft_shots` | ratio | `{"shots":[{"prompt":"x","parameters":{"aspectRatio":"1:1"}}]}` | 通/通 | 通 | 预拒 | 比例须在镜头层 · `wrong_verb` |
| 66 | `draft_shots` | duration | `{"shots":[{"prompt":"x","durationSec":2,"parameters":{"duration":1}}]}` | 通/通 | 通 | 预拒 | 时长冲突 · `wrong_verb` |
| 67 | `draft_shots` | same | `{"shots":[{"prompt":"x","durationSec":2,"parameters":{"duration":2}}]}` | 通/通 | 通 | 通 | 时长一致 |
| 68 | `generate` | plan | `{"operationId":"o"}` | 通/通 | 通 | 通 | 计划号非空 |
| 69 | `generate` | shot | `{"operationId":"o","shotIds":[""]}` | 通/通 | 拒 | 拒 | 镜号为空 · `too_small:shotIds.0` |
| 70 | `edit_timeline` | move | `{"baseRevision":"r","summary":"x","operations":[{"kind":"move","clipId":"c","startFrame":0}]}` | 通/通 | 通 | 通 | 分支字段齐全 |
| 71 | `edit_timeline` | move-bad | `{"baseRevision":"r","summary":"x","operations":[{"kind":"move","clipId":"c"}]}` | 通/通 | 拒 | 拒 | 缺 startFrame · `invalid_union:operations.0` |
| 72 | `edit_timeline` | remove | `{"baseRevision":"r","summary":"x","operations":[{"kind":"remove","clipId":"c"}]}` | 通/通 | 通 | 通 | 分支字段齐全 |
| 73 | `edit_timeline` | remove-bad | `{"baseRevision":"r","summary":"x","operations":[{"kind":"remove"}]}` | 通/通 | 拒 | 拒 | 缺 clipId 或 clipIds · `custom:operations.0` |
| 74 | `edit_timeline` | split | `{"baseRevision":"r","summary":"x","operations":[{"kind":"split","clipId":"c","atFrame":1}]}` | 通/通 | 通 | 通 | 分支字段齐全 |
| 75 | `edit_timeline` | split-bad | `{"baseRevision":"r","summary":"x","operations":[{"kind":"split","clipId":"c"}]}` | 通/通 | 拒 | 拒 | 缺 atFrame · `invalid_union:operations.0` |
| 76 | `edit_timeline` | trim | `{"baseRevision":"r","summary":"x","operations":[{"kind":"trim","clipId":"c","edge":"left","deltaFrame":1}]}` | 通/通 | 通 | 通 | 分支字段齐全 |
| 77 | `edit_timeline` | trim-bad | `{"baseRevision":"r","summary":"x","operations":[{"kind":"trim","clipId":"c","deltaFrame":1}]}` | 通/通 | 拒 | 拒 | 缺 edge · `invalid_union:operations.0` |
| 78 | `edit_timeline` | source-window | `{"baseRevision":"r","summary":"x","operations":[{"kind":"source-window","clipId":"c","sourceStartFrame":0,"sourceEndFrame":1}]}` | 通/通 | 通 | 通 | 分支字段齐全 |
| 79 | `edit_timeline` | source-window-bad | `{"baseRevision":"r","summary":"x","operations":[{"kind":"source-window","clipId":"c","sourceStartFrame":0}]}` | 通/通 | 拒 | 拒 | 缺 sourceEndFrame · `invalid_union:operations.0` |
| 80 | `edit_timeline` | ripple | `{"baseRevision":"r","summary":"x","operations":[{"kind":"ripple","fromFrame":1,"deltaFrame":1}]}` | 通/通 | 通 | 通 | 分支字段齐全 |
| 81 | `edit_timeline` | ripple-bad | `{"baseRevision":"r","summary":"x","operations":[{"kind":"ripple","deltaFrame":1}]}` | 通/通 | 拒 | 拒 | 缺 fromFrame · `invalid_union:operations.0` |
| 82 | `edit_timeline` | transition | `{"baseRevision":"r","summary":"x","operations":[{"kind":"transition","action":"set","fromClipId":"c","toClipId":"d","type":"cut"}]}` | 通/通 | 通 | 通 | 分支字段齐全 |
| 83 | `edit_timeline` | transition-bad | `{"baseRevision":"r","summary":"x","operations":[{"kind":"transition","action":"set","fromClipId":"c","toClipId":"d"}]}` | 通/通 | 拒 | 拒 | 设置缺 type · `custom:operations.0.type` |
| 84 | `edit_timeline` | text | `{"baseRevision":"r","summary":"x","operations":[{"kind":"text","action":"layout","clipId":"c","scale":1}]}` | 通/通 | 通 | 通 | 分支字段齐全 |
| 85 | `edit_timeline` | text-bad | `{"baseRevision":"r","summary":"x","operations":[{"kind":"text","action":"layout","clipId":"c"}]}` | 通/通 | 拒 | 拒 | 缺布局变化 · `custom:operations.0` |
| 86 | `edit_timeline` | clip-audio | `{"baseRevision":"r","summary":"x","operations":[{"kind":"clip-audio","clipId":"c","audio":{"muted":true}}]}` | 通/通 | 通 | 通 | 分支字段齐全 |
| 87 | `edit_timeline` | clip-audio-bad | `{"baseRevision":"r","summary":"x","operations":[{"kind":"clip-audio","clipId":"c","audio":{}}]}` | 通/通 | 拒 | 拒 | 空音频补丁 · `custom:operations.0.audio` |
| 88 | `edit_timeline` | clip-framing | `{"baseRevision":"r","summary":"x","operations":[{"kind":"clip-framing","clipId":"c","framing":{"scale":1}}]}` | 通/通 | 通 | 通 | 分支字段齐全 |
| 89 | `edit_timeline` | clip-framing-bad | `{"baseRevision":"r","summary":"x","operations":[{"kind":"clip-framing","clipId":"c","framing":{}}]}` | 通/通 | 拒 | 拒 | 空构图补丁 · `custom:operations.0.framing` |
| 90 | `edit_timeline` | transition-action | `{"baseRevision":"r","summary":"x","operations":[{"kind":"transition","fromClipId":"c","toClipId":"d","action":"layout"}]}` | 通/通 | 拒 | 拒 | 合并枚举越界 · `invalid_union:operations.0` |
| 91 | `edit_timeline` | transition-remove | `{"baseRevision":"r","summary":"x","operations":[{"kind":"transition","fromClipId":"c","toClipId":"d","action":"remove","type":"cut"}]}` | 通/通 | 拒 | 拒 | 移除禁带 type · `custom:operations.0.action` |
| 92 | `edit_timeline` | text-edit | `{"baseRevision":"r","summary":"x","operations":[{"kind":"text","action":"edit","clipId":"c","text":"x","scale":1}]}` | 通/通 | 拒 | 拒 | 编辑禁带布局 · `custom:operations.0.scale` |
| 93 | `edit_timeline` | move-extra | `{"baseRevision":"r","summary":"x","operations":[{"kind":"move","clipId":"c","startFrame":1,"atFrame":1}]}` | 通/通 | 拒 | 拒 | 混入切分字段 · `unrecognized_keys:operations.0` |
| 94 | `undo` | canvas | `{"changeId":"c"}` | 通/拒 | 通 | 通 | 省略版本 |
| 95 | `undo` | timeline | `{"changeId":"timeline:v1:t","expectedRevision":"r"}` | 通/通 | 通 | 通 | 提供版本 |
| 96 | `undo` | blank | `{"changeId":"","expectedRevision":"r"}` | 通/通 | 拒 | 拒 | 变更号为空 · `too_small:changeId` |
| 97 | `delete_from_canvas` | unique | `{"nodeIds":["a","b"]}` | 通/通 | 通 | 通 | 节点唯一 |
| 98 | `delete_from_canvas` | duplicate | `{"nodeIds":["a","a"]}` | 通/通 | 拒 | 拒 | 节点重复 · `custom:nodeIds` |
| 99 | `export_video` | minimal | `{"expectedRevision":"r"}` | 通/拒 | 通 | 通 | 省略导出选项 |
| 100 | `export_video` | full | `{"expectedRevision":"r","outputName":"x","aspectRatio":"1:1","resolution":"720p","quality":"high"}` | 通/通 | 通 | 通 | 选项齐全 |
| 101 | `export_video` | blank | `{"expectedRevision":"r","outputName":"","aspectRatio":"1:1","resolution":"720p","quality":"high"}` | 通/通 | 拒 | 拒 | 文件名为空 · `too_small:outputName` |
| 102 | `cancel_job` | job | `{"domain":"export","jobId":"j"}` | 通/通 | 通 | 通 | 任务号非空 |
| 103 | `cancel_job` | blank | `{"domain":"export","jobId":""}` | 通/通 | 拒 | 拒 | 任务号为空 · `too_small:jobId` |
| 104 | `save_skill` | save | `{"dirName":"d","skillMarkdown":"x"}` | 通/通 | 通 | 通 | 名与正文齐全 |
| 105 | `save_skill` | blank | `{"dirName":"d","skillMarkdown":" "}` | 通/通 | 拒 | 拒 | 正文去空白后为空 · `too_small:skillMarkdown` |
| 106 | `save_skill` | path | `{"dirName":"../d","skillMarkdown":"x"}` | 拒/拒 | 拒 | 拒 | 目录名模式不符 · `invalid_string:dirName` |
| 107 | `list_models` | list | `{"kind":"video"}` | 通/通 | 通 | 通 | 合法类型 |
| 108 | `list_models` | blank | `{"model":""}` | 通/通 | 拒 | 拒 | 声明要求名称非空 · `too_small:model` |

## PR-W0-2b 的修改范围

**先处理 8 个动词的 40 行语义差异**。同一动作的必填、互斥和可用字段应从一份声明派生，供内部发布、MCP 可表达的条件以及执行校验共用。保留只能在运行时判断的引用、数值关系和唯一性检查。对外不支持的条件要在该动作的字段说明与正例中明确，不能声称远端已经强制执行。

| 动词 | 行数 | 已复现的缺口 |
|---|---:|---|
| `edit_timeline` | 14 | 拍平操作后只共同要求 kind，分支必填、合并 action 枚举、额外字段、非空补丁在执行时才收紧 |
| `draft_shots` | 10 | 新建、追加、修订的字段依赖和互斥，重复镜号、禁改字段、比例位置与时长冲突 |
| `stage_shot` | 5 | 创建与修改互斥、目标与版本、角色引用、时间窗 |
| `look_at_media` | 4 | 模式互斥、素材依赖、帧与波形区间 |
| `arrange_canvas` | 3 | 连边与重排二选一，类别依赖重排 |
| `read_timeline` | 2 | 区间须成对且递增 |
| `read_transcript` | 1 | 两端均提供时须递增 |
| `delete_from_canvas` | 1 | 节点标识须唯一 |

**共用边界另处理 13 行文本差异**。涉及 `write_script`、`make_artifact`、`write_node_text`、`start_model_setup`、`ask_user`、`check_job`、`search_library`、`find_transcript`、`generate`、`undo`、`export_video`、`cancel_job`、`save_skill`。这些样本是空串或去空白后为空。`modelVisibleJsonSchema.ts:102–127` 按既有通用标准将长度等约束降为说明，不能逐个动词复制校验器。另核对 `list_models` 的名称契约与原生查询入口是否应共用非空校验。本次未发现其他动词、全局开关或请求适配器需要调整的证据。

最早分歧发生在发布前。`flatModelInput.ts:212–277` 将联合的分支条件转入文字与 transform，`verbs/readVerbs.ts`、`verbs/writeVerbs.ts`、`verbs/directorStageShotFace.ts` 还在 refinement 或预处理里判断动作。`verbDeclaration.ts` 装配期只证实示例能过原声明，原有结构检查无法用这些反例判断两侧接受集合。后续应先以本表对应正反例复测一类动作，检查发布和执行两侧是否同步改善，保留确有必要的协议差异，再推广。W0-2a 只记录现状。

## 复现

在同一提交和锁定依赖上执行以下命令。第一条逐行断言，第二条独立复核主表和冻结身份。

```sh
pnpm exec vitest run electron/agentLane/laneOutboundWireEvidence.test.ts
pnpm run check:model-schema
```

测试中的 `inputs` 固定了工具、caseId、原始输入、普通与开启出站判定、Zod 问题码和路径、原因及预处理差异。失败信息按工具、caseId 和原因定位。完整普查的既有对照在 `scripts/check-model-schema.node-test.mjs`（25/25 通过，主表 50 项、存量 14 条，工具预算亦通过）。

## W0-2b 收敛后复测对照

以 `77d70f23d` 复跑原始基线。逐行核对 108 组工具名、样本编号和输入未变。四种协议各跑普通和严格配置，每组的出站通过、预处理后声明拒绝均从 **55/108 → 30/108**。减少的 25 例中，14 例为空字符串或纯空白，11 例为时间轴分支缺项、动作或字段不符。

| 每种协议的判定 | 普通 | 严格 |
|---|---:|---:|
| 出站通过 | 102 → 77 | 96 → 76 |
| 出站通过、原始 Zod 拒绝 | 52 → 27 | 52 → 27 |
| 出站拒绝、预处理后声明通过 | 2 → 2 | 8 → 3 |

内部全组常驻估算 **9,798 → 9,930 token**，上限 10,000。展开操作分支后一度为 10,594，提取重复结构后为 9,545，补齐分支字段说明并精简提示后为 9,930。MCP 列表最大值 **47,767 → 47,265 B**（中文 47,212 B，英文 47,265 B），低于 48,000 B 线缆上限与 52,525 B 基线（外部聚合工具 `nomi_timeline_edit` 经 `transportSchemaFromZod` 从单一 `timelineEditPlanSchema` 机械派生扁平操作元素形状，内部 `edit_timeline` 保留 17 分支 `anyOf` 与 `$defs`）。19 个操作均可构造，30 个必填字段都有来源。

仅提取规范化后至少 80 字符、仍重复且整份声明变短的子树。根保留对象签名。八组请求中，`stage_shot` 均有 7 个定义、18 处引用，`edit_timeline` 有 2 个定义、4 处引用。原 A 组 11 个工具均无 `$defs` 或 `$ref`。其中 9 个新增 `pattern` 后按既有兼容规则关闭严格采样，仅 `look_at_canvas`、`read_script` 保留 `prefer`。

剩余 30 例按首次分歧归类，每例只计一次。

- **根级多动作 15 例**。画布整理与连边 3，分镜预览创建与修改 3，媒体搜索与波形模式 2，草稿新建、追加、修订的字段限制 7。
- **运行时校验与归一化 15 例**。时间轴和转写区间 3，媒体区间 2，角色引用和时间窗 2，草稿镜号去重、比例位置和时长冲突 3，空布局、音频和取景补丁 3，画布节点去重 1。另 1 例为 `read_script/null`，本地强转会移除空值，实际领域拒绝共 29 例。

`list_models` 的空名称在出站时已被拒绝。绕过出站校验直接调用原生查询仍返回 `unknown_model_identity`。以上只验证本地序列化和校验。
