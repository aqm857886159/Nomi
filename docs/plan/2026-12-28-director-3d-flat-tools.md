# 3D-BOX 模型面重构设计卡：`stage_shot` → `stage_scene` / `stage_cast` / `stage_camera`

> 状态：⏳ 已拍板·施工中（Slice T2，`aqm857886159/nomi-collab#486`）。基准 `origin/main@e4affff871`（已含止血 PR `Nomi#2563` / `ef827aa1d7`）。
> 上游方案：[2026-10-04-director-3dbox-phase3.md](2026-10-04-director-3dbox-phase3.md)（底层「意图计划 → 确定性编译器 → 手改覆盖层 → 实测回读」不变；§1 第 4 条「工具单一 `stage_shot` + 补丁」由本设计卡同 commit 替换删旧，见 P1 原则）。
> 必读依据：
> - [`docs/engineering/model-facing-tool-checklist.md`](../engineering/model-facing-tool-checklist.md)（L1–L30：调研先于实现、KV-cache 尾部追加顺序、JSON Schema 2020-12 + OpenAI function calling 子集、逐字段对照与同 commit 改名全扫）。
> - 外部调研正本：`aqm857886159/nomi-collab` `briefs/agent/director-3d-tool-research.md`（§0–§5）与 `briefs/agent/tool-research.md`（§2–§4）。
> - 官方规范引用：[Anthropic: Writing effective tools for AI agents](https://www.anthropic.com/engineering/writing-tools-for-agents)、[Anthropic: Define tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools)、[OpenAI: Function calling](https://developers.openai.com/api/docs/guides/function-calling)、[MCP Pagination](https://modelcontextprotocol.io/specification/latest/server/utilities/pagination)、[pi 参考实现逐层对照](../research/2026-10-01-pi-coding-agent-reference-conformance/report.md)。

## 0. 目标与边界

**要做成什么**：把当前 73 字段、6 层嵌套、11 路 `anyOf`、依赖 RFC-6902 路径字符串的单体 3D-BOX 动词 `stage_shot`，拆为 **3 个扁平、单用途、按名字局部合并的动词**：
- **`stage_scene`**（仅新建，无 `directorNodeId` / `baseRevision` / `edits`）
- **`stage_cast`**（已有舞台按 id 扁平 upsert / remove 角色、场景件、走位与布景）
- **`stage_camera`**（已有舞台按 id 扁平 upsert / remove 镜头、景别、机位与 `move` 局部合并）

并在**同一 commit** 删除旧 `stage_shot`、`directorStageShotModelSchema`、`editValueModel` 与不再被产品路径使用的 RFC-6902 `patch_director_plan` 传输分支（P1 禁双轨），同时补齐：
1. `look_at_canvas` 读面：`handAdjusted`（有创作者手改覆盖）与 `manual-stage`（无 `directorPlan` 的手建/旧版导演节点）显式标记；
2. 写口回执首行明确区分 `Created NEW 3D-BOX node <id> (attached to video shot "<title>" <shotId> | standalone)` 与 `Updated EXISTING 3D-BOX node <id> (<touched>; attached to video shot "<title>" <shotId> | standalone)`；
3. 延续并增强 `Nomi#2563`（`ef827aa1d7`）在 `applyDirectorWrite.ts` 的未选中且未打开手调舞台守卫，覆及 `upsert_director_cast` 与 `upsert_director_camera` 两条新语义写入操作。

**不动项**：
- 唯一编译器 `compileDirectorPlan`、手改覆盖层 `overlayDirectorProject`、撤销补偿 `applyProposalBatch` / `directorWriteCompensation`、花钱闸门 `directorPreviewSpendBlock`；
- 对外 MCP 的 `nomi_canvas_edit`（`create_staging_reference` / `create_camera_move`）保持字节级不动，`director.write` 继续 `exposure: "internal_only"`。
- 老用户兼容：画布上已存的 `directorPlan` / `directorProject` / `directorPreview` meta 形状完全不变，既有手建/旧版 3D-BOX 节点照常可读并受守卫保护。

## 1. 六家参考实现逐字段对照表（R5 / P5 ★0 / R5.5）

对照来源（证据口径同 `director-3d-tool-research.md` §1 & `tool-research.md` §2–§4）：
- **Blender MCP** (`ahujasid/mcp-for-blender@ed60f22a`)
- **Unity MCP** (`CoplayDev/unity-mcp@a2918e72`)
- **Unreal MCP** (`chongdashu/unreal-mcp@4e5f00da`)
- **AI2 Holodeck** (`allenai/Holodeck@362b8ed9`)
- **Intangible MCP** (`intangible-inc/intangible-mcp@d6578497`)
- **Reelpen MCP** (`viscountsparrow-cloud/reelpen-mcp@0f8ee0d6`)

| 维度 / 字段 | 六家参考实现做法 | Nomi 新设计（`stage_scene` / `stage_cast` / `stage_camera`） | 判定 | 理由 / 修正 |
|---|---|---|---|---|
| 工具切分粒度（建场 vs 改场） | Unity `manage_scene` / `manage_gameobject` / `manage_camera`；Unreal `spawn_actor` / `set_actor_transform` / `delete_actor`；Intangible `create_scene` 与改场/删实体分离 | 拆为 `stage_scene`（只建）、`stage_cast`（人/物/走位/布景）、`stage_camera`（镜头/机位/运镜） | **一致** | 新建与修改物理分工具，`stage_scene` 缺 `directorNodeId` 从类型层消灭新建误覆盖已有舞台 |
| 实体定位与修改操作（upsert vs RFC-6902） | Unreal/Unity/Reelpen 按实体名 + 要改的属性局部更新，不要求区分 `add`/`replace` 与手写 JSON Pointer | `stage_cast` / `stage_camera` 统一按 `id`（或 `actor`）扁平 upsert + `remove: true`，删掉 `op: add\|replace\|remove` 与 `/shots/<id>/...` 路径字符串 | **一致** | 直接根治 `#486` 加路人 6/6 全错（路径拼错、`subjects` 撞 `replace` vs `add`、11 路 `anyOf`） |
| 相机运镜局部更新 | Unity `manage_camera` / Reelpen 只传要改的运镜属性 | `stage_camera` 的 `shots[].move` 支持局部合并（例如 `{ id: "close", move: { speed: "slow" } }` 保留原 `kind` / `direction`） | **一致** | 消灭整块重写 `move` 时丢字段或误改原运镜种类 |
| 空间坐标表达（`placement` / `relation` vs `[x,y,z]`） | Blender/Unreal 暴露世界坐标 `[x,y,z]` 与欧拉角；AI2 Holodeck 采用关系约束（`in front of`/`left of`/`near`）+ 求解器；Unity 混合坐标与相对关系 | 坚持 AI2 Holodeck 路线：模型只写关系意图（`relation` + `ref` + 模板锚点），由 `compileDirectorPlan` 求解坐标，不暴露 `scene.dressing` 灰模坐标 | **有意不同及理由** | 领域约束：LLM 手写三维坐标精度远逊确定性求解器，Nomi 的关系编译器 + 手改覆盖层是核心护城河 |
| 宽参数逃生口（`properties: dict \| str` / 任意脚本） | Unity 单工具 19–27 参 + 字符串 JSON 反序列化；Blender/Intangible 提供任意脚本执行 | 每工具 3–6 个顶层强类型参数，嵌套深度 `stage_scene` ≤ 4、`stage_cast` / `stage_camera` ≤ 3，最大 `anyOf` ≤ 3（仅 `angle`），零任意脚本/字符串逃生口 | **有意不同及理由** | 守 `model-facing-tool-checklist.md`（JSON Schema 2020-12 + OpenAI function calling 子集）与 `tool-research.md` §3「结构防呆」 |
| 并发修订锁（`baseRevision`）与手改保护 | Blender/Unity/Unreal 无修订锁；Intangible 显式 `get_or_set_studio_target` + 细调靠人手调；Reelpen 浏览器显式授权 | `stage_cast` / `stage_camera` 必填 `baseRevision`；叠加 `overlayDirectorProject` 手改覆盖层 + `Nomi#2563` 未选中未打开手调舞台守卫 | **有意不同及理由** | Nomi 允许创作者在 3D-BOX 精修手调，修订锁与手改覆盖层是保护创作者手调的底线（同 `tool-research.md` §1 保留 `baseRevision` 的理由） |
| 读面选区与手调可见性 | Blender `get_scene_info` 首行直报 `selected`/`active`/`mode`；Intangible `get_scene_entities` 报全部实体与相机状态 | `look_at_canvas` 既有选区外，补齐 `handAdjusted`（`deriveDirectorOverrides.length > 0`）与 `manual-stage (create new with stage_scene)` 标记 | **没想到 → 本次补齐** | 旧版 `canvasRead.ts` 对手建节点静默省略 `director`、对 AI 节点不报 `handAdjusted`，模型无法提前分辨哪些舞台不能改 |
| 写入首行回执区分新建/修改与挂载目标 | `tool-research.md` §2/§4 强调高信号回执（写清实际落点与改了谁）；旧 `laneCanvasTools.ts` 新建和修改回执首句完全相同且无视频镜头标题 | 明确区分 `Created NEW 3D-BOX node <id> (attached to video shot "<title>" <shotId> \| standalone)` vs `Updated EXISTING 3D-BOX node <id> (<touched>; ...)` | **没想到 → 本次补齐** | 根治 `#486`「搭完说不清搭在哪、是不是新建的」的报错分布 |
| 多视角视觉抓图回读（`look` / `capture()`） | Blender `look(angles)`、Unity `screenshot_multiview`、Intangible `capture()` 返回视觉接触表 | 本轮维持文本实测 `cuts` + `issues`（真实几何测量，非盲报计划值），视觉抓图不纳入本轮 | **有意不同及理由** | 本轮范围聚焦工具面扁平化与 `#486` 三类失败，避免跨切片扩张到渲染端离屏截图管线 |

## 2. `#486` 三类失败的源头消灭映射

| `#486` 失败类 | 旧 `stage_shot` 根因 | 新三件的源头无错（Impossible by Construction）+ 读/写闭环 |
|---|---|---|
| ① 未选导演台时盖掉手搭/手调舞台（6/6 全错） | 建/改合在同一工具；`look_at_canvas` 不标 `handAdjusted` / `manual-stage`；旧 `SKILL.md` 引导直接抄 revision 去改 | 1. **类型层消灭**：`stage_scene` 无 `directorNodeId` / `baseRevision` / `edits`，新建在物理上不可能改写已有节点；<br>2. **读面可见**：`look_at_canvas` 标出 `handAdjusted` 与 `manual-stage (create new with stage_scene)`；<br>3. **共享写口守卫**：保留并扩充 `Nomi#2563`（`ef827aa1d7`）守卫，在 `applyDirectorWrite.ts` 对 `upsert_director_cast` / `upsert_director_camera` 同样拦截未选中且未打开手调舞台的 `scene` 替换或 `reorderedOverrides > 0` 写入。 |
| ② 在搭好的场里加走动路人并入镜（6/6 全错） | 73 字段 / 6 层嵌套 / 11 路 `anyOf` (`editValueModel`) + RFC-6902 路径 + `replace` vs `add` 陷阱（原无 `subjects` / `blocking` 用 `replace` 直接被拒） | `stage_cast` 接受扁平 `actors` / `setPieces` / `blocking` / `scene` upsert（新 id 插入、已有 id 局部合并、`remove: true` 删除）；`stage_camera` 接受扁平 `shots` upsert + `move` 局部合并 + `subjects` 无缝增改，0 路径字符串、0 `add`/`replace` 分叉。 |
| ③ 搭完没说清搭在哪、是不是新建的 | `create_director_plan` 与 `patch_director_plan` 回执首句同为 `Applied (...) 3D-BOX node <id>`，挂接目标沉在末尾且无镜头标题 | `previewSchema` 补 `targetShotTitle?`；回执首行强制输出 `Created NEW 3D-BOX node <id> (attached to video shot "<title>" <shotId> \| standalone), revision <rev> ...` 或 `Updated EXISTING 3D-BOX node <id> (<touched>; ...), revision <rev> ...`；`skills/director-3dbox/SKILL.md` 同步更新工具名与汇报规范。 |

## 3. 注册表、预算、分组与 KV-Cache 合同

1. **延迟组归属（`internalGroup: "director"`）**：
   - `LaneDomainToolGroup` 新增 `"director"`；`stage_scene`、`stage_cast`、`stage_camera` 全部声明 `internalGroup: "director"`。
   - 常驻 `LANE_MODEL_TOOL_CATALOG` 从 `10 → 9`（`always-on` 含 `nomi_request_tools` 与 `read` 从 `12 → 11 ≤ LANE_TOOL_BUDGET=12`）。
   - 单一路由：在 `laneCanvasTools.ts` 仅装配非延迟（`!spec.internalGroup`）的画布工具，将导演回执/拒绝格式化函数导出供 `laneExtendedTools.ts` / `laneExtendedDesktopPorts.ts` / `laneVerbTransport.ts` 复用；三件工具经 `lane: 'canvas'`（`toolName: DIRECTOR_WRITE_CAPABILITY.id`）走 `canvasWrite` 唯一审批与回执通道，杜绝 `tools` + `extended.tools` 重复注册。
2. **`profileReason: "headlessHost"`**：
   - `director.write` 契约已是 `exposure: "internal_only"` 且依赖实时 WebGL 3D-BOX 舞台，三件新工具声明 `profiles: ["internal"], profileReason: "headlessHost"`；
   - `scripts/tool-face-baseline.json` 删除 `"stage_shot"`，`profile-reason-transitional` 棘轮从 `12 → 11`。
3. **KV-Cache 尾部追加顺序（`model-facing-tool-checklist.md:20`）**：
   - 从 `writeVerbs.ts` 删除 `stage_shot`，导出 `directorVerbs()` 追加至 `VERB_DECLARATIONS` 末尾（`verbDeclarations.ts`），保持前面所有既有动词前缀顺序不变，并同步更新 `scripts/model-face-baseline/`（`_meta.json` + 3 个新快照，删 `stage_shot.json`）。
   - 同效果组 `effectGroups: ["canvas-node-creation"]`：`stage_scene` 与 `add_shots` / `add_anchors` / `arrange_canvas` / `make_artifact` 双向 `notWhen` 互指（`stage_cast` / `stage_camera` 只改已有节点，不进 `canvas-node-creation`）。
4. **Resident Schema Token 预算（`check:model-schema` 上限 `11,110`）**：
   - 基线（`origin/main@e4affff871` 实测）：`stage_shot` 占 **`2,055` tokens**（全部组常驻总计 **`10,948` tokens**；原始未去重 JSON Schema 为 `10,188` 字符 ≈ `2,547` tokens，按历史研究口径亦见 `1,975` tokens）。
   - 目标：删除 11 路 `editValueModel`、RFC-6902 路径说明与冗长 `DIRECTOR_PLAN_MODEL_GUIDELINES` 后，`stage_scene` + `stage_cast` + `stage_camera` 合计显著低于 `stage_shot` 单体，全部组常驻总 token 净减少 ≥ 200 tokens 且严格 `≤ 11,110`。

## 4. 3D-BOX 能力域穷尽映射（编译期断言）

在测试中以 `Record<DirectorCapabilityDomain, readonly DirectorToolName[]>` 钉死以下 5 个 3D-BOX 能力域与 3 个工具的穷尽映射：
- `scene_creation` → `['stage_scene']`
- `scene_setting` → `['stage_scene', 'stage_cast']`
- `actors_and_set_pieces` → `['stage_scene', 'stage_cast']`
- `actor_blocking` → `['stage_scene', 'stage_cast']`
- `shots_and_camera` → `['stage_scene', 'stage_camera']`

## 5. 验收清单

1. 门岗全绿：`check:tool-face`、`check:model-face-frozen`、`check-mcp-payload.ts`、`check:model-schema`（核实净降 token 且 `always-on = 11`）、`check:verb-host-conformance`、`check:walkthroughs`、`typecheck`、`lint:changed`；
2. 覆盖三类 `#486` 失败与每个新工具的单测 / 场景测试（含未选手调舞台保护、`look_at_canvas` `handAdjusted` / `manual-stage`、加路人 + `subjects` 无缝合并、`move` 局部合并、首行 `Created NEW` / `Updated EXISTING` 回执、无重复工具注册、能力域穷尽断言）；
3. 全仓 `git grep stage_shot` 清扫活跃引用（代码、技能、走查、展示名、测试）。
