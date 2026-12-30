---
name: creation-edit
description: "Direct creation-area document editing: read current content, append or replace text, and maintain the shot-list format."
metadata:
  nomi:
    selectable-in-workbench: true
    version: 1.0.0
    tools:
      - read_script
      - write_script
    required-providers:
      - text
    library:
      kind: skill
      indexTier: resident
      title:
        zh-CN: 文稿编辑
        en: Document editing
      summary:
        zh-CN: 读取当前文稿，追加或改写内容，并保留分镜列表格式。
        en: Read, append and revise the current creation document.
      creatorSummary:
        zh-CN: "读取并改写当前创作文稿，同时保留原有的分镜与脚本格式。"
        en: "Read and revise your current document while keeping its script and shot formatting intact."
      appliesTo:
      - text
      group:
        zh-CN: 创作流程
        en: Workflow
      slots: []
      source:
        url: https://github.com/aqm857886159/Nomi/blob/7a072f12d4e35d1bf341403d942e5c0c702e6c7b/skills/creation-edit/SKILL.md
        revision: 7a072f12d4e35d1bf341403d942e5c0c702e6c7b
        author: Nomi contributors
        changes: Nomi adds library presentation metadata and documents the supported write_script positions and selection recovery.
        evidence:
        - https://github.com/aqm857886159/Nomi/blob/7a072f12d4e35d1bf341403d942e5c0c702e6c7b/skills/creation-edit/SKILL.md
      preview:
        path: assets/cover.png
        type: image
        provenance: illustration
license: AGPL-3.0-only
---

# Creation Edit

## 用途
对创作区文档进行读取、追加或替换操作。

## 工具
`read_script`, `write_script`

## 流程

1. **读取文档**。调用 `read_script` 读取全文。改写选区前用 `scope: "selection"` 读取选中文字。

2. **确定写入位置**。
   - 在文末续写用 `where: "end"`，在光标处插入用 `where: "cursor"`。
   - 改写选中文字用 `where: "selection"`。如果用户要改写全文，请用户先在创作页选中全文。
   - 选区不可用时停止写入，请用户在创作页选中目标文字后重新发送请求。不要自行换位置。

3. **调用写入**。调用 `write_script`，传入 `where` 和 `content`。正文中不要混入操作说明。

4. **分镜描述格式**（当内容为分镜时）：
   ```
   镜头 {N}｜{景别}｜{时长}s
   {画面描述，一句话，含主体/动作/场景}
   ```

## 注意事项

- 必须先读取再写入，禁止盲目覆盖。
- `content` 只放正文，不加使用说明或标注。
- 不确定写入位置时，先向用户确认，不要猜测。

## 示例

- **Append shot list**：Read the document, then append a formatted shot list to the end.
