# 方向检查：模型接入矩阵门岗把搬家和收窄导出判成接入（2026-12-20）

**这一处的全图在哪**：表外。取数是 `scripts/lib/prChanges.mjs`，它对 base..head 做 git diff，得到逐文件的新增行和删除行。之后 `scripts/pr-body-criteria.mjs` 的 `evaluatePrBody` 调 `scripts/model-capability-matrix.mjs` 的 `checkModelCapabilityMatrix`，后者再调 `classifyModelIntegration`，判出 none / touch / integrate。推送前（`check-pr-judgement.mjs`）和合并前扫描（`merge-preflight.mjs`）调的是同一份。

触发项：`scripts/merge-preflight.mjs` 属于概念 `site.deploy-build-determinism`（官网无标签浅克隆部署构建一致性），这个概念 14 天内已有 9 个 fix。本刀在 `merge-preflight.mjs` 里只把传给判据的 `packageRemovedLines` 换成 `removedByFile`，没碰 `workersBuildCheckVerdict`。那 9 个 fix 和本类无关，这里不替它们复盘，只说清本刀为什么非碰这个文件不可：合并前扫描和推送前必须判同一份（#1094 的教训），所以两处都要传。

待查（这次不改）：`merge-preflight.mjs` 整个被归在「官网无标签浅克隆部署构建一致性」这个概念下（`docs/engineering/concept-owners/site.deploy-build-determinism.json` 的 `write_api` 列了 `scripts/merge-preflight.mjs::workersBuildCheckVerdict`），看着像概念范围画大了：只碰合并前扫描别处的改动也被算进这个概念的热点，导致误触发方向检查。

### 0. 一句话根因

门岗判「这次在接入模型能力」时，只看新增行里有没有出现能力关键词，不和删除行对账。所以「同样的内容从 A 挪到 B」和「导出变窄」都会撞上关键词，被判成接入。

### 1. 归类表

| PR | 直接原因 | 类 |
| --- | --- | --- |
| #2083 收窄 `modelArchetypes/index.ts`、`videoCapabilities/index.ts` 的 re-export | 收窄后的新增行里仍有 `from "./sampleMode"` 这类同级模块导出 | 只看新增行，没对账 |
| 本 PR 拆 `electron/catalog/apimartVideos.ts` | 36 行配方原样挪进家族文件，新增行里带着 `generation_type`、`nsfw_check` | 只看新增行，没对账 |

#2083 的作者交了一行「能力：无」的矩阵绕过去，误报留在了门岗里。

### 2. 为什么这一类会一直出现

#1864 立门岗时，判据写的是「出现」，而不是「净增」。测试也只覆盖了「加东西」这一种形状。以后每拆一次模型目录或档案文件、每收窄一次入口导出，都会再撞一次。结果有两种：作者交名不副实的矩阵，或者协调人工放行。前一种会让矩阵失去意义。

三条体验铁律：不适用。这是 PR 正文门岗的判法，不经过创作者界面，也不产生草稿参数或可点目标。

### 3. 不改结构的预测

| 预测 | 量具 |
| --- | --- |
| 下一个只拆 `electron/catalog` 或档案文件的 PR，照旧判 integrate | `scripts/model-capability-matrix.node-test.mjs` 的回放测试：用旧判法跑三条回放，全是 integrate |
| 改成对账后，真接入的 PR 不会漏判 | 同一份测试：#2093 回放判 integrate；「搬家时顺手多加一个能力字段」判 integrate |

### 4. 靶子独立性检查

- 回放用的是三份真实 PR 的 diff，用 `prChanges(base, head)` 现取，截进 `scripts/fixtures/model-matrix-keyword-replay.json`。
- 三条应判值是协调 12-20 拍板写定的：拆分判 touch、#2093 判 integrate、#2083 判 touch。不是实现线自己挑的。
- 旧判法跑三条都是 integrate，证明回放踩在要修的形状上。
- 没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：从 PR 的 diff 判断「这次是不是在接入或扩模型能力」，据此决定 PR 正文要不要交能力矩阵
归谁：scripts/model-capability-matrix.mjs:93（classifyModelIntegration，判据唯一主人）、scripts/lib/prChanges.mjs:26（diffSideByFile，新增行和删除行的唯一解析，本 PR 从 pr-judgement-lib.mjs 整块搬来）、scripts/lib/prChanges.mjs:61（prChanges，取数唯一入口）
我们哪里绕开了它：没有绕开主人，是主人自己的判据只看一侧。原来的 scripts/model-capability-matrix.mjs `classifyModelIntegration` 只读 addedByFile，prChanges 也只交新增行（package.json 的删除行是另一段单独解析）。

通用部分（git diff 的新增 / 删除行）直接用 git 的统一 diff 格式（https://git-scm.com/docs/git-diff），不另写解析器以外的东西。「哪些写法算模型能力」是领域判断，没有现成库能做。

### 6. 三条路对比与推荐

| 路径 | 做法 | 代价与复发风险 | 推荐 |
| --- | --- | --- | --- |
| 沿原方向修 | 给搬家加白名单，或者允许作者写「不适用：只是搬家」 | 作者自报，门岗不核；每多一种形状就要再加一个特例 | 否 |
| 换一种做法 | 同一个 PR 的 diff 里按能力关键词对账，新增次数多于删除次数才算接入。关键词有三种：能力写法、入口文件接上的同级模块（按解析后的路径）、整份档案文件 | 已知边界：同一个 PR 删一款、接一款写法相同的型号，两边相抵会判 touch。这种 PR 照常会写矩阵，判 touch 时交矩阵也放行 | **推荐**（协调 12-20 拍板） |
| 删掉 | 删矩阵门岗 | R5.1「官方能力全露」就没有自动检查了 | 否 |

### 7. 用户要权衡的核心

只在「能力净增」时要求矩阵。搬家和收窄不再逼着写假矩阵；代价是同一个 PR 里一删一加、写法相同的情况会判轻，这种情况靠作者照常写矩阵兜住。

## 特征测试清单

- `scripts/model-capability-matrix.node-test.mjs`：原有 12 条用例一条没改，全部照旧通过，钉住原来的口径。包括文档、测试、删除判 none，新档案判 integrate，注释行不计，矩阵判据本身。
- 同一份文件新增 4 条：
  - 三条真实回放；
  - 关键词多出来才算接入；
  - 入口文件按接上的模块记账；
  - 档案文件整份搬家。
- `scripts/pr-judgement-lib.node-test.mjs`：新增「删除行和新增行是同一份 diff 解析的两侧」（解析搬到 `scripts/lib/prChanges.mjs` 后从那里导入）。
- `scripts/pr-body-criteria.node-test.mjs`：新增「package.json 删掉的门岗命令经总入口从 removedByFile 取」。`package.json` 被删的行原来由 `prChanges` 单独解析一遍，现在只从 `removedByFile` 取，这条用例钉住这条路没断（故意不去掉「-」前缀时它判红）。
- 改完前后对拍：7 段真实区间，`files`、`addedByFile` 逐项相同，`evaluatePrJudgement` 的规则与门岗结论逐项相同。其中 5 段有 `package.json` 删行，2 段（6c95e9c6a、2cd3b0ecf）真删了门岗命令，新旧都点出 `package.json`。

复查：2027-01-03 前，看下一个拆 `electron/catalog` 或 `electron/shared/{modelArchetypes,videoCapabilities}` 文件的 PR，门岗是否判 touch。不是就重开。
