# 创作页（文稿）

项目里顶栏切到「创作」：左边是文稿编辑器（格式条 + 正文），右边是 Agent 面板（新项目默认展开）。

## Sub-features

- 文稿格式条：文稿切换（「未命名项目 ▾」）、加粗 / 斜体 / 删除线 / 高亮、H1–H3、引用、列表、「⋯」更多、撤销 / 重做、右上「拆成镜头」。
- 空文稿：正文占位提示 + 中间一张「拆成镜头」引导卡（没写字时「拆成镜头」是灰的）。
- 右侧 Agent 面板：空态三个快捷芯片「写脚本 / 拆分镜 / 改文稿」，底部输入框（模型芯片、推理、Skill 批准、发送）。
- 左栏：文稿 / 目录 / 素材 / 流程 / Skill / 提示词。

## How to get to it (user POV)

项目库里新建或打开一个项目，顶栏中间的阶段切换点「创作」。

## Driving it with ui.mjs

```bash
node tests/ux/ui.mjs goto creation               # 没项目就新建一个空白项目，切到「创作」；开着分镜编辑器就点「返回原稿」回文稿
node tests/ux/ui.mjs snap
node tests/ux/ui.mjs fill 'css:.ProseMirror' '雨后天台，一个人抬头看天。'
node tests/ux/ui.mjs read "document.querySelector('.ProseMirror')?.textContent"
```

## Gotchas

- 「拆成镜头」、Agent 芯片「写脚本 / 拆分镜 / 改文稿」都要文本模型回复；假 APIMart（`--vendor fake-apimart`）不回文本，这几条点了只能看到发出去，走不完。
- 1100×720 下 Agent 面板默认展开，编辑器只剩一半宽；要整宽看编辑器先 `goto agent-collapsed` 再 `goto creation`。
- 正文编辑器是 ProseMirror（`contenteditable`），`fill` 会整段替换；要逐字输入用 `press`。
