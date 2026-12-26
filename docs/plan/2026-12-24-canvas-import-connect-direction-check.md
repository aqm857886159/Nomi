# 方向检查：画布拖入与重复连线

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

触发：`src/i18n/`、`src/workbench/assets/`、`generationCanvas/` 下的 adapters、components、nodes 近 14 天 fix 次数过线。

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 没有这两处）。拖入、粘贴、素材库、节点上传都经 `src/workbench/generationCanvas/adapters/assetImportAdapter.ts`；手动连线都经 `src/workbench/generationCanvas/nodes/completeNodeConnection.ts`。

### 0. 一句话根因

主人里写着「静默少做」的分支（超过 8 个就截掉、重复连接照样往下走），用户要靠下游的提示去猜发生了什么。目录级热点本身是文案和画布组件改动集中所致，不是同一个缺陷反复修。

### 1. 归类表

| bug | 直接原因 | 类 |
|---|---|---|
| 拖 45 个只进 8 个 | 导入主人里的固定上限 | 主人静默少做 |
| 同图连第二次多画线、说「已满」 | 连线主人没有「这次什么都没改变」这个结果 | 主人把无效动作当成有效动作 |

### 2. 为什么这一类会一直出现

结果里只有「成功」和「失败」，没有把「用户要的量没做全」「做了也没区别」当成结果。上限那一支靠另一个计数字段补一句提示；重复连接则落到参考槽的「已满」判断上。

三条体验铁律：⑩ 不适用（不经 Agent 意图）；⑪ 不适用（不改模型能力）；⑫ 适用：拖 45 个以为进 45 个、连第二次以为什么都不变，证据是 `completeNodeConnection.test.ts` 与真窗口复现。

### 3. 不改结构的话会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 素材库、节点上传入口同样只进 8 个 | 同一函数传 45 个文件（单测已钉） |
| 同地址的另一张卡再连，多一条不生效的线 | 同地址两张卡各连一次（单测已钉） |

### 4. 靶子独立性检查

本复盘由实现线撰写，写的人此前没有参与过这一处的任何修补。单测和真窗口复现由本实现线写；独立验收线另核。没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：画布上「一批素材进来」和「两张卡连起来」的结果语义
归谁：我们唯一的主人 src/workbench/generationCanvas/adapters/assetImportAdapter.ts:390 与 src/workbench/generationCanvas/nodes/completeNodeConnection.ts:36；并发用 p-limit 3.1.0（https://github.com/sindresorhus/p-limit），边去重语义对照 React Flow（https://github.com/xyflow/xyflow/blob/main/packages/system/src/utils/edges/general.ts）
我们哪里绕开了它：src/workbench/generationCanvas/model/graphOps.ts:56 的连线结果此前没有被连线主人用来判断「有没有变化」

**成熟实现对照**　L1：`p-limit` 限并发，直接用。L2：React Flow `addEdge` 对同源同目标同把手的边原样返回数组，不另加；我们沿用「连了没变化即重复」，再加一句提示。L3：提示沿用现有提示组件，不新增原语。自写部分只有领域判断（参考槽有没有多填一格、同一结果地址算同一张图）。

### 6. 三条路对比

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 上限调大；「已满」换措辞 | 小 | 会：超过新上限照样丢 | 低 | 否 |
| 换一种做法 | 删上限和计数字段，限并发；主人先判「有没有变化」 | 两处主人各改一段 | 「丢个数」这个状态没有了，写不出来 | 大批量占用磁盘，按整批累计准入 | 是 |
| 删掉 | 只删上限常量、不做限并发 | 最小 | 会：几百个文件同时读写 | 卡顿 | 否 |

### 7. 用户要权衡的核心

拖多少进多少，代价是大批量要多等几秒。

## 特征测试清单

`assetImportAdapter.test.ts`（拖多少进多少、一步撤销、切项目、磁盘累计）、`completeNodeConnection.test.ts`（首次连接、同边、同地址、第二个槽、真的满了）。
