# 方向检查：外部助手建卡时说好的档位、清晰度、时长，必须真落在那张卡上

**这一处的全图在哪**：`docs/plan/2026-11-16-agent-writes-params-seam.md`（交接处 `agent-writes-params`，7c 一节就是这一步）；两个主人登记在 `docs/engineering/concept-owners/canvas.planned-model-identity.json`、`production.landed-candidate-projection.json`。

### 0. 一句话根因

同一张卡有两套造法：Nomi 自己的助手走「准入 → 落地投影」，外部助手（Codex、Claude Code）走另一条只写模型名的小路。小路收下了 `variantId` / `modeId` / `params`，没有任何一处把它们写进卡里，回执也不说。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 说了「Mini、480p、4 秒」，卡上只有模型名，点生成按标准档、默认清晰度和时长收钱 | `dispatcherCanvas.ts` 建节点只拆了 `node.model`，其余键没人读 | 收下不落、也不说 |
| `d2116572a9`：外部助手写错模型名照存 | 同一条小路当时没有任何校验 | 同一张卡两套造法 |
| 清晰度写了这个模型没有的一档 | 小路没有准入，也就没有「落最近合法值」 | 同一张卡两套造法 |
| `categoryId`、`metadata`、`anchorCount`、`groupCategoryId` 收下后没有读者 | 对外格式比执行侧宽 | 收下不落、也不说 |

### 2. 为什么这一类会一直出现

- 卡的内容由谁写，看的是「谁来建」，不是「建的是什么」。Nomi 自己那条路每补一样（比例、时长、变体），外部那条都不会跟着有。
- 对外格式和执行侧之间没有任何一道核「写下的 = 落下的」，漏一个键不会红。

### 3. 什么会证明这次判断错了

| 出现什么就算判断错了（含不改结构会冒出的下一个） | 谁来发现：哪条回归用例或日巡条件 |
|---|---|
| 新接一个模型或多一档，外部建的卡和 Nomi 自己起草落下来的卡不一样 | `electron/parity/landingProjectionParity.test.ts`「外部助手建的卡 === Nomi 自己起草落下来的卡」按目录现取每个视频模型 × 每一档，逐字段对拍 |
| 写下的和卡上的对不上，回执没提 | 同一组：每格都故意写一个谁都没有的时长，回执里说的必须等于卡上的 |
| 写错的模型名又能落下去 | `electron/capabilityCore/nodeModelIdentity.class.test.ts` |

### 4. 靶子独立性检查

- 对拍的另一头不是这次写的函数，是 Nomi 自己起草一镜的真准入加真落地投影；期望值不手写。
- 盲区：图片模型只核了「写错名字会退回」和读回，没有逐个对拍；两边走的是同一个函数。

### 5. 这一整块归谁（P0）

这一整块：一张还没生成的卡上，模型、档位、方式、参数从「说出来」到「写进卡里」。
归谁：准入归 `electron/capabilityCore/generationDraftAdmission.ts` 的 `admitSingleCandidate`，写成卡归 `electron/shared/canvas/plannedNodeMeta.ts` 的 `plannedNodeMetaOf`。都是已有的主人。
我们哪里绕开了它：`dispatcherCanvas.ts` 加 `canvasNodeFactory.ts` 的 `bindModelIdentity`。这次删掉，换成 `electron/capabilityCore/canvasNodeAdmission.ts`：只把两个主人接起来，再核一遍写下的和落下的。

**成熟实现对照（必填）**

| 层 | 谁 | 怎么避免 | 我们用上的 |
|---|---|---|---|
| L1 标准 | Kubernetes API 约定（`https://kubernetes.io/docs/reference/using-api/api-concepts/#setting-the-field-validation-level`） | 不认识的字段分三档处理：默默丢（`Ignore`）、照办但在回执里逐个警告（`Warn`，默认）、当场退回并点名（`Strict`）；`kubectl` 默认用最后一档 | 没有读者的键从对外格式删掉，写了当场退回；认识、但这个模型给不了的值照办成最近的一档，逐个写进回执 |
| L2 开源客户端 | Terraform 插件框架（`https://developer.hashicorp.com/terraform/plugin/framework/resources/plan-modification`） | 规定落下的每个值必须和计划里写的一致（all attribute state values must match their associated planned values），不一致框架就报错，不许供应商自己悄悄改 | 回执核的是最后那份 `meta`，不是中间某一步的说法 |

`electron/capabilityCore/canvas*` 已在自写登记里，这次没有新增条目。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在小路上逐个补 `variantId`、`modeId`、`params` 的写法 | 改动小 | 会：Nomi 自己那条路下次再补一样，这边又没有 | 两边的「最近合法值」算法会分家 | 否 |
| 换一种做法 | 删掉小路，外部建卡过同一扇准入、同一个落地投影 | 中等；写入口多一项宿主装配 | 不会：没有第二处能写出卡的内容 | 没开着 Nomi 时不能给卡设模型，明说「请开着 Nomi 再试」 | **推荐** |
| 删掉 | 对外不再收档位和参数 | 外部助手只能建空卡 | 不会，但创作者说的话等于没说 | 他得自己一张张点 | 否 |

### 7. 用户要权衡的核心

没有要他权衡的：说了什么就落什么；没有的那一档落最近的一档，回执里说清「要的是什么、落的是什么」。时长写得离谱（超过上限两倍）时整份退回，和 Nomi 自己的助手一样，不替他猜。

## 特征测试清单（动结构前先锁住）

- `electron/parity/landingProjectionParity.test.ts`
- `electron/capabilityCore/nodeModelIdentity.class.test.ts`、`electron/capabilityCore/canvasNodeFactory.test.ts`、`electron/capabilityCore/canvasGraph.test.ts`
- `src/workbench/capability/externalCanvasWriteKeepsLanded.test.ts`
