# 方向检查：单成员展开编组连线端口归属收敛（RW）

**这一处的全图在哪**：表外（`src/workbench/generationCanvas/model/selectedGroup.ts`、`src/workbench/generationCanvas/reactFlow/groupConnectionPorts.ts` 与 `src/workbench/generationCanvas/reactFlow/generationCanvasReactFlowVisualContract.ts`，概念登记见 `docs/engineering/concept-owners/canvas.grouping-interaction.json`）。

### 0. 一句话根因

把「编组是否被选中（驱动组框高亮、工具条与解组）」和「是否需要为展开编组投影合成连线端口节点」耦成同一个条件，导致仅含 1 个现存成员的展开编组在选中时同时触发节点自身主选把手与编组端口把手。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `d636c8ac6`（单成员展开框选中出现 4 个 `+` 环） | `resolveSelectedGroupId` 匹配全部现存成员后，`projectGroupConnectionPorts` 对任意 `memberCount > 0` 的展开框追加合成 `groupPort` 节点，与单成员节点的 `primarySelection = true` 并存 | 组选择态与端口投影所有权未按基数解耦 |
| 单向连接节点（`asset` / `clip`）在单成员展开框内露出多余对侧 `+` 环 | 合成 `groupPort` 节点固定按 `kind: 'image'` 投影左右双环，覆盖单成员自身 `connects` 约束 | 合成代理覆盖真实单节点种类契约 |

### 2. 为什么这一类会一直出现

分组交互在画布里同时横跨选区、框体、工具条、折叠代理与 React Flow 连线句柄。早期测试分别验证「选中 2 成员组时出编组环」和「单卡按 `connects` 出环」，但缺少「单成员展开框全投影下只能有一位磁吸端口主人」的跨层不变式校验，导致 `memberCount === 1` 边界从裂缝漏出。

#### 三条体验铁律

| 铁律 | 判定 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用（非意图抽取与草稿参数同步） | — |
| ⑪ 能选到 | 适用：选中单成员展开框或其唯一成员时，仍保留组工具条与解组能力，同时连线入口按该节点自身可用侧呈现 | `src/workbench/generationCanvas/model/selectedGroup.test.ts`、`src/workbench/generationCanvas/reactFlow/groupConnectionPorts.test.tsx` |
| ⑫ 点了=以为的 | 适用：选中单成员展开框内的图片节点只呈现左/右各 1 个 `+` 环（共 2 个），不再出现两组重叠圆环 | `src/workbench/generationCanvas/reactFlow/groupConnectionPorts.test.tsx` |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 用户按 `F` 框住 1 张图片或从 2 成员组删剩 1 张图片后，选中该卡持续出现 4 个重叠 `+` 环 | `pnpm vitest run src/workbench/generationCanvas/reactFlow/groupConnectionPorts.test.tsx` |
| 单侧连接节点（上传素材 / 剪辑卡）被放入单成员框后误露出不可连接的对侧 `+` 环 | `pnpm vitest run src/workbench/generationCanvas/reactFlow/groupConnectionPorts.test.tsx` |

### 4. 靶子独立性检查

- 复现靶子来自真机桌面窗只读走查（Round 18 §2 C1），非本实现线自造。
- 已保留现有 2 成员以上展开框与折叠编组卡全部既有断言，不存在修对反而掉分的先例。

### 5. 这一整块归谁（P0）

这一整块：画布编组在 React Flow 中的连接端口投影与连线把手唯一主人判定。
归谁：`src/workbench/generationCanvas/reactFlow/groupConnectionPorts.ts:15`（`projectGroupConnectionPorts`）负责投影编组端口节点，`src/workbench/generationCanvas/reactFlow/generationCanvasReactFlowVisualContract.ts:84`（`resolveGenerationFlowConnectionAffordance`）负责把手形态，`src/workbench/generationCanvas/model/selectedGroup.ts:14`（`resolveSelectedGroupId`）负责编组选区判定，底层连线手势复用 `@xyflow/react` `Handle`（`src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowNodes.tsx:167`）。
我们哪里绕开了它：`src/workbench/generationCanvas/reactFlow/groupConnectionPorts.ts:27` 此前仅检查 `box.memberCount > 0`，在展开框仅有 1 个现存成员时仍构造 `withGroupPort` 合成节点，与节点自身主选句柄同时命中 `resolveGenerationFlowConnectionAffordance`。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `GenerationCanvasReactFlowNodes.tsx` 或 CSS 里隐藏叠加的 `+` 环 | 保留多余节点与测量开销，且未删去错误的合成源节点 | 会：其他读取 `flowNodes` 或 `readGroupPort` 的逻辑仍看到双端口 | 中 | 否 |
| 换一种做法 | 在 `projectGroupConnectionPorts` 源头限定展开框端口仅在 `memberCount >= 2` 时投影，单成员展开框零合成端口（`route-deletion`），同时保留 `resolveSelectedGroupId` 驱动组工具条/解组与折叠编组代理 | 需补充全投影组件回归测试钉住唯一端口主人 | 不会：单成员展开框在投影阶段无法产生 `groupPort` 节点 | 极低 | **推荐** |
| 删掉 | 直接取消 `resolveSelectedGroupId` 对单成员编组的匹配或删掉展开编组端口 | 单成员框无法打开组工具条或 `Cmd+Shift+G` 解组，或破坏多成员组连线 | 会造成编组功能倒退 | 高 | 否 |

### 7. 用户要权衡的核心

在不影响单成员框工具条/解组和折叠卡/多成员组连线的前提下，于投影源头直接去掉单成员展开框的冗余端口节点，确保画布每一处选区始终只有唯一连线端口主人。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/model/selectedGroup.test.ts`（`resolveSelectedGroupId` 对单成员/多成员/空框/折叠卡与 `projectGroupConnectionPorts` 边界）
- `src/workbench/generationCanvas/reactFlow/generationCanvasReactFlowVisualContract.test.ts`（单主选节点可用侧与编组端口把手样式）
- `src/workbench/generationCanvas/reactFlow/groupConnectionPorts.test.tsx`（全投影渲染组件测试：单成员图片/素材/剪辑/残缺 ID 仅 1 个磁吸主人且 0 编组端口节点、2 成员展开框保留编组端口、1 成员折叠卡保留代理端口）
