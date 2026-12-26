# 方向检查：成片多出来的黑：填不满的黑边、片尾后面的黑画面（类根因复盘，RW）

- 日期：2026-12-26
- 触发：`src/workbench/workbenchStore.ts`、`useTimelinePlaybackClock.ts` 与九条自写登记近 14 / 30 天内反复修。
- 写的人：验收线。补丁由另一条线写，这份在真窗口走过、导出过之后写。

**这一处的全图在哪**：表外。取景从 `clipFraming.ts` 出发，去预览、转场底层、小窗、属性面板、改动说明和导出清单。播放头从 `timelineMath.ts` 出发，去标尺、键盘、撤销、存盘和两个预览。

### 0. 一句话根因

「这一段默认怎么摆」和「播放头最远到哪」没有唯一的家：每个读它的地方各取默认值，漏一处就多出一块黑。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 480×832 的竖屏片子上下各 24 像素黑边 | 没手动选过的片段一律「适应」，差 2.5% 也留边 | 默认值不看片子画幅 |
| 只修竖屏视频，横屏 832×480 和图片照样有细边（本次验收抓到） | 规则按「竖屏视频」写 | 按这次的样子写规则 |
| 图片层在预览里没拿到画幅，预览和导出不一样（本次验收抓到） | 画幅是可省的参数，漏传不报错 | 默认值不看片子画幅 |
| 填满后底边一条 1 像素黑线（本次验收抓到） | 自己用小数乘出尺寸，832 填到 1920 得 1919.99… 被截掉 | 库会算的自己算 |
| 点到片尾后面是黑画面，还提示会导出黑场 | 播放头没有上限 | 边界没有唯一的家 |
| 限到最后一帧以后，在片尾切割切出一帧碎片，最后一段吸到播放头上（本次验收抓到） | 把「画哪一帧」和「停在哪」当成一件事 | 边界没有唯一的家 |

### 2. 为什么这一类会一直出现

片段的出点是「不含」的那一帧，成片总长等于最后一个出点。拿这个数去找画面，找不到任何片段，就是黑的。改动播放头去迁就画面，编辑动作就差一帧。两件事要分开存。

体验铁律：⑫ 点了=以为的。点片尾看到最后一帧，在片尾切割什么都不该切出来。⑩ ⑪ 不适用。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 新加一个画片段的地方忘了传画幅，又出现预览填满、导出留边 | `resolveClipFraming` 的画幅改成必填，漏传时 `pnpm run typecheck` 报错 |
| 换一种来源尺寸又露一条细线 | `ffmpegFiltergraph.integration.test.ts` 用真 ffmpeg 量五种尺寸的四条边 |
| 片尾粘贴、加素材插到最后一帧前面 | `playheadDecoupling.test.tsx` 停在片尾切割，片段一段不变 |

### 4. 靶子独立性检查

补丁和它的测试是同一条线写的，两处误判（只认竖屏、限到最后一帧）测试都是绿的。所以这次另用真短剧导出，逐行量黑边：改之前 114 个抽样全有黑边，改之后只剩手动选「适应」的那一段。

### 5. 这一整块归谁（P0）

这一整块：把时间轴上的片段画成画面（取景、转场、播放头指着哪一帧），预览和导出两边一样。
归谁：导出的缩放归 FFmpeg `scale` 的 `force_original_aspect_ratio`（https://ffmpeg.org/ffmpeg-filters.html#scale-1）；默认取景归 `src/workbench/timeline/clipFraming.ts:48`，播放头范围归 `src/workbench/timeline/timelineMath.ts:20`。
我们哪里绕开了它：`electron/export/ffmpegFiltergraph.ts` 原先自己拼 `min/max(W/iw, H/ih)*scale` 的公式，本次删掉，换成 FFmpeg 自带的开关。

**成熟实现对照（必填）**

- L1 FFmpeg 6.1.1：`increase` 取 `FFMAX`、`decrease` 取 `FFMIN`，用整数 `av_rescale`，不会少一像素（https://github.com/FFmpeg/FFmpeg/blob/n6.1.1/libavfilter/scale_eval.c）。
- L2 OpenCut（MIT）：跳转限在 `[0, 片长]`，播完停在片长；画面另用「片长减一帧」取（https://github.com/OpenCut-app/OpenCut/blob/8d5d95ea60e040d7579a77031026fd60b9e0098f/apps/web/src/lib/time.ts）。和这次的分法一样。
- L3 CSS `object-fit`：预览的填满和适应就是浏览器自带的 `cover` / `contain`（https://developer.mozilla.org/docs/Web/CSS/object-fit）。

命中的自写登记，为什么现在换不了、哪天换（都在 2027-01-19 前复查）：

| 登记 | 这次动了什么 | 为什么现在不换 |
|---|---|---|
| export-encode-pipeline | 删掉自拼的缩放公式 | 解码、合成、编码已归 FFmpeg，剩下的是把时间轴翻成滤镜图 |
| export-job-lifecycle | 预览里重复的进度条删掉 | 任务要绑定提交时的项目，切项目不能串 |
| preview-media-stage | 取景多收一个画幅 | 播放器要能切换采纳产物，候选渲染器还没对过帧 |
| preview-editor-panels | 属性面板显示实际生效的填法 | 与镜头来源共用窄栏，选区和焦点要一致 |
| timeline-transitions | 转场底层拿同一份画幅 | 预览混合和成片边界帧必须一致 |
| timeline-playback-clock | 到片长才算播完，再按从头放 | 切段后要连续播放，候选引擎还没对过时 |
| timeline-edit-operations | 载入时播放头收进片子里 | OpenTimelineIO 没有 JavaScript 版，移植版裁边不守素材边界 |
| timeline-track-controls | 标尺不再为越界的播放头变长 | 候选组件的行模型还没和这份状态对齐 |
| timeline-gesture-review | 拖动时播放头不动，松手再收 | 中断不能把半次移动写进撤销 |

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在每个读的地方补判断 | 小 | 会，下一个读的地方又漏 | 预览和导出再分家 | |
| 换一种做法 | 缩放交给 FFmpeg 自带开关；画幅改成必填；播放头一个上限、画面一个换算 | 改约 40 个文件，本次做完 | 漏传画幅编译不过；尺寸不再自己算 | 老项目里没手动选过的片段会填满，最多裁 3% | 推荐 |
| 删掉 | 删掉播放头上限，只在画面上换算 | 最小 | 会，时间码仍能走到片子外面 | 用户仍看到 1:00.33 / 0:57.03 | |

### 7. 用户要权衡的核心

差 3% 以内的边直接裁掉，差得多的仍留边让人自己选；手动选过的一律不动。

## 特征测试清单（动结构前先锁住）

`clipFraming.test.ts`、`playheadDecoupling.test.tsx`、`previewPlaybackClockSync.test.tsx`、`timelineMagnet.test.tsx`、`ffmpegFiltergraph.integration.test.ts`。
