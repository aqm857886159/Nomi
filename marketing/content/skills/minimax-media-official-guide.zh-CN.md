> Nomi 说明：清晰度、时长、参考数量与音频格式以你在 Nomi 中所选 MiniMax 模型的参数为准。本包仅包含提示词方法论（不含 MiniMax 命令行脚本或 API 接口配置）。

# MiniMax 媒体官方提示词指南

撰写 **MiniMax** 视频（海螺 Hailuo / H3）、图像（`MiniMax-H3-Image`）、GIF 动图循环与音乐（`MiniMax-Music-3` / `music-2.5+`）提示词时，照这份官方规则来写。

## 1. 视频提示词与方括号运镜指令

在提示词里直接插入英文方括号运镜指令即可控制机位运动（模型认英文原词，直接复制使用）：

- 横移：`[Truck left]`（左移）、`[Truck right]`（右移）
- 推拉：`[Push in]`（推进）、`[Pull out]`（拉远）、`[Zoom in]`（变焦拉近）、`[Zoom out]`（变焦拉远）
- 摇镜与俯仰：`[Pan left]`（左摇）、`[Pan right]`（右摇）、`[Tilt up]`（上仰）、`[Tilt down]`（下俯）
- 升降：`[Pedestal up]`（升镜）、`[Pedestal down]`（降镜）
- 固定与跟随：`[Static shot]`（固定机位）、`[Tracking shot]`（跟拍）、`[Shake]`（手持微晃）

使用要点：
- 具体描写场景、主体、光线与情绪（海螺模型单条上限约 2,000 字符）。
- 做循环背景或需要稳定构图的镜头时，优先写 `[Static shot]`。
- 完整指令对照与各型号上限见 `references/minimax-video-guide.md`。

## 2. 图像提示词（`MiniMax-H3-Image`）

- 明确写清构图（比如预留给后期贴字的留白区域）、光线方向、风格修饰与景深。
- **不要让画面里凭空出现多余文字。**
- 多图编辑时用 `Picture 1`、`Picture 2` 等顺序指代参考图，支持人物身份、物体与服装迁移（上游支持 1–16 张参考图）。
- 尺寸写法二选一：要么用「画幅比例 + 清晰度档位（`1K` / `2K` / `4K`）」，要么直接写精确像素 `WxH`，不要混着写。
- 详见 `references/minimax-image-guide.md` 与 `references/asset-prompt-guide.md`。

## 3. 音乐与音频提示词

- 用逗号串联六层描述：**曲风（Genre）、情绪（Mood）、使用场景（Scenario）、配器（Instrumentation）、人声类型（Vocal type）、速度（Tempo）**。
- 歌词段落用方括号标签分段：`[Intro]`、`[Verse]`、`[Pre-Chorus]`、`[Chorus]`、`[Bridge]`、`[Solo]`、`[Outro]`。
- 和声与演唱提示用英文圆括号写在行内，例如 `(Ooh)`、`(Whispered)`、`(Fade out...)`。
- 做纯配乐（BGM）时，明确写明纯器乐 / 无人声（instrumental / no vocals）。
- 详见 `references/minimax-music-guide.md` 与 `references/minimax-music-prompt-guide.md`。

## 参考资料库

| 文件 | 覆盖范围 |
| --- | --- |
| `references/minimax-video-guide.md` | 海螺各模型规格与 15 种方括号运镜指令 |
| `references/minimax-image-guide.md` | `MiniMax-H3-Image` 尺寸、画幅与多图编辑规范 |
| `references/asset-prompt-guide.md` | 图/视/音通用提示词原则与快捷预设 |
| `references/minimax-music-guide.md` | 音乐风格词、歌曲结构标签与歌词示例 |
| `references/minimax-music-prompt-guide.md` | `minimax-music-gen` 扩展写作指南 |
| `references/gif-image-prompt-template.txt` | 贴纸 / GIF 底图提示词模板 |
| `references/gif-video-prompt-template.txt` | 贴纸 / GIF 循环视频提示词模板 |
