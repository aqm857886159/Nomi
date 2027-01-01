> Nomi 说明：整理自 [Google Cloud 视频生成提示词指南](https://docs.cloud.google.com/gemini/platform/models/video/video-gen-prompt-guide)（CC BY 4.0，许可证全文见 `LICENSE.txt`），完整指南正文存放在 `references/official-guide.md`。安全过滤、时长、画幅、原生音频与负面提示支持范围以你在 Nomi 中所选 Veo 模型为准。

# Google Veo 官方视频提示词指南

用模块化的影视要素搭出清晰直接的镜头描述；完整词汇表与示例可查阅 `references/official-guide.md`。

## 核心九要素

围绕一个聚焦的场景，挑最影响画面的要素组合起来：

1. **主体（Subject）** — 具体写出是谁或什么物体，避开含糊泛指的名词。
2. **动作（Action）** — 写出看得见的物理运动或面部表情变化。
3. **场景与环境（Scene / Context）** — 地点、背景陈设、天气和关键道具。
4. **机位角度与运镜（Camera angles & movements）** — 景别、仰拍/俯拍/平视角度，以及推轨、摇镜、跟拍或固定机位。
5. **镜头与光学效果（Lens & optical effects）** — 浅景深、焦点转换、广角、长焦或变形宽银幕光学特征。
6. **视觉风格与氛围（Visual style & aesthetics）** — 布光方式、影调情绪、艺术风格和空气感。
7. **时间节奏（Temporal elements）** — 节奏快慢、升格慢动作、延时或聚焦单个简洁瞬间。
8. **原生音频（Audio）** — 环境底噪、动作音效与人物对白（写对白时避免给台词加引号，改用冒号引出，减少模型误把台词印成画面字幕）。
9. **负面提示（Negative prompts）** — 用中性词语单独列出不想要的元素，不要在主提示词里堆砌「不要……、没有……」。

## 完整参考文档

`references/official-guide.md` 收录了 Google 官方全 18 节完整对照表与示例（安全过滤、提示词结构、主体、动作、场景、机位角度、运镜、光学效果、视觉风格、时间要素、音频、影视专业术语与负面提示）。
