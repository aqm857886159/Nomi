# 剪辑时间线、标准化与发布交付

“片段已生成”不是“影片已完成”。使用 [edit-timeline.csv](../assets/templates/edit-timeline.csv) 把已验收候选的真实可用区间落到时间线，并保留回到剧情段、任务和 QA 的来源链。

## 从候选到时间线

每个时间线事件记录源文件、`source_in/source_out`、`timeline_in/timeline_out`、速度、画幅变换、转场、音轨、字幕/艺术字 ID、调色和来源任务。只允许使用已验收候选或明确批准的偏差；不能把整条生成结果默认全用。

保留剪辑余量，但删除坏首尾帧、提示词余波、动作重复和静止拖尾。相邻事件检查动作阶段、屏幕方向、视线、声场和信息是否重复。转场必须服务时间、空间、动作或情绪变化。

## 交付标准化

进入正式拼接前，把代理文件或最终源统一到项目交付配置：

- 分辨率、像素比例、色彩空间/传递、帧率策略和音频采样率；
- 方向元数据与真实画面一致，禁止依赖播放器自动旋转；
- 变帧率素材先决定保留时间基还是转恒定帧率；
- 画幅转换使用批准的构图，不机械中心裁切；
- 字幕、艺术字、Logo 和 UI 使用独立可编辑层；
- 对白、环境、音乐和效果保持分轨，终混后再制作发布母版。

统一编码不等于无脑把所有素材降成同一个低规格。先确定剪辑工作格式和最终发布配置，再做最少必要转换。

## 可编辑交付

除成片外，至少保留：

- 项目内相对路径或可重定位媒体清单；
- 时间线事件与素材映射；
- 字幕文本、时间码、说话人和样式 ID；
- 音频 stem、响度目标和音乐授权信息；
- 封面、标题层、横竖版本和安全区；
- 模型/任务/候选/QA 来源链，不含密钥和临时签名地址。

可按用户剪辑软件生成导入包，但先输出服务商中立的时间线清单，避免项目被单一格式锁死。

## 发布前技术门

自动检查：媒体缺失、负时长/重叠、时间线空洞、分辨率/帧率/色彩不一致、静音或削波、响度越界、黑帧、冻结帧、重复尾部、字幕越界和封面安全区。

人工检查：冷观众理解、手机观看亮度、字幕可读性、音乐起伏与对白避让、第一帧钩子、最后一拍、循环播放接缝、横竖版本构图和平台压缩后的细节。平台上传成功不代表内容通过。

从安装后的 Dramake 目录运行以下命令。需要 Python 3 和 PATH 中可用的 FFmpeg 工具 `ffprobe`。

```bash
python3 scripts/check_export.py final.mp4 --layout portrait --require-audio --srt final.srt
```

按交付要求选填参数。命令按旋转标记和像素宽高比计算显示画幅，检查音轨是否存在，并核对每条 UTF-8 SRT 字幕的起止时间是否落在视频内。失败时返回非零退出码和具体错误。音轨内容、烧录字幕和口型仍需播放确认。

可把成片的 PySceneDetect 场景 CSV 与制作时的剪辑表一起传给成片检查器。它会给出遗漏和多出的硬切时间，并允许溶解区间内的画面变化。随包示例可直接运行。

```sh
d=assets/examples/last-letter
python3 scripts/check_export.py "$d/last-letter.mp4" --scene-list "$d/scenes.csv" --edit-timeline "$d/edit-timeline.csv"
```

## 可复审的交接

安装后在 Dramake 目录中运行。示例自带已编码素材与验收记录：

```sh
d=assets/examples/edit-handoff
python3 scripts/validate_plan.py --delivery --timeline "$d/edit-timeline.csv" --jobs "$d/generation-jobs.csv" --candidates "$d/candidate-scorecard.csv"
python3 scripts/reference_frames.py sheets "$d/reference.mp4" review.jpg
python3 scripts/reference_frames.py tail "$d/reference.mp4" last.png
```

计划阶段沿用普通校验，可以填写待生成的源路径。交付模式从时间线所在目录解析本机媒体，也可用 `--media-root` 指定根目录。视频事件的 block、job、源文件必须与完成的任务一致，引用的候选必须通过 MUST-HIT 且已验收。外部对白、音乐、环境音和音效可直接引用本机音频流；引用生成任务时同样检查验收。远程输出应先归档到本机，再将两张表指向同一文件。视频和音频分别检查实际源流的时长。任务列 `output_sha256` 可选；填写验收时的 SHA-256 后，同名素材被替换也会报错。

候选表的 `accepted_ranges` 示例为 `opening=0-6;ending=30-35.75`（秒，左闭右开），时间线的 `accepted_range_id` 写 `R01:opening`。旧式 `0-6;30-35.75` 分别用 `R01:1`、`R01:2` 引用。源范围必须落在该区间，除以速度后与时间线时长一致，计算允许 1 毫秒舍入误差。

同一 `track_type` 的事件默认属于 `main`；并行层可加 `track_id` 列。主视频从零起连续覆盖。硬切填 `cut` 或留空。溶解或交叉淡化要求前镜 `transition_out`、后镜 `transition_in` 成对填写同名 `dissolve:0.5` 或 `crossfade:0.5`，且实际重叠恰好 0.5 秒；三路覆盖和完全包含的事件不会当作双镜转场。

参考图每页 12 格，默认每 2.5 秒抽取一个实际解码帧，并保留第一帧和最后一帧。短片的中间帧落在首个采样间隔内时也会保留。`--interval 1` 可加密抽样。每格显示相对首帧的时间码；同名 CSV 记录源文件、页名、格号和时间。第一页使用指定文件名，续页为 `review-002.jpg` 等。用新文件名保存不同轮次。均匀抽样会漏掉短于采样间隔的镜头，精确切点需逐帧复核。
