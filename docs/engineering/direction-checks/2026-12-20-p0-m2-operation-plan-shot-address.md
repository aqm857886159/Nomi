# P0-M2 多镜草稿的编辑目标

**全图**　[Agent 写参数](../../plan/2026-11-16-agent-writes-params-seam.md) 的制作操作段经过 MCP 工具目录 → `executeCanvasPlanPatchBatch` → `operations.patch` → `applyGenerationCandidatePatch` → 镜表 → 逐镜报价和封印。下文行号取自 `c409f7a02`。

### 0. 一句话根因

多镜草稿允许独立修改顶层预览，外部入口丢了镜号仍能回报成功，参与计价和封印的镜头却没有变。

### 1. 归类

| 现场 | 直接原因 | 类别 |
|---|---|---|
| `b3b6ffdbe` | 锚引用未连成画布边，视频用不到生成的锚 | 交接丢失引用身份 |
| `3942befe0` | 样片预览、确认和信封取价路径分叉 | 展示和执行各取一份事实 |
| `66c879bb9` | 外部单镜创建缺镜表，改稿需同步执行候选 | 顶层与逐镜表示分叉 |
| #7870740497 第 2 项 | 目录丢弃 shotId，多镜无地址仍改顶层 | 丢失目标后仍能写入 |

### 2. 为什么会复发

设计编辑契约时没有规定由存量镜表决定合法地址。单次编辑可以省略镜号，合并和存储都把缺省解释成顶层。真正编译和计价的 `mcpGenerationMultiShot.ts:482–496` 读取各镜候选。按铁律 ⑩，验收要把指定镜的意图与执行参数逐项比较。

### 3. 可验证的预测

| 若保留原结构 | 量具 |
|---|---|
| 点名第二镜也只改顶层 | 经过工具构参和 Run 写入，核对两镜的提示词、时长、版本和合同 |
| 切换勾选后再改稿可能吞掉下一次写入 | 改第一镜，只摆第二镜，再改第二镜，核对两镜及顶层 |
| 仅在存储拒绝缺号写会误拦旧参数清理 | 给第一镜加入过期键，改第二镜后预览，核对清理只递增第一镜一次 |

### 4. 判据独立性

独立线核过基线源码，实施线复现并写测试。漏号和错号均返回 preview，点名 close 后仍为 4 秒、第 1 版。将编辑全部拒绝，单镜和多镜成功用例都失败。旧测试用无号改顶层验证幂等，现保留切换勾选的过程，分别点名两镜，核对实际写入。未见评测掉分回滚证据。

### 5. 这一整块归谁

这一整块：制作操作草稿的镜头身份与候选写入。

归谁：electron/productionRun/productionGenerationOperationStore.ts:70 的 createProductionGenerationOperationStore 和 electron/productionRun/productionGenerationPlanEdits.ts:98 的 applyGenerationCandidatePatch，归属见 production.generation-draft-shots。

我们哪里绕开了它：electron/capabilityCore/mcpGenerationToolCatalog.ts:82 丢弃镜号，generationPlanPatch.ts:277 和 productionGenerationPlanEdits.ts:126 允许多镜改顶层。

### 6. 方案取舍

| 方案 | 代价与复发风险 | 判断 |
|---|---|---|
| 目录补传镜号 | 改动小，漏号和直写仍可能假成功 | 放弃 |
| 复用宿主编辑字段，合并与写入共用镜表寻址 | 同步调整读盘清理，保留旧平铺 Run。只有 Run 知道实际镜表，静态 schema 无法独自判断 | 采用 |
| 删除外部多镜编辑 | 老用户需重建草稿，其他入口仍可绕行 | 放弃 |

### 7. 用户取舍与复查

多镜编辑时 Agent 多传一个现有镜号，创作者能按改后的内容确认费用。单镜仍可省略镜号。2027-01-19 用 `electron/productionRun/productionGenerationOperationStore.test.ts` 复查上述矩阵，任何误写、漏写或报价与封印不一致都重开。
