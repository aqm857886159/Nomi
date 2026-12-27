# 方向检查：只能看的文稿，助手也不能改

**这一处的全图在哪**：项目会话的整篇写在交接处表外。归属分流见 [外部写项目](2026-12-23-outside-write-single-entrance.md)，内容规则见 [编辑器](2026-12-24-editor-content-rules.md)。

### 0. 一句话根因

写作页把不认识的正文留给人看，撤掉编辑器后，会话的整篇写仍默认每篇都可改。

### 1. 归类表

| 现象 | 直接原因 | 类 |
|---|---|---|
| 待办首块是代码块，手打无效，助手却加了一句，还说可以撤销 | 基线端口直接写，模型得到成功回执，页面没有可撤的那一步 | 写入绕开内容检查 |
| 旧案 baf0708b2b，创作者离开写作页后还沿用旧光标 | 把隐藏编辑器留着的位置当成当前目标 | 用编辑器是否在场推断能做什么 |

### 2. 为什么会漏

[原设计](../../plan/2026-12-24-canvas-text-blocks.md) 第 86 行要求写作页只给看，第 238 行另准画布文字卡续写。验收分开测了只读手打和普通稿 Agent 撤销，漏了二者的交集。⑫ 点了等于以为的，证据是再次读回的字与写入结果一致。⑩⑪ 不涉及模型参数。

### 3. 可验证预测

- 只在按钮拦，外部对打开项目的整篇替换仍能覆盖原文。用真实窗口处理函数检查保存调用数应为零。
- 把没挂编辑器当只读，或把零块直接交给文档校验，普通稿跨页续写或新建空稿第一笔会失败。用下列两组测试核对。

### 4. 靶子独立性

原判据来自独立走查。实现侧对照相同文字、相同修订号的两篇稿，验序列化全文、重读、回执和保存调用。旧实现须改坏只读稿，全拦须写不进普通稿。实际键盘、剪贴板及磁盘重开另验。

### 5. 这一整块归谁（P0）

这一整块：打开项目里的文稿从哪个页面都可读，能否整篇写取决于目标正文。
归谁：`src/workbench/project/documentSessionPort.ts:67` 管整篇写，`src/workbench/common/richTextContent.ts:44` 用 TipTap 3.35.2 的扩展和 ProseMirror 校验内容（行号按 3f32e7c541）。
我们哪里绕开了它：`src/workbench/project/documentSessionPort.ts:77` 核过目标、位置和修订就调用写口。没有编辑器也有写口，单靠编辑器拒写管不到它。

沿用 12 月 24 日设计卡 §0 的取证。L1 [TipTap](https://tiptap.dev/docs/guides/invalid-schema) 收到内容错误就停止更新并告知用户。L2 / L3 [tldraw](https://github.com/tldraw/tldraw/blob/main/packages/tldraw/src/lib/utils/text/richText.ts) 编辑、显示和读字用一份扩展，[ComfyUI](https://github.com/Comfy-Org/ComfyUI_frontend/blob/main/src/renderer/extensions/vueNodes/widgets/composables/markdownEditor.ts) 的节点可只读显示。沿用同一套规则，让用户看、复制、更新后再改。

自写登记 `rich-text-content-rules` 已用库做校验。零块旧稿进编辑器先补空段，写作页和文字卡的整篇写权限不同，这些约定由 Nomi 定。待 TipTap 提供无实例、含位置和前提校验的写入接口时按登记复查替换。

### 6. 三条路

| 路 | 做法和代价 | 结论 |
|---|---|---|
| 接入现成方案 | 共用编辑器的空稿处理与 schema 校验，基线整篇写多解析一次目标正文。沿失败链传更新提示，保留读、位置和过期语义 | 选，追加与替换同一入口 |
| 沿原方向修 | 只改助手的成功说明，正文仍会变化 | 不选 |
| 删掉 | 移除基线整篇写，普通稿也得先开写作页 | 不选 |

### 7. 用户要权衡的核心

只能看的稿要更新后才能改。能编辑的稿仍可从画布续写。无需迁移。

## 特征测试清单

- `electron/capabilityCore/documentWriteTransportAdapters.selection.test.ts` 的 whole-script format protection，另有旧选区和光标用例。
- `src/workbench/capability/capabilityApplyHandler.documentWrite.test.ts` 的新建空稿追加和替换。
- `src/workbench/generationCanvas/nodes/render/TextDocumentNode.browser.test.ts` 已有键入和鼠标选择用例，真窗另验。

## 点名、输入有效性与旧文稿

助手要改哪篇、这篇能否修改、改写内容是否有效，是三个独立判断。磁盘网关沿用 documentSurface.locate 定位。用户或调用方给出文稿编号后，读取和写入找不到该篇都返回 document_not_found。没有给编号时保留当前篇及旧项目首篇回退。这个改动没有把编辑器的 schema 检查搬到磁盘网关。

write_script 的分段数组只在所有项都是文字时拼接。混合输入保留给原校验拒绝，避免删掉其中一部分后继续写。选段改写的 Markdown 没产生正文块时，编辑器在替换前退出，调用方收到输入无效的反馈。普通标题、列表和段内加粗仍走同一个编辑器事务。

跨传输读写与选段拒绝见 documentWriteTransportAdapters.selection.test.ts 和 mcpSemanticOperationMatrix.test.ts。正文能改时用 WorkbenchEditor.browser.test.ts 在隔离项目里核落盘、重开及一步撤销。
