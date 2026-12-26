# 方向检查：模型索引行格式与复制指令失配（`electron/agentLane/`）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

**这一处的全图在哪**：表外（关联概念登记 `docs/engineering/concept-owners/agent.written-model-name.json`）。

## 先查别人

- **依赖里已有？**：`node_modules/@earendil-works/pi-coding-agent`（1.10.0）不感知 Nomi 的双供应商模型句柄 `(vendor, modelId)`，仅透传宿主渲染的系统文本。
- **仓库里已有？**：`electron/shared/agentCapabilities/modelHandle.ts:126` 已有唯一句柄生成器 `modelHandleOf` 与解析器 `resolveModelHandle`；问题仅在 `electron/agentLane/laneModelContext.ts:233,238` 把人类显示名插在分隔符 `: ` 之前。
- **生态里已有？**：Dify Plugin SDK 将模型机器身份、provider schema 与展示标签分层，见 https://github.com/langgenius/dify-plugin-sdks/blob/3345471536c6a438884ac4942a2425b6627567f9/src/dify_plugin/entities/model/provider.py#L17-L24 ；工程原则见 https://www.anthropic.com/engineering/writing-tools-for-agents 。
- **TikHub 自媒体里怎么说？**：无涉（内部模型索引行格式 bug，按源码与离线回环实证直接定位）。
- **结论**：复用仓内唯一 `modelHandleOf` / `resolveModelHandle`，不自写新解析器，仅把 `（显示名：…）` 移至 `: ${modes}` 之后并补齐回环单测。

### 0. 一句话根因

`formatLaneModelIndex` 同时生产「供人类阅读的显示名」与「供模型原样抄回的参数句柄」，却把显示名插在冒号分隔符之前，导致「抄冒号前完整名字」的指令必然把显示名一并抄入 `model` 参数。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `electron/agentLane/laneModelContext.ts:233,238`（2026-12-23 `agent-audit-master-xhigh.md` §3.2 / §6.1 ①） | 行尾写成 `${handle}（显示名：${name}）: ${modes}`，指令仍说「原样抄冒号前的完整名字」 | 展示装饰污染机器可抄字段 |
| 历史 2026-11-15 模型身份混配（13/24 拒收） | 索引与参数句柄未做到单一可原样回读表示 | 表示与消费者契约失配 |

### 2. 为什么这一类会一直出现

模型索引既服务「对用户只说显示名」，又服务「工具调用传完整句柄 `modelId@vendor`」。当同一段拼装文本把展示注记插在机器字段与分隔符之间，且现有 `modelHandle.structure.test.ts` 只检查字符串拼装来源而不验证消费者（按提示切分后回环 `resolveModelHandle`），格式与指令的漂移无法被门岗拦截。

#### 三条体验铁律

- **⑪ 能选到**：模型索引与 `resolveModelHandle` 必须由同一表示双向闭环；本 PR 钉死「`: ` 前字段原样回环 `resolveModelHandle` 100% `via === 'handle'`」。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 只要显示名里带中英文冒号、括号、斜杠或换行，模型按「抄冒号前」指令都会生成非法句柄 | `electron/agentLane/laneModelContext.test.ts` 新增回环用例在旧代码上必红 |
| 新增任何字段说明或标注若再次插在 `handle` 与 `: ` 之间，问题会静默复发 | 同上回环用例持续守护 |

### 4. 靶子独立性检查

- 回环测试直接调用生产解析器 `resolveModelHandle` 与生产生成器 `formatLaneModelIndex`，不手抄期望输出。
- 不存在「修对掉分」先例；旧测试 `laneModelContext.test.ts:40` 原本错误地锁死了 `image-1@fixture（显示名：…）` 的位置。

### 5. 这一整块归谁（P0）

这一整块：模型句柄在提示词索引层的展示与原样回读契约
归谁：我们唯一的主人：`electron/shared/agentCapabilities/modelHandle.ts:126`（`modelHandleOf` / `resolveModelHandle`）
我们哪里绕开了它：`electron/agentLane/laneModelContext.ts:233,238` 在 `modelHandleOf(entry)` 与分隔符 `: ` 之间插入了 `（显示名：${entry.displayName}）`，同时提示模型原样抄冒号前文本。

**成熟实现对照**：
- OpenAI Codex CLI（https://github.com/openai/codex ）与 Anthropic *Writing effective tools for agents*（https://www.anthropic.com/engineering/writing-tools-for-agents ）：均要求返回/索引中的稳定机器 ID 与人类可读标签分离，模型只需原样回传无装饰 ID。
- 本仓暂无可直接接入的外部库替代 Nomi 独有的 `(vendor, modelId)` 双供应商句柄契约；后续将在 P1 进一步收敛为独立结构化条目。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在提示词里补一句「抄的时候去掉括号里的显示名」 | 零代码结构变化 | **会**，继续依赖模型做字符串解析 | 高（中英文括号/冒号易错） | 否 |
| 换一种做法 | 把 `（显示名：…）` 移到 `: ${modes}` 之后并单行化，提示词精确写「`: ` 前」，并加 production-to-production 回环测试 | 改 2 个文件 + 1 个复盘 | 显著降低；仅当有人重新在 `: ` 前插字符会被回环测试直接拦下 | 低 | **是** |
| 删掉 | 删掉索引里的显示名标注 | 违反「对用户提到模型只说显示名」约束，Agent 回话可能念内部 ID | 不会，但破坏体验 | 中 | 否 |

### 7. 用户要权衡的核心

在不牺牲「回复只说显示名」体验的前提下，用 2 行改动让模型索引的机器字段与人类标签物理分离，彻底消灭照抄冒号前文本引发的模型查找失败。

## 特征测试清单（动结构前先锁住）

- `electron/agentLane/laneModelContext.test.ts`（已更新旧位置断言并新增含 `：`、`:`、`()`、`/`、`\n` 及双供应商同名 ID 的 `resolveModelHandle` 精确回环断言）
- `electron/agentLane/agentSameKernelPokaYoke.test.ts`（16/16 已通过）
