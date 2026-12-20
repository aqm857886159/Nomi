# 设计卡｜把旧项目安全迁入桌面工作区

```
改动名：退役桌面 Project localStorage 存储分支　线/负责人：H2 #3，Mac1 定切换条件　类别：[长跑][可打断][新界面][其他]
```

## ★1c 老用户先行｜能找回、能继续改、能退回，才切换

**只有 localStorage 的用户**升级后从原入口打开项目库。首次运行先保留原件，能无损转换的项目自动出现，用户不必重新建项目。遇到冲突或打不开的项目，逐项给出原件、原因和恢复动作。其他项目照常使用。模型、连接、设置、原有工作区和无关的存储键不动。依据为[裁决 #7880482347](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880482347)与[审计 #7880306800](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880306800)，下述均为拟议流程。

1. **先保全再启动。** 在项目库、自动保存和任何旧模块副作用之前，由原来源的渲染进程只读枚举。获取同一资料目录的迁移锁，其他窗口订阅进度。区分「能枚举且为空」「拒绝访问」「来源不同」。跨 origin 或分区不能直读时，提供旧环境导出、桌面导入同一流程，保留原环境可用。若原浏览器无法直接导出，由旧来源下的只读导出流程生成本地迁移包，桌面按同一规则处理，不让用户手抄存储键。不能用桥失联判断当前是网页。
2. **逐键留底。** 按 `src/workbench/project/projectStorage.ts:1-5`、`src/workbench/project/projectStorage.ts:77-97` 收集索引 `tapcanvas-open-workbench-project-index-v1`、正文前缀 `tapcanvas-open-workbench-project-v1:`、备份前缀 `tapcanvas-open-workbench-project-backup-v1:` 下的 `:latest` 和全部 `:r<revision>`、备份索引前缀 `tapcanvas-open-workbench-project-backup-index-v1:`。取并集含孤儿，保留原始键和值、来源、长度与摘要。主进程在受保护的本地目录写不可变副本，回读比对后才解析。读失败、配额或磁盘不足均不清键，重试前重新快照。
3. **逐项分流。** 先判版本，再按旧契约解码并核对键 ID、正文 ID、revision、文稿、镜头、画布、时间轴及素材可达性。索引只有摘要，不能造空文稿。有效孤立正文可迁。正文缺失或损坏时列出逐份有效备份供用户预览、选择恢复为副本。未知版本、隔离项、缺媒体、同版本异文均保留原文并显示待恢复。拒绝用默认值抹掉无法解析的字段或接受输入指定的任意目录。
4. **写入并发布。** 主进程按资料分区、来源、原 ID、内容摘要登记一次迁移。锁内重查磁盘身份与绑定。同身份同内容只关联，身份存疑或同 ID 异文时保留两份，用户确认后给副本新身份并校验内部引用。不得按时间戳覆盖。新项先在未登记的同卷暂存区落完整清单、媒体及原 revision 映射，经正常读取链比对语义与媒体摘要，再原子发布目录、登记位置并重读项目库。原键此时若变动，另记新快照，不能覆盖任一版。
5. **收据与续跑。** 逐项持久记录「已留底 → 已校验 → 已发布 → 已回读」，最后一步才算完成。崩在目录发布与登记之间按目标身份查盘补登记，崩在登记后只重读。用户后来明确删除的已迁项目不得被旧键复活。所有原键都须能追到已迁、关联、待恢复或已明确处置的条目。取消只停未发布项，保留已完成项和断点。
6. **降级。** 迁前失败仍可在原环境继续编辑，旧版启动会清备份，须先保全独立副本。迁后旧版可从原来源读原快照，不能承诺它理解新工作区或看到升级后的编辑。退版前导出最新副本并保留新目录，重升时检测两边分叉。禁止反向覆盖、自动删原键或恢复双写。

**切换硬门（upgrade-path）**　`tests/fixtures/old-user-data/README.md` 要求旧版真写入。`electron/projects/projectLocation.oldUser.test.ts:94` 的 v0.20.0 / v0.24.0 是磁盘库对照，不能证明本迁移。基线缺项目 localStorage 原件，**未取得下列证据禁止切换**。

| 真实来源与制作方法 | 在真实用户动作处验收 |
|---|---|
| 分别以 v0.20.0、v0.24.1 原版无桥入口新建、编辑文稿、加镜和本地媒体、保存两次并改名。在重新加载前采集浏览器原始键值及媒体，记录 tag、提交、来源、分区、步骤和摘要，脱敏复核后纳入 `tests/fixtures/old-user-data/` | 在同来源的隔离资料中升级，逐项目打开、核内容与引用、再编辑保存、重启、回退、再升级。每次核对原件、身份、正文、可播放文件和项目数 |
| 对真实副本逐个注入缺索引、孤立备份、截断、拒读、未来版本、同 ID 异文、满盘、各提交点杀进程、双窗口和旧版再编辑 | 原件逐字不变，坏项逐个可找回，成功项恰有一个可编辑目标，重入不增副本。手写 JSON、只验列表或只跑磁盘夹具均判红 |

## ★0 先查别人

- [SQLite 原子提交](https://www.sqlite.org/atomiccommit.html) · 最值得借鉴的是在持久变更前留下可恢复的旧内容 · 确认先回读备份，跨存储发布另留断点。
- [MDN localStorage](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage) · 存储按来源隔离且访问可能抛错 · 改为区分不可读和空库。
- [SWR 重验证](https://swr.vercel.app/docs/mutation) · 已挂载列表可用绑定的无参 mutate 重取 · 确认取消手拼缓存，未挂载时下次挂载再读。
- 上游核对（实装 → npm）为 [SWR 2.4.1 → 2.5.1](https://github.com/vercel/swr/releases/tag/v2.5.1)、[Mantine 8.3.18 → 9.9.1](https://github.com/mantinedev/mantine/releases/tag/9.9.1)。沿用现有列表和[响应式组件](https://mantine.dev/styles/responsive/)，升级不能替代项目身份核对。

出口：[SQLite 在线备份](https://www.sqlite.org/backup.html) · 可分步复制，遇忙可释放后再继续 · 确认按项目暂停、导出原件、腾空间重试，单个坏项不锁全库。

### 功能分类
- [x] 新界面 / 改交互
- [ ] 花钱
- [x] 长跑 / 可打断
- [ ] Agent 行为
- [x] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [x] 数据格式
- [x] 新增功能 / 性能

## ★1 用户怎么用

当我换版本继续剪片时，我想直接接着上次的项目做，以便交稿。按 ★1c 六步走。真任务 A 为旧机上只有浏览器记录的采访粗剪，B 为外置盘已有同名工程的产品片。新手打开即续，老手可逐项比对。人工逐步记录预期 → 实际 → 原件与成片差异。只退役桌面分支，不清网页项目或全站缓存。已知坑为旧模块一加载就可能清理尚未迁走的备份。

| 目标 → 信号 → 指标 | 量具与目标（基线待真样本） |
|---|---|
| 续作 → 能再保存 → 可迁项目续作率 | 两版真实资料经 `tests/ux/project-save-draft-contract.walk.mjs` 扩展，100% |
| 忠实 → 原文和媒体可核对 → 输入项有去向比例 | ★1c 逐键清单与磁盘回读，100% |
| 安全 → 原件被改或异常变空 → 静默丢失率 | 故障矩阵前后摘要、窗口和重启对账，0% |

## ★1b 连带界面

项目库区分读取失败、迁移进度和真空库，顶栏指向同一项目，保存提示区分写入失败与列表刷新失败。保留隔离通知、重试、导出及原有删除确认，不把迁移报成新建。人工核中英窗口。

## ★2 谁说了算与调用方表

归谁：桌面 Project 归主进程 `electron/projects/repository.ts`，工作区身份和目录沿用 `project.identity-ensure`、`project.directory-lifecycle`，草稿订阅沿用 `project.session-persistence`。迁移由主进程负责续跑和结束，渲染层只交原始输入、接收收据。证据为 `node scripts/door-map.mjs rememberProjectBackup saveProjectRecord writeIndex`。

| 现有调用方与基线证据（fa4d76a45） | 切换后职责 |
|---|---|
| `src/workbench/project/projectStorage.ts:7-26`、`src/workbench/project/projectBackup.ts:30-43` | 删除加载即清备份、读坏返回空及桌面备份写入。桌面仅迁移器能读取旧键 |
| `src/workbench/project/projectRepository.ts:128-137`、`src/workbench/project/projectRepository.ts:205-228`、`src/workbench/project/projectRepository.ts:279-296` | 列表、建、同步及异步读固定走桌面桥。`src/desktop/bridge.ts:416-423` 单凭桥是否存在不能判定宿主，构建入口明确注入桌面或独立网页存储 |
| `src/workbench/project/projectPersistenceService.ts:93-138` → `src/workbench/project/projectRepository.ts:313-379`、`src/workbench/project/projectRepository.ts:391-406` | 保存、改名有桥会直接返回，现状是两套实现。保留绑定与隔离先存、改名保留原文，删无桥回落 |
| `src/workbench/project/projectRepository.ts:416-437` | 桌面删除后仍清同 ID 的键并改索引，切断这段贯穿。只按主进程删除意图刷新，不顺手删迁移来源 |
| `src/workbench/library/localProjectStore.ts:56-76`、`src/workbench/library/localProjectStore.ts:98-158` → 项目库、顶栏，另有 `src/workbench/library/workflowLibrary.ts:3` 直接读 | 删 publish / unpublish 手工拼表。创建、保存、改名、删除成功后按统一 key 重验证，焦点切回同读。刷新失败保留上次成功数据并给重试，不重放写入 |
| `src/workbench/NomiStudioApp.tsx:16`、`src/workbench/assets/deleteAssetResult.ts:4`、`src/workbench/generationCanvas/runner/runProjectDelivery.ts:22` | 应用外壳、关闭项目的素材清理、异步生成落地也走同一仓库。迁移未完成不得向同 ID 的另一项目回写 |
| `electron/projects/projectsIpc.ts:65-138` → `electron/projects/repository.ts:219-246`、`electron/projects/repository.ts:282-294` → `electron/workspace/workspaceRepository.ts:268-325` | 复用受信 IPC、身份检查与工作区写口。普通创建会登记且只拣部分字段，迁移须拆出登记前校验，保留历史元数据，不把普通 create 当事务 |

## ★3 源头无错与单源演进

以 `project.canvas-write-port` 保留外部写串行。**切换顺序**为先用真数据证明可恢复，再同提交把桌面选路固定为主进程，移除桌面对 `projectBackup.ts` 和 `projectStorage.ts` 的依赖，删旧读写与逐出逻辑及 SWR 本地写者，保留无副作用的只读导入。独立网页按自己的宿主使用原存储，桌面包不能引用网页写者。首次成功后按收据跳过已处理来源，跨版直升者仍能导入。清除原件须用户明确选择并验证独立副本，不随代码退役。用桥断线时的实际键变更和盘上结果验证。

## ★4 全状态

空库只在两端读完后显示新建。加载显示逐项进度。成功可打开，失败能导出重试，部分成功逐项列出。取消中完成当前发布再停。过期快照重新比对。能力不可用时可重连磁盘或从旧环境导入。最大库分批处理，最长中英项目名换行可辨，文案走 i18n。

## 5 中途表

各格为所见 · 花费 · 回执。「无」指没有付费动作，「清单」指本地迁移记录。

| 状态 | 停 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 空／扫描 | 暂停·无·清单 | 留原件·无·原库 | 照读·无·清单 | 再扫·无·清单 | 同进度·无·清单 |
| 校验／发布／取消中 | 当前项收尾·无·清单 | 留断点·无·清单 | 远端引用待核·无·清单 | 查盘续跑·无·清单 | 同锁·无·清单 |
| 冲突／失败／过期／不可用 | 保留·无·原库 | 待恢复·无·清单 | 可导出·无·原库 | 重列·无·清单 | 单次重试·无·清单 |
| 成功／部分 | 已迁可用·无·项目库 | 保留·无·清单 | 本地可开·无·项目库 | 重读·无·项目库 | 不重复建·无·清单 |

## 6 外部数据与失败

Web Storage 按 ★0 的 MDN 规则处理。旧记录按 `src/workbench/project/projectRecordSchema.ts` 判读，磁盘绑定按 `electron/workspace/workspaceRepository.ts:465-484` 校验。外来绝对路径不作为写入授权，解析、权限、缺文件、绑定变化分别给恢复入口，未知错误保留原件和诊断。

## ★7 性能

打开、扫描、重试、导入按 81 项库和约 100 节点项目压测。`tests/perf/scenarios/project-open-100-nodes.json` 登记中位 2300 / p95 2397 ms，预算 1000 ms，已有欠账。`project-open-legacy-first-open` 提议 3000 ms、`project-library-list-80` 预算 300 ms，均待测。扩展 `tests/ux/project-open-stages.e2e.mjs` 覆盖真实旧键，首反馈 ≤100 ms、p95 ≤150 ms，交互期超过 50 ms 长任务为零，超过 1 秒给进度。`pnpm run perf:scenarios -- --id project-open-legacy-first-open`，缺测或超预算不合。

## 8 真实条件

Windows、英文、最小窗口、真规模、干净安装、键盘全程均为 unverified。真付费不适用，迁移不发生成请求。

拍板图清单：`docs/design/boards/2026-10-08/Library.board.json` 是项目库基线。新增冲突及恢复状态须先按设计流程补图拍板，未获批。

## ★9 验收与回滚

独立线冻结 ★1c 全矩阵和调用方表，用 `pnpm exec vitest run src/workbench/project/projectRepository.workspace.test.ts src/workbench/project/projectRepository.itemQuarantine.test.ts src/workbench/library/localProjectStore.listFace.test.ts` 加两版真窗口升级。用 `tests/ux/core-a-old-project.packaged.mjs` 验包内旧项目入口，并补原来源键值导入场景。**什么都不做红**，仅存旧键的项目不会出现在桌面库，且导入模块可能删除备份。**全部拦下红**，良好项目必须能继续编辑并重启读回。伪造 SWR 成功、桥暂失、删同 ID 项、旧键回潮均在磁盘和旧环境复核。⑩ 摘要与打开内容相符，⑪ 原有模型仍可选，⑫ 保存、取消、恢复、删除结果逐项一致。中英截图与逃逸项按实现提交归档。

回滚先停新迁移并保全最新编辑，按收据核验每个目标，再回退实现提交。不得把未保护的原库交给会清备份的旧模块，不删已发布目录，已编辑项目走 ★1c 降级步骤。

## 独立验收

待指派非实现线。实现 PR 附验收线编号、HEAD、报告链接、双红日志、`upgrade-path` 原件来源与回读差异、`run-e2e-chain`、`perf-scenario` 及界面证据。任一原件无去向即阻断。
