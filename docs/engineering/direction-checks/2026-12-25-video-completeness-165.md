# #165 方向检查 · 创作者取回的视频能否播到最后一帧

**这一处的全图在哪**　`result-to-project` 见 [生成结果进项目](2026-12-23-web-media-landing.md)。字节写入、按物化键写入、文件复制 → 私有暂存 → 校验 → 发布。表外的本地导入从原件经转封装或复制到回执。按 `3e0ec42322` 独立复盘，`asset.generated-media-decode` 与 `asset.local-file-import` 均触发 14 天第 3 次修复。

### 0. 一句话根因

素材库把能出首帧当成视频交付完成，生成发布和上传转换前都缺少对原视频能否读到末尾的共同判断。

### 1. 归类表

| 现场 | 直接原因 | 类 |
|---|---|---|
| 2026-09-29 完整 PNG 被拒 | IEND 后的附加字节令严格解码报错 | 以进程状态代替可见结果 |
| #165 半段和只缺末包的 MP4 都可发布 | 有首帧，默认 FFmpeg 均退出 0 | 以局部成功代替整段交付 |
| 上传残片可能变成无提示的短片 | 转封装能把可读部分写成新片 | 转换抹掉原件缺损证据 |

### 2. 为什么反复出现

最早漏在验收。原 `electron/assets/generatedMediaDecode.test.ts:80` 保护了能显示的图片，没测视频首帧正常、末帧缺失。⑫ 点了=以为的要求取回后能剪到结尾，上传后原件还在且看得见损坏提示。⑩ 草稿参数、⑪ 可选项均不涉及。

### 3. 不改结构的预测

| 预测 | 验证步骤 |
|---|---|
| 无 Content-Length 也会把半段当成功 | 分块返回 67,203 字节后正常结束，查项目和同任务二次 GET |
| 仅查退出码或时长会漏判或误拒 | 分别截在 134,274 字节和只改 `mvhd` 为 17 秒，对照原片核最后一个样本 |
| 只查成品会漏报上传残片 | 将残片按 MKV 导入，比较原件字节、回执与界面提示 |

### 4. 靶子独立性检查

独立复现先于实现。原片 `real-shot-640x360.mp4` 共 134,406 字节、150 帧，半段实读 61 帧，整包截断剩 149 个样本，改时长仍读齐 150 帧。用已知切点、落盘字节和请求记录交叉核对。全放会收残片，全拦会丢完整片。旧 PNG 案证明把无报错当目标会误拒，未见评测分数回滚证据。

### 5. 这一整块归谁（P0）

这一整块：视频进项目时的完整性判断与按来源处置。

归谁：`electron/assets/generatedMediaDecode.ts` 用随包 FFmpeg 严格解到末尾，另用 ffprobe 核对 MOV 族样本表。`generatedAssetStaging.ts` 管发布前拒收，`uploadContentStore.ts` 管上传保留和提醒。

我们哪里绕开了它：`electron/assets/generatedMediaDecode.ts:70` 只取一帧，`electron/assets/generatedAssetStaging.ts:148` 认证字节相符即返回，`electron/assets/localFileImport.ts:205` 先转换再存。

L1 [ffprobe 源码](https://ffmpeg.org/doxygen/6.1/ffprobe_8c_source.html#l03194) 分列声明帧数、实读帧和包数，可直接[按流计数](https://ffmpeg.org/ffprobe.html)。L2 [YouTube](https://support.google.com/youtube/answer/10383400?hl=en) 将短缺文件列为处理失败原因。L3 [WCAG 4.1.3](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) 指导用状态消息反馈，复用导入提示点名文件。Nomi 只决定已付费任务如何找回、用户原件如何保留。

登记项 `export-input-probe` 的首选方案是接入现成工具。本次已删掉生成校验中独立启动和终止进程的实现，改由 [FFmpeg 6.1.1 的进度协议](https://ffmpeg.org/ffmpeg.html) 报告帧数和时间，ffprobe 按轨计数，两者共用 `electron/export/mediaProbe.ts` 的 `runBoundedProcess`。工具不掌握项目归属、退出时要清理的暂存件，也不能决定读不全时应保留用户原件还是拒发生成结果。这些判断留在项目边界。按登记日期 2027-01-19 复查不可读素材、取消清理和跨项目同名文件隔离。若现成接口覆盖这些场景，当日替换对应自写部分。

### 6. 三条路对比与推荐

| 选项 | 做什么 | 代价 | 复发处 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 换一种做法 | 接入 FFmpeg 严格解码和 ffprobe 样本核验，共用进程管理，转封装前保留原始缺包证据，认证视频也走同路 | 异步读全片 | 无可靠索引时证据有限 | 检查超时须单列未验证 | 是 |
| 沿原方向修 | 首帧外再核响应长度 | 低 | 无长度、文件复制 | 残片仍发布 | 否 |
| 删掉 | 只删认证视频免检，旧回执沿用，保留原任务找回 | 多验一次 | 常规首帧检查 | 仍漏末包 | 单独做不够 |

### 7. 用户要权衡的核心

保存时多等一次异步检查，换来残缺生成片不进项目、原任务免费找回，上传残片则保留原件并提示损坏。

## REV-TRUNCATED-VIDEO-165-01 复查

在 `c6700a8469` 上，末音频包只缺一个字节、整包缺失、末分片少一帧、半截 MKV 和 WebM 都能发布。只认退出码也会漏掉明确的提前结束和 AAC 解码线程错误。最早漏在 `electron/assets/projectAssetStore.test.ts` 的样本选择，单视频轨的普通 MP4 没覆盖这些容器与音轨。复查加入同源完整片、音频末包、分片和转封装前后的字节对照。

`inspectMediaDecode` 检查实际音视频、每段媒体数据的边界和适用的样本表。项目暂存件在转换前给出判决，只有完整原件能进入转换。播放副本单独验证并记录项目内的原件路径，代价是同时保存两份文件。解码和探包交给 `runBoundedProcess`，视频停滞和总时限分开计，探包另留时间。坏头、超时都保留原任务取回入口。

## REV-TRUNCATED-VIDEO-165-02 第三轮复盘

创作者要能剪到最后一帧。已付费的任务取回残片时，重开项目后仍能按原任务号找回完整片，新增付费提交为零。这是可复发的交付缺陷，分别漏在容器声明和 Run 落账两处。

| 第二轮漏检 | 最早该拦住的验收 | 第三轮的结构约束 |
|---|---|---|
| 顶层只查 `moof` 后有 `mdat` 和显式长度。最后一段只有 `sidx` 时没有待配对的 `moof`，开放长度的 `mdat` 又会随截断一起缩短。 | `electron/assets/projectAssetStore.test.ts` 只覆盖显式长度分片。解码器对剩下的包可以正常退出，分片也可没有静态总帧数。 | `generatedMediaDecode.ts` 统一核对 `sidx` 的首偏移及各引用末端，沿 `moof/traf/trun` 按轨解析数据起点和样本大小，依次取显式值、`tfhd`、`trex` 默认值，对照实际 EOF。 |
| `acceptedTaskResult.ts` 把校验失败交回 failed，`productionGenerationSubmission.ts` 当成 `provider_task_failed`，`appIntegrationCanvasShot.ts` 再读到终态就直接返回。 | `retrievalRecovery.ts` 的分类用例绕过了已保存的画布 Run。渲染层能认取回码也无法重开写错的作业。 | 已受理任务的校验诊断和远端任务号随结果保留。轮询落账时统一记为 `OUTPUT_RETRIEVAL_FAILED`，由 `jobAwaitsRetrieval()` 决定重开。真实供应商拒绝仍为终态。 |

对照 [FFmpeg 6.1 MOV 读取实现](https://ffmpeg.org/doxygen/6.1/mov_8c_source.html#l05260) 核对轨道默认值和分片寻址。沿用顶层长度或在界面补判都无法恢复已丢的信息。删掉分片支持会误拒完整作品。保留现有解码与取回入口，在第一次读到索引和第一次写入作业时维护约束，代价是多读分片元数据。原件与播放副本一起发布，跨项目复制先接续原件。下载开始即通知界面，校验与清理时间计入等待，导入预览和警告随同一回执到达调用方。

⑫ 复查以评审给出的两个独立切点为准。末个 `sidx` 后截断剩 120/150 包、开放 `mdat` 少末包剩 149/150 包均须拒收，两份完整对照均须通过。用 `electron/tasks/retrievalKindGate.test.ts` 和真实画布 Run 服务从受理回执走到持久化、重读、免费取回，逐项核诊断、任务号、作业状态和提交次数。2027-01-08 按同一矩阵复查，任一漏收、误拒、诊断丢失或重复付费即重开。

## REV-TRUNCATED-VIDEO-165-03 第四轮复查

⑫ 创作者跨项目复制播放副本后，目标项目要能独立读回原片和副本。复制失败时不新增文件、不广播，目标已有原片必须保留。原片可以来自项目工作区，越界路径和指向项目外的软链必须拒绝。

最早漏在 `videoImportNormalize.integration.test.ts`，只在本地导入注入失败，跨项目只测了素材目录里的成功复制。`projectAssetStore.ts` 逐个复制绕开了 `commitUpload`，事后删除无法区分复用与新建，限制目录又会拒绝 `ensurePlayableAsset` 记录的工作区原片。两份文件先暂存，再由同一提交点决定复用、回滚和通知。代价是提交前需要容纳两份快照。

2027-01-08 复查复制和发布失败、工作区自愈、路径逃逸与已有原片复用。去掉 `core.ts` 回执里的 `warning`，`mcpImportRejection.test.ts` 必须失败；谁能写、谁能用看 `asset.generated-media-decode.json`。合入后的门表是当时的记录，不再拿它比后来的代码。任一孤件、误删、越界或漏检即重开。

## REV-TRUNCATED-VIDEO-165-04 · P2-1

⑫ 创作者导入或复制视频失败后，项目应仍能使用已有原件，重试成功后能读回原件和播放副本，且只收到一次更新。

`videoImportNormalize.integration.test.ts` 的故障注入止于链接失败，漏掉了写了一部分的侧车和链接成功后构造回执失败。`commitUpload` 应在独占创建或链接成功时登记文件，原件和副本共用一次回滚。等回执返回才登记会漏件，按目标路径猜测归属可能误删旧文件。

2027-01-08 复查链接失败、播放副本 stat 报 EIO 和侧车写入报 ENOSPC。撤掉故障后核对磁盘、素材列表和广播，任一残留、误删、误报或重试失败即重开。

## 特征测试清单

⑫ 类检查挂 `electron/assets/projectAssetStore.test.ts`（三入口、认证、上传原件与警告）、`electron/tasks/retrievalKindGate.test.ts`（同任务取回，零 POST）和 `electron/assets/generatedMediaDecode.test.ts`（旧图片案）。回执断言不能证明提示可见，需另走真实窗口。2027-01-08 复查上述矩阵，任一残片发布、完整片误拒、重复提交或提示缺失即重开。
