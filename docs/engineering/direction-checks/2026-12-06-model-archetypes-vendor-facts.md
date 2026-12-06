# 方向检查：模型档案跨层外挂字段与供应商能力事实同步（2026-12-06）

**这一处的全图在哪**：主链在 `docs/engineering/seams.json` 的 `archetype-panel-request`（owner：`electron/shared/modelArchetypes/entry.ts` 的 `resolveModelArchetype` / `everyBuiltInArchetype`；图谱：`docs/plan/2026-11-15-archetype-single-entry.md`），覆盖 `electron/shared/modelArchetypes/`、`electron/shared/videoCapabilities/`、`electron/catalog/apimart*`；**表外**下游消费端还包括本次同步触及的 `scripts/site/export-site-data.mts`（`factsFor`）、`scripts/marketing/library/models-pages.mjs`（`specRows`）、`electron/ai/onboarding/vendorPriceRequest.ts`（`priceQueryFromRequest`）与尚未接入供应商特化/固定输出的 `src/config/modelCapabilityLine.ts`。

> 触发说明：`node scripts/fix-churn.mjs electron/shared/modelArchetypes/types.ts` 命中（`electron/shared/modelArchetypes/` 近 14 天已有 4 个 fix 提交：`ca6be3e8b`、`09e72f16c`、`c82a06380`、`734869b38`，本次暂存提交为第 5 个）。`electron/shared/modelArchetypes/` 与 `electron/shared/videoCapabilities/` 属于 `docs/engineering/self-written.json:134-148` 登记的领域根目录（`domainRoots`）；官网能力表 `site.model-facts` 于本次暂存提交新登记在 `docs/engineering/concept-owners/site.model-facts.json`。

### 0. 一句话根因

`ModelArchetype` 在类型层被平行定义两份，且缺乏「按 `(model, vendor)` 导出完整机器可读能力事实」的唯一投影契约；每次多出一个消费端（Agent 句柄、模式传输查询、公开约价、官网模型表），就往 `ModelArchetype` 补挂可选字段或往 `entry.ts` 再开一个专用读取口，而其余消费端与官方校验尺子继续各自手写或停留旧版。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `ca6be3e8b`（2026-11-24）Wan 线缆别名与句柄识别失败 | 跨档案同族别名无统一表达，被迫在 `modelArchetypes/types.ts` 与 `videoCapabilities/types.ts` 平行新增 `familyIdentifierPatterns` | A：模型档案类型双写 + 按需外挂可选字段 |
| `09e72f16c`（2026-11-24）`modelHandle.ts` 绕过唯一入口整表查同族 | 新增字段后没有统一查询口，只好在 `entry.ts:340` 再加 `archetypeFamilyIdsFor` 并从 `index.ts` 转出 | B：入口之外缺统一投影，靠不断往 `entry.ts` 增开专用函数收口 |
| `c82a06380`（2026-11-28）`customCallDispatch.ts` 自定义脚本用 `EVERY_VARIANT` 误跨档 | 调用方未传具体档位请求，且需改 `archetypeSingleEntry.structure.test.ts` 白名单才过门岗 | B：调用方按需选读档案口径未收严 |
| `734869b38`（2026-11-28）`modeId` 无模型名时误路由到视频默认通道 | 原 `transportTaskKindForModeId` 只读视频表，只好在 `entry.ts:355` 再开 `builtInModeTransports` 扫全表 | B：能力事实按端分散，再往 `entry.ts` 补专用全局查表口 |
| 本次暂存（2026-12-06）Seedance 4K 不可选、Veo Ext 约价漏固定 8 秒、官网把参考音频当成可输出音轨且丢掉 Kling/Veo 通道差异 | `seedance25Apimart.ts` 清晰度缺 `4k`；`apimartVideos.ts` 省略 Veo `duration`；`export-site-data.mts` 未经 `specializeArchetypeForVendor` 且把 `generate_audio` 等同于全部音轨输出；在 `modelArchetypes/types.ts:137` 与 `videoCapabilities/types.ts:157` 再次双写 `fixedOutputByVendor` 与 `outputResolution` | A + C：同一能力事实在档案、传输请求、官网导出、手抄对照表四处各自解释，无单一通道事实投影与自动文档对账 |

### 2. 为什么这一类会一直出现

1. **类型定义双写，变更必然成对打补丁**：`ModelArchetype` 在 `electron/shared/videoCapabilities/types.ts:156-181` 和 `electron/shared/modelArchetypes/types.ts:136-188` 各完整写了一遍（`modelArchetypes/types.ts:93` 仅因追加运行时字段 `consumesAnchors` 就另起炉灶）。`ca6be3e8b` 加 `familyIdentifierPatterns` 改两份，本次加 `fixedOutputByVendor` 又改两份。
2. **「唯一入口」只管到请求参数收窄，未覆盖下游能力投影**：`entry.ts` 通过 `resolveModelArchetype` 锁死了画布与发送路的档案解析，但下游对「这个通道实际上能出什么（含固定输出、由 `mode` 值映射的清晰度、参考与原生音轨区分）」没有共享投影函数。结果是 `scripts/site/export-site-data.mts` 直到本次才改用 `factsFor(routes)` 调 `specializeArchetypeForVendor`，`electron/catalog/apimartVideos.ts:135-136` 靠额外导出 `VEO_EXT_OUTPUT` 补给请求体，而 `src/config/modelCapabilityLine.ts:33-55` 至今仍未接入 `specializeArchetypeForVendor`、`outputResolution` 与 `fixedOutputByVendor`。
3. **官方参数尺子靠多份人工快照维持**：除 `docs/models/capabilities/*.md`（仅 6 个文件，通过 `capabilityTables.contract.test.ts` 与档案双向对账）外，`electron/catalog/apimartMediaOfficialValues.test.ts` 里另抄了一份 `OFFICIAL_VALUES`，`seedance25ApimartContract.test.ts` 再抄一份断言；上游文档或计费接口更新时，仓库内没有任何自动对比官方元数据的机制，只能靠人工复核后逐处补修。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 档案/约价/请求体对模型参数与固定输出是否一致？本次 Veo Ext 8s 与 Kling `mode`/`audio` 在 `apimartVideos.ts`、`vendorPriceRequest.ts` 与出站测试之间对齐（部分适用）。 | `electron/catalog/apimartVideoSharedContracts.test.ts:80-111`、`electron/ai/onboarding/vendorPriceRequest.test.ts:22-27`、`electron/parity/apimartDocsBatch1Wire.test.ts:158-184` |
| ⑪ 能选到 | 模型档案的参数清单与能力事实是否自动派生并覆盖画布、Agent、分镜、约价与官网每个入口？**这是本次核心落点**：此前 Seedance 4K 在画布/Agent 选不到，官网未按供应商特化、把参考音频与原生音轨混为一谈；改后官网已接 `specializeArchetypeForVendor`，但 UI 模型菜单摘要 `src/config/modelCapabilityLine.ts:33-55` 仍手写键名、未读取 `outputResolution` 与 `fixedOutputByVendor`（缺入口）。 | 档案清单与官网对照 `scripts/marketing/library/models-pages.node-test.mjs:59-80`；缺口证据：`src/config/modelCapabilityLine.ts:35,47` 仍只扫 `option.value` 与 `duration` 控件 |
| ⑫ 点了=以为的 | 本次未修改前端可点交互控件（不适用）。 | 本次暂存未涉及 `src/workbench/` 组件交互改动 |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. UI 模型菜单第二行能力摘要（`modelCapabilityLine`）对 APIMart `Kling 3.0` 漏标/错算非 `resolution` 键的清晰度，对 `Veo 3.1` Ext 漏掉固定 8 秒，后续同类 `outputResolution`/`fixedOutputByVendor` 模型也会在菜单与官网之间继续分裂 | 在 `src/config/modelCapabilityLine.test.ts` 新增对 `specializeArchetypeForVendor(KLING_3_ARCHETYPE, 'apimart')`（`mode: std/pro` 走 `outputResolution`）与 `VEO_3_1_ARCHETYPE`（`fixedOutputByVendor.apimart.durationSeconds === 8`）的断言即会失败 |
| 2. 再次向档案模型加字段时，`electron/shared/modelArchetypes/types.ts` 与 `electron/shared/videoCapabilities/types.ts` 的双份 `ModelArchetype` 定义将继续同步漂移或漏改一侧 | 检查 `grep -nE "^export[[:space:]]+type ModelArchetype =" electron/shared/modelArchetypes/types.ts electron/shared/videoCapabilities/types.ts`，两处结构独立声明且无类型等价约束 |
| 3. 未建立 `docs/models/capabilities/*.md` 双向表的 APIMart 视频通道（如 `kling-v3`、`veo-3.1`、`veoOfficial`、`wan-3.0-apimart`）在下次上游 API 文档或定价变动时继续静默过期 | 对比 `docs/models/capabilities/` 下仅有的 6 份表与 `electron/shared/videoCapabilities/registry.ts:72-123` 的 50+ 视频档案；`pnpm exec vitest run electron/shared/modelArchetypes/capabilityTables.contract.test.ts` 对未建表模型不会报错 |

### 4. 靶子独立性检查

- `scripts/check-site.mjs:18-23` 中的 `site-data` 门岗只跑 `tsx scripts/site/export-site-data.mts --check`，即把 `marketing/data/site-data.json` 与当前导出器重新算出的 JSON 做字节对比；它是**同源派生一致性校验**，不是外部真相尺子。改前就算官网丢掉 `apimart` 供应商特化或误报音轨，`check:site` 仍全绿。
- `electron/shared/modelArchetypes/seedance25ApimartContract.test.ts:47` 与 `electron/catalog/apimartMediaOfficialValues.test.ts:107` 均是人工抄录文档原文的静态断言；上游 Seedance 2.5 开放 `4k` 后，原有尺子反而直接拦住合理同步，本次只能连同档案一并修改测试断言，无外部文档自动抓取对账。
- `electron/catalog/apimartVideoSharedContracts.test.ts` 独立验证「档案模式 → 传输 mapping → 渲染请求体」可达性，不受单一字段修改影响；其中本次新增的 `APIMart generation documents checked 2026-12-06` 段落仍依赖人工核对后写入的预期值。
- 未发现「修对了反而掉分」而回滚的历史先例。

### 5. 这一整块归谁（P0）

这一整块：生成模型的跨供应商能力档案定义、按 `(模型, 供应商, 档位)` 特化解析，以及向上游请求体、公开约价、UI 摘要与官网模型库投影能力事实的单一契约。
归谁：核心解析与特化归仓库内唯一入口 `electron/shared/modelArchetypes/entry.ts`（`resolveModelArchetype` / `specializeArchetypeForVendor`）及共享投影 `electron/shared/modelArchetypes/channelFacts.ts#projectChannelFacts`，类型声明主源在 `electron/shared/videoCapabilities/types.ts`（已登记于 `docs/engineering/seams.json` `archetype-panel-request` 与 `docs/engineering/self-written.json:134-148`，因多供应商生成参数/参考槽/固定输出语义属 Nomi 独有领域模型，无现成第三方库可直接表达；官网投影归 `scripts/site/export-site-data.mts` `factsFor`，概念 `site.model-facts`；约价请求投影归自写登记条目 **`send-cost-public-estimate`** `docs/engineering/self-written.json:2607` `electron/ai/onboarding/vendorPriceRequest.ts#priceQueryFromRequest`）。关于 `send-cost-public-estimate` 为何现在换不了现成方案、何时复审：它直接复用内部 `buildProfileHttpRequest`、APIMart 专有计费键白名单与 Nomi 「算不出不印 0」花钱门控语义（`docs/plan/2026-11-17-cost-step1-estimate.md`），无通用第三方计价 SDK 能读取 Nomi 目录映射与草稿结构；已通过接入统一 `projectChannelFacts` 消去各自猜固定时长的问题，复审日期 `2026-12-20`。
我们哪里绕开了它：`electron/shared/modelArchetypes/types.ts:136-188` 重复定义了一整份 `ModelArchetype` 绕开 `electron/shared/videoCapabilities/types.ts:156-181` 单一类型源；`scripts/site/export-site-data.mts` 改动前直接在 `:79-148` 按裸 `archetypeId` 读表并硬编码 `param.key === "generate_audio"`，绕开 `specializeArchetypeForVendor`；`src/config/modelCapabilityLine.ts:33-55` 至今仍绕开 `specializeArchetypeForVendor`、`outputResolution` 与 `fixedOutputByVendor` 自行扫描参数键名。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 接入现成方案（优先评估 P0） | 核对通用能力能否直接换用成熟开源库（如标准定价库/外部 SDK）替代 `send-cost-public-estimate`（`electron/ai/onboarding/vendorPriceRequest.ts`） | 无可用现成库：APIMart `/api/pricing/model` 与 Nomi 内部 `buildProfileHttpRequest`/白名单门控高度绑定，不存在通用 SDK | 不适用（仅协议传输复用 `appFetch`、`zod` 复用现有 schema，领域层无可替现成库，定于 `2026-12-20` 复审） | 无法替换核心领域语义 | 仅局部复用既有设施，不整块外购 |
| 沿原方向修 | 仅按本次暂存提交合并：在两份 `types.ts` 各加 `fixedOutputByVendor`，改 `export-site-data.mts` 与 5 个 APIMart 档案及测试 | 最小，改动已暂存 | 会。两份 `ModelArchetype` 仍平行存在；`src/config/modelCapabilityLine.ts` 仍缺 `outputResolution`/`fixedOutputByVendor`；未建双向表的视频档案下次文档更新仍会漂移 | 低（当前已测试覆盖） | 否（若本次必须先合业务同步，需由用户拍板，并立即单开后续收口） |
| 换一种做法 | 1) 消掉 `modelArchetypes/types.ts:136-188` 的重复 `ModelArchetype`，改为直接复用 `videoCapabilities/types.ts` 唯一声明（`consumesAnchors` 收进同一处可选运行时字段或专用扩展类型）；2) 在 `electron/shared/modelArchetypes/` 提供唯一通道事实投影函数（按 `(archetype, vendor)` 统一算出分辨率/固定输出/音频/参考槽），让 `export-site-data.mts`、`src/config/modelCapabilityLine.ts`、`vendorPriceRequest.ts` 共用同一份结果，不各扫各的；3) 为 `kling-v3`、`veo-3.1`、`veoOfficial`、`wan-3.0-apimart` 补齐 `docs/models/capabilities/*.md` 纳入 `capabilityTables.contract.test.ts` | 中等：需调整 `modelCapabilityLine.ts` 接口传入特化后档案并补 4 张能力表及特征测试 | 同一类从源头收敛：不再出现「加字段改两份 types」「官网对了菜单错」「各处各自猜音频/分辨率键」；仅剩外部文档变更本身需要周期核对（可接定时文档巡检/radar 脚本核价目与参数） | 改 `modelCapabilityLine` 会影响菜单展示文案，需重核 zh/en 菜单快照 | **是** |
| 删掉 | 最小可删单位：删掉 `electron/shared/modelArchetypes/types.ts:136-188` 中与 `videoCapabilities/types.ts:156-181` 重复的 `ModelArchetype` 声明，及 `export-site-data.mts:115` 等下游硬编码键名猜测（改由通道事实显式声明驱动）；保留创作者可选 4K 与 Veo 固定 8s 约价语义，老节点存档 `meta.archetype` 无需迁移 | 需清理两处类型引用与下游硬编码判断 | 若只删重复类型不补共享通道投影函数，下游各自推导的问题仍会从 `modelCapabilityLine.ts` 等新消费者冒出；故应作为「换一种做法」的同 PR 减法动作一并执行 | 极低（纯编译期类型收敛，不改运行时存档格式） | **是（并入「换一种做法」同 PR 执行）** |

### 7. 用户要权衡的核心

现在就把双份 `ModelArchetype` 类型收成单源、把通道能力事实投影抽成官网与 UI 菜单摘要共用的唯一函数并补齐缺失的双向能力表（一次多改 `modelCapabilityLine.ts` 与几张文档表，彻底止住往 `types.ts` 反复外挂补丁），还是先合入本次已就绪的 APIMart 事实同步再开下一刀？

## 特征测试清单（动结构前先锁住）

已钉住：
- `electron/shared/modelArchetypes/archetypeSingleEntry.structure.test.ts`：锁「生产代码不直接碰档案表」「`EVERY_VARIANT` 白名单」「`paramOverrides` 只在入口读一处」。
- `electron/shared/modelArchetypes/capabilityTables.contract.test.ts`：锁 `docs/models/capabilities/*.md`（含本次更新的 `seedance-2-5-apimart.md`）与档案双向一致。
- `electron/shared/modelArchetypes/seedance25ApimartContract.test.ts`：锁 Seedance 2.5 APIMart 全模式含 `4k` 分辨率与 `720p` 默认值。
- `electron/catalog/apimartVideoSharedContracts.test.ts`：锁 APIMart 视频档案模式→映射→参考槽可达性，以及 2026-12-06 核对的 `kling-v3`、`wan3.0-video`、`veo3.1-fast`、`MiniMax-H3` 通道事实。
- `electron/catalog/apimartMediaOfficialValues.test.ts`：锁 `OFFICIAL_VALUES` 对照（`seedance-2.5-apimart`、`wan-3.0-apimart`、`minimax-h3-apimart`）。
- `electron/parity/apimartDocsBatch1Wire.test.ts`：锁画布与 Run 双引擎真实出站请求体（含 `kling-v3` 的 `mode`/`audio` 与 `seedance-2.5` 的 `1080p`/`4k`）。
- `electron/ai/onboarding/vendorPriceRequest.test.ts`：锁 Veo Ext `fast`/`quality` 即使携带陈旧时长仍按固定 `durationSec: 8` 报价。
- `scripts/marketing/library/models-pages.node-test.mjs`：锁 `site-data.json` 与 `specRows` 中英双语输出保留 APIMart 通道范围。

未钉住（原因）：
- `src/config/modelCapabilityLine.test.ts` 尚未钉住「`Kling 3.0` APIMart `outputResolution`（`4K`）」与「`Veo 3.1` Ext `fixedOutputByVendor`（`8 秒`）」（原因：`src/config/modelCapabilityLine.ts` 尚未接入 `specializeArchetypeForVendor` 与这两个新字段，按第 6 节「换一种做法」接入后一并锁死）。
- `docs/models/capabilities/` 尚未为 `kling-v3`、`veo-3.1`、`veoOfficial`、`wan-3.0-apimart` 建表（原因：存量表只覆盖 6 个模型，缺口部分需按第 6 节补齐后再纳入 `capabilityTables.contract.test.ts`）。
