# 类根因复盘：网页素材换成了本机那份，时长和小图没跟着换

代码按 `1f7764ee98` 读，没有开应用窗口。「验收」是第 2 次独立验收的结果，「真窗」是写这条改动的人在应用窗口里量的，「推断」是读代码得出、没跑过。
**这是第几次**：同一类第 2 次验收没过。第 1 次没过的四处写在 `docs/fixes/2026-12-23-remote-media-export-direction-check.md` 第 8 节，根和这次的甲相同。下一次是第 3 次验收，再不过就不在这条上接着补。

**这一处的全图在哪**：`docs/engineering/seams.json` 的 `result-to-project`（生成结果 → 项目），原来没有图，这页补上，进仓时登记。全图：网页链接 → 主进程下载成项目里的文件，交回一张回执（`electron/assets/projectAssetSavedLinks.ts:39` 认得回来）→ 两个去处：节点就地改地址并存盘（`src/workbench/generationCanvas/resultMediaBackfillBridge.ts:119`）；时间轴片段盘上不改，读的时候查内存表（`src/workbench/timeline/timelinePlaybackUrl.ts:31`）→ 播放、小图、时长、四个导出入口。

### 0. 一句话根因

两个根，分开说。
- **甲（素材）**：素材存好时只交出一个新地址。它多长、小图是哪张，靠界面上只来一次的事件各记各的，记漏了没人再问，读的人就拿默认秒数和旧小图往下走。
- **乙（Agent 点停，和素材无关）**：取消信号是带方法的对象，过窗口隔离层只剩空壳；测试里的假桥原样递过去，把错的写成了正确答案。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 重开后导出说链接失效；预览又取整条；两处说法不一；第一次切预览全黑（90aff3ba98 已修） | 信了内存里的表、页面探到的表象、只来一次的报错事件 | 甲 |
| 首次打开，网页配乐 8 次里 7 次停在 00:00（验收） | 时长只有播放器的一次性事件会写（`src/workbench/generationCanvas/nodes/render/AudioStripNode.tsx:274`）。本机文件几毫秒读完，播放器 300 多毫秒后才放进页面，React 不给还没放进页面的元素派发事件，这一次就丢了（真窗，4 次 4 次） | 甲 |
| 「镜头」分类里的配乐进时间轴，成了 3 秒的图片段（真窗） | 只看节点分类猜类型，结果自己写着是声音却不认（`src/workbench/generationCanvas/model/buildClipFromGenerationNode.ts:49-57`） | 甲 |
| 存好以后，老片段在剪辑节点等四处的小图仍是网页链接（推断；0.23 及更早留下的图片片段才有） | 换地址时不换小图（`src/workbench/timeline/timelinePlaybackUrl.ts:45`） | 甲 |
| Agent 导出每次都失败 | 调了空壳上没有的方法（`src/workbench/timeline/agent/exportToolCall.ts:198`） | 乙 |

### 2. 为什么这一类会一直出现

- **同一个坑第二次踩。** 第 1 次没过的第四处，也是「事件来的时候播放器还没放进页面」。那次只补了报错事件，没把同样只听一次的地方找全，这次换成量时长的事件又漏了。
- **回执里有的，写回时丢了。** 声音的回执根本不带时长（`electron/assets/assetPreview.ts:151-152`）；视频带了，写回时用的却是旧结果里的（`src/workbench/generationCanvas/resultMediaBackfillBridge.ts:129`）。Agent 和制作流程落下的视频，结果里也没有时长（`electron/capabilityCore/generationOutputMaterializer.ts:295-300`，推断）。
- **「多长」有三个名字。** `result.durationSeconds`、`meta.videoDuration`、`meta.durationSec`。其中 `meta.videoDuration` 还兼着「要生成几秒」（`src/workbench/generationCanvas/nodes/controls/parameterControlModel.ts:591`），不能当真实长度。
- **不知道多长时不去量，各填各的。** 时间轴填 5 秒，剪辑节点填 6 秒（`src/workbench/generationCanvas/nodes/clipNodeDrop.ts:32`），字幕填 5 秒（`src/workbench/generationCanvas/nodes/render/AudioStripNode.tsx:99`）。
- **类型守得高了一层。** 「素材都在本机」只要求到 `src/workbench/export/exportApi.ts:48`，拼清单的 `src/workbench/export/renderManifest.ts:32` 仍收普通时间轴，新入口绕得过去。

| 铁律 | 类根因要回答的问题 | 证据 |
|---|---|---|
| ⑩ 说的=摆的 | 破了。界面写的秒数要等于文件的真实长度 | 15 秒的配乐显示 00:00（验收） |
| ⑪ 能选到 | 不适用，这里没有可选参数 | 无 |
| ⑫ 点了=以为的 | 破了。对 Agent 说导出，以为会出片 | 六条通道里四条传的是信号对象（`electron/surfacePortPreloadBridge.ts:355`、`:418`、`:475`、`:560`） |

### 3. 不改结构的话，接下来会冒出什么

| 预测（都是推断） | 怎么验证 |
|---|---|
| 轴上 15 秒的配乐，节点重新生成一次就变成 5 秒，还拉不长 | 用替身重新生成，看轴上那段 |
| Agent 生成的视频放进剪辑节点一律 6 秒 | 用替身让 Agent 生成一条 9 秒的，放进剪辑节点 |
| 下一个导出入口直接拿原时间轴去拼清单，编译不报错，成片又没声音 | 新写一个入口，不先存素材直接调 `buildRenderManifestRequest`，类型检查照样过 |

### 4. 靶子独立性检查

- 尺子漏了入口。第一页复盘开头就写了四个导出入口，走查和第 2 次验收单却只走了剪辑页的导出钮；剪辑节点、Agent、制作流程没有一行。Agent 那条是写的人自己发现的。
- 假桥是错靶子：`electron/surfacePortPreloadBridge.test.ts:215`、`:269` 要求收到信号对象，修对了反而会红。先改这两处。

**哪一步本该拦住**：验收单，这是写得出「每个入口各一行」的最早一步。守它的 `scripts/check-dispatch-brief.mjs:128` 只问改不改别人的函数，写一句「不改」就放行，从不问入口有几个、清单盖了几个。
**改哪一步**：验收单加一格「入口：<主人的函数名，连同包着它的函数>」。脚本用现成的 `scripts/door-map.mjs` 数出调用它们的文件，清单表格里逐个要有一行，或写「不验：理由」，否则判红。
- 旧案能拦：用数出来的四个文件去对第 2 次验收单，判红（用一段试算脚本跑过）。照意思对，漏的是三个。
- 正例不误伤：第 3 次的清单四个都有，放行；抽掉 Agent 那一行，变红（跑过）。没有代码主人的验收写「入口：无，理由」，放行（还没实现，推断）。
- 乙那一侧：假桥先按隔离层的规矩复制，再交出去，收到带方法的对象就红。
- 预测和量具：之后的验收单里，交付后又冒出「漏了一个入口」的次数为 0；同时数被这一格拦下几份。复查日 2027-01-06，没达到就改成由脚本直接生成清单的行。

### 5. 这一整块归谁（P0）

这一整块：一份网页素材存进项目以后，「它是哪个文件、多长、小图是哪张」这一张回执，以及谁都从它读。
归谁：我们唯一的主人。存只走 `src/workbench/generationCanvas/runner/resultAssetLocalization.ts:80`（`saveRemoteMedia`），回执变成画布字段只走 `electron/shared/canvas/canvasMediaPreview.ts:41`，片段读只走 `src/workbench/timeline/timelinePlaybackUrl.ts:31`，导出只走 `src/workbench/export/timelineMedia.ts:46`。取消归 Electron 的隔离层，规矩是对象只复制值、不带方法，函数可以过：https://www.electronjs.org/docs/latest/api/context-bridge
我们哪里绕开了它：时长由播放器写（`src/workbench/generationCanvas/nodes/render/AudioStripNode.tsx:274`、`:510`）；声音的时长在 `electron/shared/canvas/canvasMediaPreview.ts:46` 和 `src/workbench/generationCanvas/runner/catalogTaskResultParse.ts:142` 被丢掉；小图直接读片段上抄的那份（`src/workbench/generationCanvas/nodes/ClipNodePreview.tsx:87`、`:97`）；四条写把信号对象直接递过桥。

**成熟实现对照**
- [OpenTimelineIO](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/main/src/opentimelineio/mediaReference.h)：素材有多长（`available_range`）记在素材引用上，和地址放在一起，不记在播放器或片段上。借这个做法。
- [Remotion](https://github.com/remotion-dev/remotion/blob/20c46b42a7684efdbbc717c7fd503e4c457259d6/packages/renderer/src/assets/download-and-map-assets-to-file.ts)：出片前把远程素材下载成文件，后面只认文件。存的这一段已经照它做了。
- 自写的理由是领域约束：同一份素材同时挂在节点、旧版本和片段上，要写回我们自己的项目格式。量时长仍用在装的 ffprobe。

### 6. 三条路对比表 + 推荐

行数都是估的。

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 播放器放进页面时补读一次时长；四处小图各自去查表；Agent 导出单独绕开 | 约 +60 行，旧路一条不删 | **会。** 重新生成变 5 秒、剪辑节点的 6 秒、下一处新读者都还在 | 第 3 次验收又从别的格子冒出来 | |
| 换一种做法 | 存好时交出整张回执，谁都从它读，共四件，见下 | 产品代码约 +130/−90 行 | 时长和小图不会：只剩一个字段、一张表。新导出入口靠下面补的第 5 件挡住 | 老项目的配乐要在打开时补一次时长 | **推荐** |
| 删掉 | 只删片段上抄的小图，画面一律从素材现取；盘上旧字段留着不读，老用户不受影响 | 约 −30 行；视频小图每次要现抽，开项目变慢 | 小图不会，时长照旧 | 只解决四分之一 | |

**四件，在同一条分支上做**：
1. 图片、视频、声音的回执都带时长，经 `canvasPreviewFieldsFromReceipt` 写进 `result.durationSeconds`。打开时的补存也收声音，老项目由此补上。
2. 时长只认这一个字段，类型先认结果自己写的。查过产品里写这个字段的地方，都是量出来的，不会被「要生成几秒」占住。放进时间轴或剪辑节点时还不知道，就当场量；文件打不开，才剩一处默认值。
3. `useSavedLinks` 存整张回执，换地址时小图一起换。
4. 六条通道的取消都改成订阅函数，假桥按隔离层的规矩复制。

**删掉的旧路**：播放器写时长的两处、剪辑节点的 6 秒和字幕的 5 秒、小图不换的旁路、四条传信号对象的写法。

**全表里另有几格不在四件里**，建议同一次做前三样，都是几行：
- 第 5 件：`src/workbench/export/renderManifest.ts:32` 改收 `LocalTimeline`，漏存素材的入口编译不过；它现在只有一处在调。
- 拿片段地址认素材的地方先换地址再比（`src/workbench/timeline/agent/mediaToolCall.ts:353`、`electron/video/transcriptCache.ts:171`、`src/workbench/assets/projectLivenessContent.ts:74`）。最后一处不改，删素材时恰好切了项目，正在用的那份可能进回收站（推断，窗口很窄）。
- 主进程截帧、转写前先问这条链接存过没有（`electron/video/extractVideoFrame.ts:69`、`electron/localSpeech/localSpeechTaskBridge.ts:75`）。
- 另外两处是旧毛病，单独定：节点旧版本自己的链接、白板里抄下的链接，都没人去存。

**接着怎么走**：在这条分支上做完再整条合，不先合一半。现在的分支头会让 Agent 导出每次失败；而没有这条改动的基线上，4 秒的片子会导出成 5.46 秒、没有声音，却说「已导出」（验收）。已发布的 0.25.1 没有单独量，走的是同一条录屏退路（推断），晚一天就多一天坏片子。

**已知的剩余**：已经按 5 秒、6 秒放进时间轴的片段不会自己变长，要删掉重拖。不自动改，免得动了创作者剪好的片子。

### 7. 用户要权衡的核心

做法上不用用户选：多写约 40 行，换来素材的长度和小图只有一处说了算。要用户定的只有一件，合入以后要不要为它单独发一次补丁版。

## 特征测试清单（动结构前先锁住）

- 已钉住：`src/workbench/export/timelineMedia.test.ts`（存不下来不出片）；`electron/assets/savedLinkReuse.test.ts`（存过的认得回来）；`src/workbench/timeline/timelinePlaybackUrl.test.ts`（片段放哪个地址）；`src/workbench/generationCanvas/resultMediaBackfillBridge.test.ts`（写回节点）；`tests/ux/export-web-media.walk.mjs`（剪辑页导出）。
- 要先改对：`electron/surfacePortPreloadBridge.test.ts` 的两处断言。
- 没钉住，随四件补：声音回执带时长；把播放器的 `loadedmetadata` 整个拦掉，配乐时长仍然对；配乐拖进时间轴（两种分类）和重新生成后的长度；小图跟着换；剪辑节点、Agent、制作流程三个入口的导出。

## 做完以后（同一条分支，照「换一种做法」落的地）

- 四件和建议同做的三样都做了；生产代码增减基本相抵（+301/−300，不含测试）。
- 直接原因在真窗里又量过：首开 5 次，4 次停在 00:00（更早一轮是 4 次 4 次）。停住的那几次，文件读得到（本机地址回 200，播放器 `error` 为空、`readyState` 4、`duration` 15），只是 `loadedmetadata` 在播放器放进页面前约 300 毫秒就触发了。
- 三处改坏都会红：取消信号换回旧写法 17 条；声音回执不带时长 6 条；`renderManifest.ts` 改回收普通时间轴，类型检查红。
- 老项目里那段被放成图片的配乐，真窗里再导出时点名点错了：说的是 0:00 那段好的配乐，不是 0:04 那段放错的。原因是同一个地址的两段被算成一份素材，归了先出现的那种类型。现在一处当声音、一处当图片各算各的（`src/workbench/timeline/kernel/timelineReading.ts` 的 `assetIdOf`），点名点到真读不出来的那段。
- 配乐还没存完就拖进时间轴，仍按默认 5 秒落轨：现量那一步在「Agent 摆片段」那条分支里已经改好，这里不写第二份。
- 和时间轴新样子合到一起时又坏过一处：这里给量长度去掉了跨域许可，旁边问「有没有声音」走同一个函数，许可也跟着没了；没有许可，浏览器连项目里自己存的那份都不让看声轨（真窗口量过，网页链接反而看得到），所以本机的长视频明明有声音，却画成了没有。两边改的不是同一行，合并不报冲突；单测拿替身顶掉了浏览器那一步，也看不出来，是真窗口走查抓到的。现在许可跟着「读什么」走：量长度不带，问声音才带；问不出来单独画，不当成没有。`src/media/videoDurationProbe.test.ts` 的假视频照浏览器的规矩来，两边谁再动许可都会红。

### 碰到的五处自写登记，这次为什么不换成现成的

五处改的都是「读哪个字段」「哪两段算同一份」，各 1 到 6 行，没有加新能力；换现成库解决不了「换了地址、时长和小图没跟着换」。

| 登记条目 | 这次改了什么 | 现在换不了的理由 | 哪天换 |
|---|---|---|---|
| `timeline-track-controls` | 片段的地址和小图改从 `playableClip` 取 | 画布和剪辑页共用一条轨，候选组件（react-timeline-editor、OpenCut）还没对齐这份状态 | 2027-01-19 复查：用受控轨道回放跨面拖放和撤销 |
| `timeline-media-read` | 认素材时先换成存过的地址再比 | 量时长、波形已经用 ffprobe / ffmpeg；自写的只是「只许读本项目素材」这层授权 | 2027-01-19 复查：把媒体读取拆出来 |
| `export-render-manifest` | 入参只收素材都在本机的时间轴 | OpenTimelineIO、MLT 的清单不区分同一节点的几版产物，往返没验证过 | 2027-01-19 复查：核对多版本资产和转场往返 |
| `video-transcript-asset-cache` | 找「时间轴在用哪份素材」时也认原来的网页链接 | 落盘和路径校验已经用现有的；自写的是失效规则和按项目帧率换算 | 派生分析结果统一进工程清单索引时合进去 |
| `timeline-edit-operations` | 哪两段算同一份素材：地址之外再看拿它当什么用 | 轨道和操作照 OpenTimelineIO，官方没有 JavaScript 版，npm 移植版裁边不守素材边界；这处认的是我们自己的「同一节点几版产物」，没碰编辑操作 | 2027-01-19 复查：拿 timeline-ts 当尺子，同一组操作逐帧比对 |
