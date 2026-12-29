---
name: camera-previs-guide
description: "电影级运镜与 3D 灰模预演（previs）指南：覆盖景别/焦距/机位物理、48 种运镜与 137 个模板卡片目录、Seedance 2.5 提示词解剖学（prompt anatomy）、先静帧后成片 QA 循环、失败诊断阶梯与「为什么用灰模/胶囊体」设计原则（纯 Markdown，无视频/代码）。做分镜运镜、3D 盒预演或 AI 视频机位控制时按需使用。"
license: MIT
metadata:
  nomi:
    version: "1.0.0"
    label: "运镜与预演指南"
    author: "Sirio Berati"
    selectable-in-workbench: true
    tools: []
    required-providers: [text, image, video]
    library:
      kind: skill
      indexTier: search-only
      title:
        zh-CN: "运镜与灰模预演指南"
        en: "Camera Control & Previs Guide"
      summary:
        zh-CN: "纯 Markdown 运镜控制与 3D 灰模预演方法论：137 张模板目录、提示词解剖学、静帧 QA、失败阶梯与机位物理规则（不含大体积视频）。"
        en: "Pure Markdown camera-control & clay previs guide: 137-template catalog, prompt anatomy, stills-first QA, failure ladder & rig physics (no bulk media)."
      creatorSummary:
        zh-CN: "用 3D 灰模预演先定好机位与运镜，附 137 套常见运镜模板与静态画面自查方法。"
        en: "Plan camera moves with 3D clay previs, 137 camera templates, and stills-first quality checks."
      appliesTo:
        - text
        - image
        - video
      group:
        zh-CN: "导演"
        en: "Directing"
      slots: []
      source:
        url: "https://github.com/sirioberati/ai-filmmaking-camera-control-seedance-2-5/tree/602aa2348b0ae67589ce533fff571adced724811"
        revision: "602aa2348b0ae67589ce533fff571adced724811"
        author: "Sirio Berati"
        changes: "Adapted cinematic-previs SKILL.md with Nomi v3 frontmatter (indexTier: search-only); consolidated rulebook, craft docs, why/ essays, and 137-template catalog; stripped all 344 videos, 438 images, engine code, tools/ scripts, and hosted Tein API/billing docs; preserved MIT LICENSE and NOTICE.md."
        evidence:
          - "https://github.com/sirioberati/ai-filmmaking-camera-control-seedance-2-5/blob/602aa2348b0ae67589ce533fff571adced724811/skills/cinematic-previs/SKILL.md"
          - "https://github.com/sirioberati/ai-filmmaking-camera-control-seedance-2-5/blob/602aa2348b0ae67589ce533fff571adced724811/docs/prompt-anatomy.md"
          - "https://github.com/sirioberati/ai-filmmaking-camera-control-seedance-2-5/blob/602aa2348b0ae67589ce533fff571adced724811/docs/qa-prompt-and-video.md"
          - "https://github.com/sirioberati/ai-filmmaking-camera-control-seedance-2-5/blob/602aa2348b0ae67589ce533fff571adced724811/answers/E-template-catalog.md"
          - "https://github.com/sirioberati/ai-filmmaking-camera-control-seedance-2-5/blob/602aa2348b0ae67589ce533fff571adced724811/LICENSE"
      preview:
        path: assets/cover.jpg
        type: image
        provenance: upstream-output
        sourceUrl: "https://github.com/sirioberati/ai-filmmaking-camera-control-seedance-2-5/blob/602aa2348b0ae67589ce533fff571adced724811/gallery/media/ACT01-BulletTimeOrbit/looks/clay-motion-sheet.jpg"
---
# Cinematic previs

A previs here is a clay film whose figures cannot act. The camera, the blocking and the cut carry all the emotion. Every frame is checked as a still before any film is rendered.

Read these before planning anything:
- `references/previs/rulebook.md` (its seven sections are cited here as §1–§7 in order): the sourced camera and cut rulebook (shot sizes, lenses, moves, rig physics, cuts, pacing, story beats, Blender and three.js setup, AI prompt syntax).
- `references/previs/lessons.md`: what the first two films (Rootsong, Etherwake) got wrong and right, from their stills and the user's corrections.
- `references/previs/frame-qa.md`: the measured and eye checks every still must pass, and the render order.
- `references/previs/github-skills.md`: the few useful ideas from public skills on GitHub (a bounding-box framer, shot-card continuity fields, AI multi-shot and chaining rules), with their sources.

The code engine is the upstream `engine/cinematic` renderer (excluded from this knowledge-only pack; see `ATTRIBUTION.md`).

## The look (fixed unless the user changes it)

- **Blender clay render.** Matte grey and off-white materials, soft studio light, an environment with no colour.
- **Tints are for telling subjects apart.** At most one muted tint per character or hero prop, and white or near-white emissive light.
- **Static placeholder figures.** No faces that act, and no mouths or jaws. Head orientation is the figure's only look, so aim heads precisely and frame to them.
- **Picture area stays clean.** Slate, camera report and subtitles go in the letterbox bars, never over the picture.
- **24 fps with a 180° shutter**, and one aspect ratio for the whole film.

## The method

1. **Beats before shots.** Write the story as beats (setup, discovery, turn, action, release). For each beat, choose its camera meaning from rulebook §5: suspense shows the threat first, wonder pushes to a held reaction before the reveal, danger brings the camera closer, and release goes widest, stillest and longest.
2. **Shot list with numbers.** For each shot, set:
   - the size, lens in mm, and camera height and angle
   - the rig, and one named move with a start and end frame
   - the move's reason (no reason means a locked-off camera)
   - its length against the pacing table (§4)
   - the continuity it carries from the shot before, and what pulls the cut into the next

   Place each camera first with the bounding-box framer (`github-skills.md`) so the planned size is right before any tuning. Dialogue follows the triangle: master to OTS pair to clean singles to one CU at the turn, then back to a two-shot. Action opens on a geography wide and returns to it every 4–6 shots.
3. **One look still.** Render the hero in the main set as a medium shot and get the user's yes on the look before building more.
4. **Measured pass.** Run the frame-check numbers for in, middle and out of every shot (frame-qa, measured table). Fix every fail in the shot code.
5. **Stills and contact sheets.** Render in, middle and out of every shot. Build one sheet with one still per shot in story order, and one sheet with every still. Run the eye pass and fix.
6. **User approval on the one-per-shot sheet.** This is the only stop before rendering.
7. **Draft, then final.** Render a half-resolution draft for timing and cuts (Remotion `scale: 0.5`), then the full film. Check with ffprobe and sample frames at every cut.
8. **Reference package.** Every main frame clean and labelled, callouts naming each character, a one-per-shot sheet, a story-beats sheet, and `index.json` holding the camera data per frame. The user sends these on as references.

## Rules that the first films broke

- **Frame the head, not the prop.** On MS to CU, the eyes sit on the upper third and the frame never cuts at a joint.
- **Keep the OTS shoulder small.** It covers 20–33% of the frame width, and paired reverses match lens and distance.
- **Give every frame one point of interest** inside the safe area. Glow, rocks and clouds never outshine or outsize it.
- **Make inserts readable.** An insert fills the frame with the one object to read, and an action is shot from the side that shows it.
- **Give every frame one moving layer,** such as dust, wind, smoke or drifting light, because nothing else in it acts.
- **Decide the look before the build** (one still) and the framing before the film (stills). No full render without an approved sheet.

## Camera for AI video

When the previs feeds Seedance or another model, use rulebook §7. Each shot gets one named move, written with its size, angle, lens and end frame, in positive phrasing. The strongest bridge is to render the clay previs and pass it as the model's camera reference (Seedance `@video1` for camera only), or to use its stills as first and last frames, so the prompt only has to describe the look.

## Machine notes

- **Disk.** A render batch writes thousands of frames. Keep scratch on a disk with at least 3 GB free (`CAMERA_CONTROL_HOME`, default `engine/cinematic/.work`) and delete superseded renders once the new one is checked.
- **Renderer.** Upstream clay-render CLI scripts are excluded from this knowledge-only pack.
- **Where this fits.** This skill is the camera craft. In Nomi, pair this camera craft guide with Nomi's own canvas/3D-box tools and Seedance/video generation flow (no external Tein API is used).

## Consolidated Reference Index

- **Previs core rules**: [rulebook.md](references/previs/rulebook.md) · [lessons.md](references/previs/lessons.md) · [frame-qa.md](references/previs/frame-qa.md) · [github-skills.md](references/previs/github-skills.md)
- **Prompt anatomy & QA**: [prompt-anatomy.md](references/docs/prompt-anatomy.md) · [qa-prompt-and-video.md](references/docs/qa-prompt-and-video.md) · [qa-engine-side.md](references/docs/qa-engine-side.md)
- **Camera & failure craft**: [camera-language.md](references/docs/camera-language.md) · [physics-and-motion.md](references/docs/physics-and-motion.md) · [failure-ladder.md](references/docs/failure-ladder.md) · [failures-and-fixes.md](references/docs/failures-and-fixes.md) · [seedance-notes.md](references/docs/seedance-notes.md) · [known-limits.md](references/docs/known-limits.md) · [process-lessons.md](references/docs/process-lessons.md)
- **Design rationale essays**: `references/docs/why/` (capsules, limbs, motion, set coarseness, sheet order, words vs clips)
- **137-Template catalog (text-only cards)**: [E-template-catalog.md](references/catalog/E-template-catalog.md) (48 `CAM`, 36 `ANG`, 8 `ACT`, 16 `OBJ`, 10 `SC`, 6 `FAM`, 6 `PRD`, 4 `ONE`, 2 `STORY`, 1 `SHOW`)
