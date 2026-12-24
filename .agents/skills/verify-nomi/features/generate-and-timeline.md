# 出图、花钱确认卡、时间轴与预览

要真点生成的几屏：花钱确认卡、出了图的图片节点（浮条）、时间轴上的片段（右键菜单）、预览页。前三屏只在假供应商世界（`up --vendor fake-apimart`）里走得到；预览页哪个世界都能进，但要有片段才有东西播。

## Sub-features

- 花钱确认卡「开始生成」：逐项勾选（每行一个节点 +「未生成 / 已生成」）、取消、生成、右上关闭。
- 出了图的图片节点浮条：生成视频、抠图、改图 ▾、多机位与宫格 ▾、更多 ⋯、加到时间轴。
- 生成页底部时间轴（点开底部小条）：撤销 / 重做 / 分割 / 删除 / 重新生成这一镜 …… 吸附 / 缩放 / 看全片 / 更多（复制一份、按顺序排好镜头、快捷键）/ 收起；轨道：字幕 / 图片 / 视频 / 配乐。一段都没有时，正中一颗「按顺序排好 N 个镜头」。
- 片段右键菜单：分割、复制、删除等。
- 预览页：左「镜头 / 素材」、播放器（播放、上一段 / 下一段、时间、文字 ▾、音量、全屏）、顶栏布局预设 ▾、「导出 MP4 · 1080p」，右侧 Agent 面板（空态「检查时间轴 / 修剪片段 / 导出成片」）。

## How to get to it (user POV)

画布上给两个图片节点写好提示词、选好模型，⌘A 全选 →「编组」→ 组工具条「生成整组」，弹出花钱确认卡，点「生成」。出了图点节点，浮条上点「加到时间轴」。顶栏切到「预览」，时间轴上右键片段。

## Driving it with ui.mjs

```bash
node tests/ux/ui.mjs up --vendor fake-apimart --vendor-pending 1 --size 1100x720
node tests/ux/ui.mjs goto spend-confirm          # 两个图片节点编组 → 生成整组 → 停在确认卡上
node tests/ux/ui.mjs click 'css:[data-spend-confirm-action="confirm"]'
node tests/ux/ui.mjs goto canvas-result          # 选中出了图的图片节点，浮条露出
node tests/ux/ui.mjs goto timeline               # 没片段就先加一个，停在预览页
node tests/ux/ui.mjs goto timeline menu          # 再右键第一个片段
node tests/ux/ui.mjs press Escape
node tests/ux/ui.mjs goto preview
```

## Gotchas

- **单个节点自己点生成不弹确认卡**：判据只有「Agent 发起」或「一下跑 ≥2 个」（`spendConfirmationRequirement`，2026-09-25 拍板）。所以 `goto spend-confirm` 走编组 →「生成整组」；`features.json` 里 `spend.confirm`「每次要花钱之前停下来」、`canvas.generate-image`「点生成后先有确认」两句和代码不符。
- 整组选中时点组里的节点仍是选着组，节点浮条不出来；点画布空白处取消选择再点节点（`goto canvas-result` 照做；2026-12-05 在出口里按 Esc 三次都没取消掉组选择，原因没查）。
- 组框头上的「生成全部」在 1100×720 下常落在窗口外，用组工具条的「生成整组」。
- 时间轴有片段以后，生成页底部时间轴展开到约 240px 高，选中节点的生成框底栏被它盖住，缩小画布也露不出来（2026-12-05 实测）：`goto params` / `goto canvas-node` 在这之后会红。全量体检把这几屏排在时间轴之前。
- 时间轴开合是整个窗口共用的，不跟项目走：新项目里先进预览页再回生成页，时间轴是展开的。`goto canvas-result` / `goto timeline` 出图前先调 `collapseGenerationTimeline` 收起它。
- 切到预览页后时间轴要渲染一会儿，判「有没有片段」用 `timelineHasClip`（等 3 秒），不要用瞬时的 `isVisible`。
- 假供应商回固定的小 PNG / 1 秒 MP4，不回文本模型：Agent 面板、「拆成镜头」走不完。
