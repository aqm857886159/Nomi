# 方向检查：Agent 写之前不核对「模型上次看到的那份」

> 基线：`origin/main` `6cfcd6f7e`（2026-12-23）；复现脚本：私有仓 `coord-handoff/reports/R-agent-context-life-scripts/handedit.ts`；调研报告：`coord-handoff/reports/R-agent-context-life.md` §2。独立只读复盘，未碰生产代码。

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 未登记此交接处；与 `agent-writes-params` 无关，本文只管「写前核对创作者动过没有」，不管参数从哪来、谁说了算）。

### 0. 一句话根因

仓库把「写前并发核对」拆成了按能力各自补丁的 4 套局部写法，且没有任何**共用强制入口**把「模型上次看过/写过的内容」传给写操作；分镜草稿干脆漏过，画布文本写只取证在审批前那一刻，于是创作者手改被静默覆盖。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 分镜草稿 `draft_shots` 盖掉手改、回 `saved`（`handedit.ts` 实测） | `patchAgentStoryboardDesign`（`src/workbench/creation/storyboard/agentStoryboardDesign.ts:123-176`）绕过 `PreconditionSet` 与 `verifiedCapabilityInvocation`，`generationDocumentPlan.ts:319-333` 不带基线，渲染层直接 `setStoryboardPlan` | 缺写前基线（草稿零检查） |
| 画布 `write_node_text` 盖掉手改、只看过前 60 字却能整段替换 | `laneDesktopTools.ts:206-210` → `canvasWriteTransportAdapters.ts:138-149` 在**写的那一刻**调 `port.capture`；`canvasWriteTarget.ts:318-325` 只防审批期间变；未选中节点被 `canvasReadCompact.ts:128,138,174,186` 截到 60 字，而 `writeVerbs.ts:360-377` 默认 `replace` | 取证时机错位 + 截断视图误授整段写权 |
| 文稿 `write_script` 只防本轮、跨轮不防 | `src/workbench/ai/v4/useAgentPanelV4Actions.ts:276-278` 每轮重新采集 `documentState.revision/contentHash` 传给 `documentWriteTransportAdapters.ts:73-79` | 基线绑定回合而非「模型看过」 |
| 3D-BOX `stage_shot` 与时间轴各自要求模型填 `baseRevision` | `applyDirectorWrite.ts:225-227` 返回 `stale_revision`；`timelineCapabilityTarget.ts:244-246,283-285` 返回 `capability_target_stale` | 各自发明接口、靠模型手传版本 |

### 2. 为什么这一类会一直出现（含任务书三问）

**① 为什么一处一个样？**
四个写面在不同时间各自补了防并发：时间轴靠内核 `expectedRevision`（`timelineCapabilityTarget.ts:283`），3D-BOX 靠节点 meta 修订号（`applyDirectorWrite.ts:225`），文稿借用了回合发送时抓取的 `preconditions.document`（`useAgentPanelV4Actions.ts:276`），画布把 `canvasWriteEvidence.ts:227` 的 `contentHash`/`bodyHash` 塞进了 `prepare→execute` 审批窗口（`canvasWriteTarget.ts:318`），而 `storyboard.patch-design` 直接走 `capabilityApplyHandler.ts:338` 的裸 RPC，连 `verifiedCapabilityInvocation` 都没接。`PreconditionSet`（`electron/shared/capabilityTargeting.ts:25-34`）只统一了类型名，没统一「基线由谁记、何时抓、按什么粒度比」。

**② 能不能收成一份、每个写入口都非过不可（少接一个就编译不过）？**
**能**，但单元必须是**宿主维护的「已见基线」记录 + 带类型的写准入判官**，而不是让每个工具参数多加一格 `baseRevision`：① 宿主按对象记下本会话最近一次读/写回执（字段级哈希或节点正文哈希，同轮连写用写后结果续上，外部客户端无记录时不收紧、只如实说明盖掉了什么）；② 渲染/写边界只留一个带必填 `seen` 参数（或判别联合 `seen | { kind: 'external-unseen' }`）的提交口；③ 谁新增或修改写入口漏传该字段，TypeScript 直接编译不过。这次不许给草稿再造第五种写法：草稿和画布文字共用这一份「按已见基线核对要改的那几格」判官，同时删掉画布「只防审批期间变」那半截重复取证逻辑。

**③ 时间轴那份已经好用，这次为什么不并进来？**
三个实际约束：① `timelineCapabilityTarget.ts:244` 的契约是**模型显式传 `baseRevision`、整轴内容哈希强拒**，而创作者改了镜 A 时长时，草稿/画布希望**按格放行**镜 B 提示词并提示「时长你刚改过」，粒度与失败策略不同（直接套整轴强拒会把不冲突的连写和跨格修改全挡死）；② 当前时间轴（`src/workbench/timeline/**`、`edit_timeline`）与文稿写入正由别的线并行修改，同批并入必撞车且混大 diff；③ 先在草稿 + 画布文字把「宿主自动算已见基线 + 按格核对」跑通真窗口闭环，再按同一契约决定时间轴/文稿是否迁入，风险最小。

#### 三条体验铁律

| 铁律 | 适用性 |
|---|---|
| ⑩ 说的=摆的 | 不适用（本文不涉及意图参数抽取与草稿参数一致性；关注写前手改保护） |
| ⑪ 能选到 | 不适用（不涉及模型档案能力清单） |
| ⑫ 点了=以为的 | 不适用（无新 UI 控件）；同类保护落在「写前已见基线」目标合同 |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 下一个新增的 Agent 写动词仍会忘记接基线，重演静默覆盖 | `git grep -n "storyboard.patch-design\|capabilityApplyHandler" origin/main -- src electron` 对比是否走 `PreconditionSet` 必传边界 |
| 模型只看到 60 字截断却整段 `replace`，大画布 800 字节点继续被截断丢失 | 在 84 节点画布对未选中 800 字节点发 `write_node_text`（replace），检查正文尾部是否丢失 |
| 若只把 `canvasWriteEvidence` 哈希换到写前抓、却不回填写后新基线，同一轮连改 3 次会被自己拦死 | 单轮连续三次改同一镜/同一节点，第 2、3 次是否误报 `capability_target_stale` |

### 4. 靶子独立性检查

- 现成 `handedit.ts` 复现直接调用真实 `patchAgentStoryboardDesign` 与 `useWorkbenchStore`，独立于本实现线；**目标合同**双红约束防作弊：「什么都不做」时手改内容丢失必须红，「全部拦下」时未手改也被挡必须红。
- 已知缺口：目前只跑了函数级复现，尚未跑完「对话 → 手改 → 再对话」真窗口三句闭环（实现线第一步必先真窗口复现）。

### 5. 这一整块归谁（P0）

这一整块：Agent 写操作前的并发基线核对（确保创作者手改不被模型按旧印象覆盖，且未读全的文本不被整段替换）。
归谁：我们唯一主人 `src/workbench/timeline/agent/timelineCapabilityTarget.ts:244`（写前核对修订号模式）与 `electron/shared/agentCapabilities/canvasWriteEvidence.ts:227`（已有节点 `contentHash`/`bodyHash`）；外部成熟做法见 Claude Code `Edit` 工具 `https://code.claude.com/docs/en/tools-reference`。
我们哪里绕开了它：分镜草稿 `src/workbench/creation/storyboard/agentStoryboardDesign.ts:123` 与 `src/workbench/capability/capabilityApplyHandler.ts:338` 完全没接 `PreconditionSet`；画布写入 `electron/agentLane/laneDesktopTools.ts:208`（→ `electron/capabilityCore/canvasWriteTransportAdapters.ts:138`）把 `canvasWriteEvidence.ts:227` 的取证推迟到**写那一刻**而非「模型上次读/写时」，只防了审批窗口；对比 `timelineCapabilityTarget.ts:244`（读时带出版本、写时必核）和 Claude Code `Edit`（读过之后若变了，目标段仍对得上就改并告知有变化，对不上才拒并给新内容），我们既没记住「模型上次看到的那份」，又在 `canvasReadCompact.ts:128,138` 只给 60 字时允许整段 `replace`。

**成熟实现对照**：
- **Claude Code `Edit`**（[tools-reference](https://code.claude.com/docs/en/tools-reference)）：读过之后文件变了，要改的那段仍对得上就应用并注明「另有变化」，对不上则拒并要求重读；不靠整文件粗暴锁死。
- **Codex**（`openai/codex@254fb6369c` `codex-rs/core/src/context/world_state/mod.rs`，引自 `R-agent-context-life.md` §2）：宿主保存模型上次看到的状态，有变化才追加差异，不靠模型记版本号。
- **opencode**（`sst/opencode@e6f714d2cc` `packages/core/src/session/instruction-state.ts`，引自 `R-agent-context-life.md` §2）：观察—比差异—有差异才补一条。
- 领域约束：通用并发锁/乐观锁库无法替我们判定「分镜哪几格被手改」「800 字未选中文本只看了 60 字」以及「同轮连写续新基线、外部客户端无历史不收紧」，故宿主已见基线 + 按格判官属领域层最小自写，不另接重库。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只给 `patchAgentStoryboardDesign` 加第五种检查，画布不动 | 小 | 会：画布 `write_node_text` 仍盖手改且 60 字整段替换；两套规则分叉，新入口继续漏 | 高（治标） | 不推荐 |
| 换一种做法 | 宿主自动维护「模型上次看到/写过」的字段/正文基线（不加模型参数、不锁创作者），草稿与画布文字共用同一个必填准入判官；**删掉**画布「只防审批期间变」那半截重复取证；未读全文先回全文禁 `replace` | 中（改 5 处生产文件 + 补 3 个测试的基线参数；不碰时间轴与文稿） | 本次覆盖的草稿+画布文字不会再现；后续需在时间轴/文稿线收尾后决定是否迁入同一强制接口（编译报错兜底） | 中 | **推荐** |
| 删掉 | 最小单位：删掉画布写入中「`prepare` 写时抓快照只防审批窗口」这一半截检查（并入宿主已见基线核对），保留用户结果「手改不丢、无弹窗不锁人」；老数据无需迁移（会话内旧记录无基线视为外部/首次读） | 需同批接上新判官 | 单独删会裸奔；必须与「换一种做法」同 commit 完成 | 低 | 并入推荐项 |

### 7. 用户要权衡的核心

要不要多花这一次中型重构的成本，把「模型上次看到的」收成草稿和画布文字共用的宿主自动基线（以后不靠模型传版本号、不弹窗、不打断连写），而不是再给草稿贴第五张临时补丁。

## 特征测试清单（动结构前先锁住）

- `src/workbench/creation/storyboard/agentStoryboardDesign.test.ts`（现有草稿写入测试；未锁「手改被盖」，需补先红后绿）
- `src/workbench/creation/storyboard/storyboardPlanSingleOwner.loopback.test.ts`、`src/workbench/creation/storyboard/unknownParameterKeys.docPlan.test.ts`（现有单主人与参数校验测试）
- `src/workbench/generationCanvas/agent/textNodeWrite.integration.test.ts`（现有 `set_node_text` 集成测试；需补「读→手改→写」与「60 字未读全拒 replace」）
- `electron/shared/agentCapabilities/canvasWriteEvidence.test.ts`（现有 `bodyHash` / `nodeContentHash` 证据测试）
- 真窗口三句对话走查（本机替身模型）：尚未跑，按任务书要求为动码前第一步复现项。
