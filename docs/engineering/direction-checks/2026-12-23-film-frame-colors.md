# Direction Check · 时间轴画面配色

## 目标与证据

创作者在浅色、深色界面检查同一条时间轴时，导出后应认得同一张画面。按 #1924 评论 7956383236 验收。横片放入竖画幅要保留有色素材和黑边，真实空档要有黑底及可读提示，淡黑中点要全黑，字幕要与已有成片的浅底深字及描边同色。全黑输出和不渲染都不合格。

修前用 Chromium 挂载 TimelinePreview，9:16 画幅下切中英文和亮暗主题。浅色留边白，深色字幕底变暗、字变亮；drawTimelineFrame 仍为白底、浅色字幕。淡黑中点在这组静帧上已经是黑色，外层黑幕掩住了内部主题色。独立的 ClipNodePreview 另用 ink 作视口和空档，没有字幕层。生成页 TimelineMiniPreview 复用转场层，普通画面和间隙单独绘制，也接同一色板。

## 原决定和取舍

timelineWebmExport 原注释要求三端统一白底，假设 paper 永远是纯白。textOverlayCanvas 已有成片字幕色值，单图 FFmpeg pad 已用黑色。沿用主题会让同一工程随界面变化，逐处写黑会留下独立覆盖入口，删除空档提示会丢失编辑反馈。采用主进程和渲染器都可读的 filmFrame，删除多余的画布底层和 WebM 颜色选项。FFmpeg 保留原有 RGB 淡黑算法，零亮度自然为黑。没有增加解码器、逐帧分配或依赖。

老项目重新导出时，留边会从白变黑。已有文件和项目数据不变。空项目继续用主题色，空档提示白字只在编辑器可见。节点只改独立视口的着色，保留外壳与错误提示。

## 系统改进和复查

最早漏在合成设计。原有 textLayout 统一了几何，没统一颜色。previewPlaybackClockSync 还断言转场必须有 paper 类，#2193 的逐帧身份测试按白底识别空档。改为共享配色并把旧测试改成读实际底色和解码后的黑底，保留逐帧比对与素材亮度区分。

2027-01-19 复查 filmFrameColors.test 和 ffmpegFiltergraph.integration.test。预测每个绘制点回退到主题色或白底都会失败，真实空档能通过，相邻片段之间任何一帧意外露底仍会失败。用同一组横片、间隙、转场、字幕重查双主题。任一不符重开，检查是新增绘制入口还是合成顺序变化。

## 5. 画面合成的归属

- 这一整块：预览舞台、转场图层、字幕栅格和导出底板上由 Nomi 指定的颜色。
- 归谁：浏览器 CSS 和 Canvas 负责绘制，FFmpeg 负责合成与压片。影片配色归 electron/shared/filmFrameColors.ts:2，时间轴帧归属仍由 electron/export/ffmpegGraphPrimitives.ts:74 决定。
- 我们哪里绕开了它：timeline-track-controls 的小窗、preview-media-stage 的主舞台、timeline-transitions 的停帧各取界面主题，timeline-text-overlay 与 export-encode-pipeline 在离屏绘制和命令中各自写值。

## 6. 接入现成方案

沿用已有 CSS、Canvas 和 FFmpeg 的绘制能力，原生颜色名 black 可直接跨三端传递。编解码库无法决定 Nomi 旧项目应沿用哪种字幕色，也无法替编辑器区分空项目与时间轴空档。删掉重复取色后只留这些产品决定。2027-01-19 随上述登记复查，若预览和编码已能共用同一合成器，就删除各端独立上色步骤。
