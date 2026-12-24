# Prompt and usage examples

## Suggested prompts

**English**

- Use Kling 4.5 Preview to create a cinematic explainer on the ancient Egyptian pyramids with narration, music, and SFX.
- Use Kling 4.5 Preview to turn my uploaded outfit photo into a natural, realistic UGC video in a modern home.
- Use Kling 4.0 Omni-Ref with my reference video to recreate the viral Chinese Celestial Palace aesthetic and keep its BGM.
- Use Kling 4.0 Omni-Ref with Girl A and Girl B from my Kling Elements to create a cohesive Japanese story music video.
- Use Kling Image 4.0 to create 3 cinematic concept stills for a claymation explainer on Odysseus's journey.

**简体中文**

- 使用可灵 4.5 Preview 生成一条写实电影风的古埃及金字塔知识科普视频，同步生成旁白、背景乐和音效。
- 使用可灵 4.5 Preview 把我的穿搭图片生成一条自然逼真的电商 UGC 视频，女主在时尚现代的家里展示服装。
- 使用可灵 4.0 全能参考，参考我提供的视频复刻爆火的中式天宫美学大片，并保留原视频的 BGM。
- 使用可灵 4.0 全能参考，调用我主体库里的两个角色制作一条日系双女主剧情 MV 视频，保持角色形象一致。
- 使用可灵图片 4.0 生成 3 张爆火中式天宫美学概念组图：云海宫阙、仙雾长阶与金殿日出。

Model availability, supported resolutions, durations, and Series Mode limits follow the parameters of the model selected in Nomi. If a requested model or setting (such as `1080p`, `4K`, `8K`, `30s`, or Series Mode) is unavailable, explain the limit and ask before changing the model or downgrading resolution rather than silently swapping settings.

## Natural-language requests

Text-to-video:

> Use Kling AI to create a 5-second, 16:9 cinematic video: outside a convenience store on a rainy night, a vintage motorcycle slowly pulls to a stop as the camera smoothly pushes in from a wide shot. Keep this turn active after submission until the result appears.

Image-to-video:

> Turn my attached image into a 5-second video. Keep the subject's identity, facial features, and clothing consistent; only let the camera slowly orbit from the left to the front. Use 720p.

Multi-shot VIDEO 3.0:

> Create a 7-second, four-shot product video: a 1.5-second wide establishing shot, a 2-second push-in on the product, a 2-second side orbit, and a 1.5-second hold on the brand detail. Enable multi-shot mode and use natural transitions between shots.

Text-to-image:

> Use Kling AI to create a 16:9 hero image for a poster: a transparent glass teapot in a minimalist white studio with soft side lighting and negative space for a headline on the right.

Immediate submission with explicit approval:

> Submit immediately without asking for confirmation again: use Kling AI to create a 5-second, 16:9, 720p single-shot video. Outside a convenience store on a rainy night, a vintage motorcycle slowly pulls to a stop.

Status check:

> Check the current status of this Kling generationId once. Do not poll repeatedly.

Motion-library browsing:

> List my saved motions with their names, IDs, and durations. Do not generate anything.

Motion control:

> Use my attached subject image with the motion named "Walking" from my library. Resolve the motion and show the supported model and final settings before submitting.

Element creation:

> Save these reference images as a reusable subject named "Blue sneaker". Show which image will be the cover and use the others as secondary views.

Element update:

> Update only the description of "Blue sneaker" to "Blue suede sneaker with white sole". Keep its cover, secondary images, and tags unchanged.

Element reuse:

> Use my "Blue sneaker" Element in a product image. Check its resource type and model compatibility first, and tell me if another source image is required.

Text-to-audio (professional mode with saved voice):

> Browse my Kling AI voice library, pick a calm female narrator voice, and prepare a professional-mode Audio 1.0 generation where she says "Welcome to today's show" over soft piano music so we can download separated stems or edit it later.

Audio edit and stem ZIP download:

> Take the completed professional audio work from that task, replace the narrator with a warm male official voice saying the same line while keeping the soft piano background, and once it finishes give me the WAV four-track ZIP download.

Personal voice creation and Omni video voice binding:

> Create a reusable personal voice named "Brand Host" from my attached 10-second voice clip, then prepare a 5-second Kling 4.0 Omni Reference video where the character in my portrait image speaks using that saved voice ID.

## Prompt construction

Prefer concrete direction in this order:

1. subject and setting
2. action or transformation
3. camera and shot structure
4. lighting and visual style
5. identity or consistency constraints
6. exclusions only when they prevent a likely failure

Avoid long lists of repeated negatives. For image-to-video, state what must
remain stable and what is allowed to move.

## User-facing submission summary

Use one compact block:

```text
Ready to submit: image-to-video · VIDEO 3.0 Turbo · 5 seconds · 720p · single shot
Action: keep the subject stable while the camera slowly orbits from the left to the front
Submission will consume Kling AI credits.
Reply "Confirm submission" to create one generation task.
```

After acceptance:

```text
The task was submitted once. Any follow-up will only query this generationId; it will not create another task.
You may end this conversation; the task will continue running on Kling AI.
```
