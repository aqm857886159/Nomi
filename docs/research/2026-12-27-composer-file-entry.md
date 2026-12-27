# 助手收文件，正文和附件各走一次

创作者往助手放一张图，想得到一份引用。复制 Word 段落时则只想继续写文字。文件选择、粘贴和拖放最终必须使用同一套导入规则。

## 框架对照

表中旧行号对应 dcc949841e。下文的 WB 指 src/workbench。外部代码按锁定的 Mantine 8.3.18、Tiptap 3.35.2 和 ProseMirror View 1.44.4 对照。

| 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
|---|---|---|---|
| [Mantine FileButton](https://mantine.dev/core/file-button/) 控制隐藏输入、选择、单选与多选、resetRef，已装 @mantine/core/esm/components/FileButton/FileButton.mjs:25–74 | WB/assets/AssetReferenceButton.tsx 的文件入口把按钮交给 FileButton。选完重置，同一个文件能再次选 | 旧 WB/ai/ProjectAgentResidentShell.tsx:564、WB/assets/AssetMentionSuggestionList.tsx:85–90 各挂一个隐藏输入，WB/ai/composer/useComposerAttachments.ts:262–265 自行读值和复位。去掉三处 | 旧 WB/ai/composer/useComposerAttachments.ts:22–23 自列后缀，承诺了不收的 .doc。选择器改用 electron/shared/contracts/mediaImportPolicy.ts:212，文件种类与主进程共用 |
| [React 捕获事件](https://react.dev/reference/react-dom/components/common#common-props) 和 [DataTransfer.files](https://developer.mozilla.org/en-US/docs/Web/API/DataTransfer/files) 在用户动作中给出文件 | WB/ai/composer/useComposerAttachments.ts 在输入框粘贴和整面板拖放的捕获阶段接文件。WB/assets/assetLibraryLocalImport.ts 保留素材库路径语义 | 旧 WB/ai/composer/useComposerAttachments.ts:275–292 和 WB/assets/assetLibraryLocalImport.ts:106–123 各判断 Files、复制光标、进入子节点和离开。复用同一份事件处理 | 旧 WB/ai/ProjectAgentResidentShell.tsx:551 接冒泡，正文已先插入拖放的文字。捕获阶段只在有文件时阻止默认插入，纯文字继续交给编辑器 |
| [Tiptap FileHandler](https://github.com/ueberdosis/tiptap/blob/v3.35.2/packages/extension-file-handler/src/FileHandlePlugin.ts#L16-L86) 在正文收文件。[ProseMirror](https://github.com/ProseMirror/prosemirror-view/blob/1.44.4/src/input.ts#L53-L66) 尊重已处理的事件 | WB/assets/PromptEditor.tsx:166–197 的 Tiptap 继续处理纯文字、富文本与项目内行内引用 | WB/ai/composer/useComposerAttachments.ts:267–273 仅在文件、纯文、HTML 同在时把整段交给编辑器。加号、拖放和附件粘贴同走 addFiles | FileHandler:61–80 只向回调提供文件和 HTML，不带 plain。开启 consumePasteEvent 也不能区分 Office 段落和剪贴板图片。扩展不覆盖正文外区域，因此不叠第二个接收器 |

另取 3.35.3 发布包核对 FileHandlePlugin.ts，与 3.35.2 的 SHA-256 均为 5879075e99e33ced488ec34379ac4cb6f2908545df8f2e805bc93c0557f7b340，补丁版本仍然只传 HTML。

## 按入口核对

- 工具与生命周期。FileButton 的 multiple、accept、onChange 和 resetRef 分别对应选择数量、可选类型、回传和清空。助手多选，分镜引用一次换一份。useFileDialog 会把最近一次选择放在 hook 状态中，且在挂载时为每个实例向 body 添加输入。分镜行不需要另存这一份 FileList，见 @mantine/hooks/esm/use-file-dialog/use-file-dialog.mjs。
- 内容与控制流。用 Chromium 148 和同版 Tiptap，向真实编辑器派发内存事件。50 次粘贴和拖放对照，另测 16 次正文和边缘的混合事件。下表记每个动作产生的附件份数和额外文本次数。未操作用户剪贴板或真实 Office。
- 项目上下文。文件由 WB/ai/composer/useComposerAttachments.ts 的 addFiles 交给项目导入。素材库按 WB/assets/assetLibraryLocalImport.ts:20–38 只取桌面路径。同一拖拽状态不改变这两条落盘规则。
- 权限、存盘与计费。选择器限制只是提示。主进程仍核验实际类型和大小，上传中的名额与拒收占位仍属于原草稿。没有更改消息结构、供应商调用、付款或磁盘格式。

| 动作 | 原行为 | 结果与取舍 |
|---|---|---|
| 同时带文件、纯文字和 HTML 的段落 | 0 份附件，1 段文字 | 保留。FileHandler 默认是 1 和 1，强制接管是 1 和 0 |
| 文件加含文字的 HTML，缺少纯文字 | 1 份附件，0 段文字 | 保留。默认扩展还会插入一段文字 |
| 拖文件和文字到正文 | 1 份附件，1 段文字 | 改为 1 和 0。ProseMirror 优先加外层补收和 React 捕获两法实测都通过。后者只需一次接收，整面板通用 |
| 拖文件到面板边缘 | 1 份附件，0 段文字 | 保留。只在编辑器安装扩展收不到 |
| 普通富文本拖入正文 | 0 份附件，1 段文字 | 保留。无需理解或序列化 HTML |

## 如何拦住回退

docs/engineering/framework-boundaries.json 的 Mantine 文件选择规则在助手和素材目录拒绝把上传对象的输入引用绑回独立文件框。useComposerAttachments.structure.test.ts 对照真实可选清单与准入种类，agent-ui-a-composer.walk.mjs 把带额外文字的文件放到真实输入区。新门槛不引入历史豁免。

## 复制与取回也服从同一份准入

Windows 的临时项目里，录音从 29 MiB 长到 31 MiB，原逻辑仍登记了 32,505,856 字节并发出一次更新。仓内 1,752 字节的 GLB 改名为 PNG，文件名与声明类型一起填错时，剪贴板与链接也都能登记。三条都能在改动前复现。

| 现成能力 | 接入点 | Nomi 需要保留的判断 |
| --- | --- | --- |
| [Node 流水线](https://nodejs.org/docs/latest-v22.x/api/stream.html#streampipelinesource-transforms-destination-options)及 [ReadStream.bytesRead](https://nodejs.org/docs/latest-v22.x/api/fs.html#readstreambytesread) | assetImportProgress.ts 删掉两份累计计数。普通复制仍用 copyFile，需要进度或限额的复制共用同一条流 | 把当前字节数交给打开文件时取得的准入策略。文件变大不重复查磁盘，也不把刚写入的暂存文件扣两次 |
| [Khronos 的 GLB 二进制头](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#glb-file-format-specification) | 生成、认证和附件都走 mediaTypes.ts 的同一份识别表，完整验证沿用 validateGlbStructure | 不让显示名和剪贴板声明盖过 GLB 文件头。共用容器的纯音频 WebM 保留音频语义 |
| hardenedFetch 与 mediaImportPolicy | fetchProviderMedia 在取回时传入较小的限制。服务器报出大小和无长度流均在原下载器停止 | 用户看见的是原有拒收原因与数值。已入库引用没有再次写入，按助手的类型和大小复核 |

覆盖实际目录写入、预留空间、引用复用、视频暂存和失败通知。远程返回由本地 Response 提供，走真实的大小限制代码。没有访问用户的项目、远程媒体或付费生成服务。Windows 用目录联接验证存储根重定向仍被拒，其他平台保留原来目录符号链接的断言。
