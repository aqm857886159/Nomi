# 方向检查｜改图选「自动」时，谁决定画面比例

**这一处的全图在哪**　`docs/engineering/seams.json:5` 的 `archetype-panel-request`，见 `docs/plan/2026-11-15-archetype-single-entry.md`。触发点为同一画布发送入口近 14 天修复 13 次。以下复盘对应 `9ac2d704c5`，行号均指该版。

### 0. 一句话根因

画布把「随第一张输入图」交给供应商省略字段时的默认行为，发送前缺少把实际首图的宽高换成当前模型可用比例的步骤。

### 1. 归类表

| 复现 | 直接原因 | 类 |
|---|---|---|
| GPT Image 2 改 720×1280 竖图，选自动，收到 1024×1024 方图且两侧补画 | 实付请求只含 `image_urls/model/prompt/resolution`，`omitAuto` 省掉了 `size`，本次上游没有保留方向 | ⑩ 参数意图未兑现，⑫ 实际构图偏离点击预期 |

### 2. 为什么会反复出现

`catalogTaskActions.ts:294–310` 已经拿到生效模式、参数和有序参考图。第 336–352 行组装时仍只把比例当作选项值。旧注释把省略等同于跟随，快照也守住了省略，但两者都没验证输出方向。⑪ 的可选范围应继续取模型档案。[APIMart 接口](https://docs.apimart.ai/en/api-reference/images/gpt-image-2/generation) 用 `size` 指定比例，支持 `9:16`，另用 `resolution` 指定分辨率档。720∶1280 正好是 9∶16，不需要升档。单次复现只能证明省略不能保证跟随。

### 3. 可验证预测

| 预测 | 对照步骤 |
|---|---|
| 只取上传列表首图会跟错连线图 | 横竖两图分别连线和上传，交换顺序，对照最终 `image_urls[0]` 和 `size` |
| 固定写竖档或原始宽高会错过非标准比例 | 输入 1000×1500、1500×1000 和超宽图，核对当前分辨率下的合法最近档 |
| 把结果写回节点会冻结自动选择 | 换首图再改一次，方向应重算。手选比例不动，首图尺寸未知仍省略，不能偷用第二张 |

### 4. 靶子独立性检查

原始请求和返回尺寸来自实际使用，独立于开发代码。`electron/catalog/__snapshots__/apimartMediaRestWire.test.ts.snap:27` 只证明没有尺寸证据时的旧请求形状。已知尺寸另用人工约分的期望核对最终请求，同时比较张数、分辨率、计费项和请求次数。未发现修对后被评分回滚的证据。

### 5. 这一整块归谁（P0）

这一整块：最终参考图顺序、当前模式允许的画幅与供应商请求字段之间的映射。

归谁：`electron/shared/modelArchetypes/entry.ts:220` 解析档案，`electron/shared/modelArchetypes/gptImage2.ts:14` 定义比例，`src/workbench/generationCanvas/nodes/controls/archetypeMeta.ts:742` 决定实发顺序，`electron/catalog/apimartImages.ts:44` 负责字段翻译。

我们哪里绕开了它：`src/workbench/generationCanvas/runner/catalogTaskActions.ts:309` 已有首图，第 338 行组装参数时没把它与档案比例关联，`electron/catalog/apimartImages.ts:211` 只能照常省略。

### 6. 三条路

| 选项 | 做法 | 代价和风险 | 推荐 |
|---|---|---|---|
| 沿原方向修 | 让供应商模板显式发送 auto | 成本低，仍由上游猜，方图可重现 | 否 |
| 换一种做法 | 在本次画布请求计算时，用实发首图可信宽高，在当前档案和分辨率允许的比例中选相对误差最小者，交原翻译器 | 需覆盖排序和未知尺寸。只作用于声明跟随的改图，保留显式选择与文生图，禁止新增请求、改价或界面 | 是 |
| 删掉 | 只去掉该改图模式的自动项，旧项目继续省略 | 人得逐张选，旧项目仍可能补画 | 否 |

### 7. 用户要权衡的核心

用户想保住首图构图。最近合法档能控制方向，不能保证逐像素还原。尺寸未知时宁可保留旧请求。

## 特征测试清单

已有 `src/workbench/generationCanvas/nodes/controls/archetypeMeta.test.ts:340` 校验发送顺序，`electron/catalog/apimartMediaRestWire.test.ts` 记录请求。仍需在画布构造到供应商请求这一段补上上述对照。此处仅独立复盘，未运行测试，也未再次付费。
