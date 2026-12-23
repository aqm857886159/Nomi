# 方向检查：外部往一个项目里写，写进去的内容不能丢

**这一处的全图在哪**：`docs/engineering/direction-checks/2026-12-23-draft-save-seam.md`（交接处 `draft-save`）。

> 靠真窗复现写成，基准 `origin/main` 496b2376ea；行号按 447afdfb5c。只画「外部写项目」这一段，不碰自动保存和退出的时机。

### 0. 一句话根因

「这个项目此刻归窗口管，还是归盘上那份管」没有唯一的答案：每个外部入口各看一眼、各走各的写法，看完到写完之间又隔着别的事，所以总有一种时刻两边都以为归自己，或者都以为归对方。

### 1. 归类表：bug → 直接原因 → 类

| 现象（都在真窗里复现过，或有当时的提交） | 直接原因 | 类 |
|---|---|---|
| 关着 Nomi，外部 Agent 往剧本加一段，整篇标题、列表、表格被压成纯文字（旧入口） | `documentSurface.ts:17-25` 把整篇转成文字再拼回去 | 盘上另有一套写法 |
| 停在项目库页，外部加一段，回「已应用」，剧本里没有 | `capabilityApplyHandler.ts:304-306`：没打开项目时闸放行，写进没有归属的空白稿 | 谁管没答案，默认当成「归窗口」 |
| 正在打开项目时，外部加的镜头回「已应用」，打几个字之后镜头没了 | 窗口已经读走旧的那份，外部这时直接写盘，窗口下一次整份保存盖掉 | 谁管没答案，默认当成「归盘」 |
| `9d4b587432` 画布范围戳漏抄字段 | 主进程直写和窗口投影各抄一份字段清单 | 盘上另有一套写法 |
| 文稿正文不是这一版认识的样子，打开是一篇空文稿，打几个字原文就没了 | `documentContent.ts` 的归一遇到不认识的就返回空，不说也不留 | 同一块里的另一类：读进来时少了什么，没有人回答 |
| 主进程刚算它打开、窗口还没接手完时，外部那次写被拒绝（做这条时真窗走查查出，已改） | 窗口用错误上的码说「不在我这儿」，码在 preload 那座桥上丢了，主进程当成最终失败，不再问第二次 | 谁管有答案，但答案过桥时丢了 |
| 外部说「写在光标处」，此刻没有光标：没打开时放到全文最前面，还回「成了」；人在画布页时写进藏着的编辑器上次的光标处；创作页开着但从没点过，也写到最前面（独立验收查出，已改） | `bindDocumentWrite` 只拦选区不拦光标，`writeDocumentContent` 有一支「放最前」；窗口里「人在不在创作页」应用内和外部各判各的；编辑器没得到过焦点也报「光标在开头」 | 同一个「没有位置」有两套说法 |
| 句中插一句、换一个词，一段断成三段；从标题选到正文中间换掉，剩下的半句变成标题（独立验收查出，已改） | `useNomiRichTextEditor.ts` 先删选区再整块插入，AI 改写另有一套分「同段 / 跨段」的写法 | 同一件事（换掉一段文字）有两套写法，各错各的 |
| `436a89453d` 文稿直写只动该动的部分（合入前撤回） | 当时只给文稿补了写法，没收「谁管」 | 同一类，修到一半 |

### 2. 为什么这一类会一直出现

判断「归谁」的代码有四份：`rpcServer.ts` 的 `isEditing`、`gateway.ts` 的三种网关、`capabilityApplyHandler.ts` 的闸、旧入口的「有没有界面」。它们都在请求开头看一眼，然后去等创作者点确认，或者去等读盘；等完不再看。而「正在打开」这个状态主进程早就记着（`canvasReadSurfaceRegistry.ts` 的 suspended / committing），没有任何一个写者去问它。

三条体验铁律：⑫ 点了=以为的。创作者点了「同意写入」，以为内容进了剧本；最小证据是盘上读得回那一段，不是回执写着已应用。⑩⑪ 不适用（不涉及模型参数）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 时间轴、素材接到外部写入时，会各自再写一个「开着没有」的判断，同样漏掉「正在打开」 | 数 `electron/` 里直接调 `requestRenderer('*.write')` 或 `saveProject` 的外部入口，应当只有 `projectOutsideAccess.ts` 一处在分流 |
| 只给每个写者加「先看一眼开没开」，仍会在确认卡等人的那段时间里写错地方 | `externalWriteWhileOpening.test.ts` 里「确认卡开着时打开项目」「确认卡开着时回项目库」两条 |
| 只在写盘处加锁、不登记「正在打开」，打开前读走旧内容的那一种照丢 | 同一文件里「读完盘还没打开」那条 |

### 4. 靶子独立性检查

- 判据都是创作者看得到的结果：新的那一段在不在、原来的块变没变。读的是盘上的项目文件，不读回执。
- 「什么都不做」过不了（新段必须在），「全部拦下」也过不了（项目关着、开着都必须写得进去）。
- 本轮由写的人自己量，推分支之后另有一条线独立验收。

### 5. 这一整块归谁（P0）

这一整块：外部（MCP、能力核、自动成片）对一个项目内容的读和写，从「动手」到「盘上读得回来」。
归谁：我们自己的两个主人。此刻归窗口还是归盘，只由 `electron/capabilityCore/canvasReadSurfaceRegistry.ts:490` 的登记回答；怎么改盘上那份，只由 `electron/workspace/workspaceRepository.ts:445` 的写盘队列在锁内读、算、写。
我们哪里绕开了它：`electron/capabilityCore/gateway.ts:62-86`（磁盘网关自己读、自己再加一把锁）、`electron/capabilityCore/documentSurface.ts:47-69`（锁外读、整篇重拼）、`electron/capabilityCore/rpcServer.ts:152-159`（请求开头定死走哪条路）、`src/workbench/capability/capabilityApplyHandler.ts:304-306`（没打开项目算「可以写」）。

**自写登记 `mcp-protocol`（待替换）**：这一刀碰到 `mcpStdioServer.ts` 只是因为它原来自己挑磁盘网关，现在改成调同一个入口，删掉了它的挑法。协议宿主、传输和转发口照旧按 `docs/plan/2026-10-05-mcp-official-sdk.md` 换成官方 SDK。官方 SDK 管的是消息怎么收发，不管「这个项目现在开着没有」，换完这一层仍然要有；所以这里不等它，也不往那几个文件里加新的协议代码。

**成熟实现对照**

| 谁 | 它怎么做 | 我们取什么 |
|---|---|---|
| VS Code，[`fileService.ts`](https://github.com/microsoft/vscode/blob/main/src/vs/platform/files/common/fileService.ts)（开源） | 同一个文件的写都进 `writeQueue`；写之前拿读时的 mtime + etag 比对，变过就抛 `FILE_MODIFIED_SINCE`，不写 | 同一个项目只有一条写盘队列。比对版本那一半是整份保存的事，另立一条做 |
| Obsidian，[Vault 文档](https://docs.obsidian.md/Plugins/Vault) | 按当前内容改文件要用 `Vault.process()`，保证读和写之间文件不变；不要自己先 `read()` 再 `modify()`，会丢数据 | 改盘上那份只留「锁内拿现值、算出新值」这一个写法 |
| Google Docs，[API 说明](https://developers.google.com/workspace/docs/api/how-tos/best-practices) | 写入带读时的版本号，版本旧了就拒写，或者把两边改动合起来 | 写进去的必须从此刻的现值推，不从请求开头读的那份推 |

没有现成库能接：要回答的是「我们的窗口此刻管不管这个项目」，这份状态只存在于 Nomi 自己的主进程里。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 文稿直写改成只加不拆；`rpcServer.ts` 再加一个 `if` | 小 | 会：正在打开、等确认时项目开关变了，照样丢；下一样东西接进来再抄一遍判断 | 又一次修到一半 | |
| 换一种做法 | 外部读写只留一个入口，动手那一刻问登记；打开项目有自己的读盘通道，不登记就读不到盘；改盘只有「锁内推新值」一种写法 | 打开、交接、写盘三处一起动，测试要跟着换 | 外部这一侧不会：没登记读不到盘，没走入口写不进去。窗口自己对没打开的项目整份写、旧入口判定之后那几毫秒还在，要靠「保存时比对修订号」 | 忘了清「正在打开」会让外部白等 30 秒，所以每一种结束都有测试 | 推荐 |
| 删掉 | 关着 Nomi 时不许外部写剧本 | 外部 Agent 只能在开着 Nomi 时干活 | 不会 | 收掉创作者已经在用的能力 | |

### 7. 用户要权衡的核心

没有要用户拍板的：能力不减，只是写进去的内容不再丢。外部写入碰上正在打开的项目，会多等到它开完（最多 30 秒，等不到就如实说没写进去）。

## 特征测试清单

- `src/workbench/workbenchTypes.schemaRoundTrip.test.ts`：从编辑器登记的 schema 取清单，每一种内容归一后不变；换成不认识的名字一定报出来。
- `src/workbench/project/projectRepository.itemQuarantine.test.ts`（script 一节）：真目录里打开、保存、再打开、再保存，原样只留一份；留不成就不覆盖。
- `src/workbench/capability/externalWriteWhileOpening.test.ts`：真登记、真写盘队列、真网关、真 preload、真窗口打开与保存；替身只有 Electron 的两段管道，照真的规矩丢字段（错误过桥只剩一句话）。
- `electron/capabilityCore/documentWriteTransportAdapters.selection.test.ts`：真挂创作页编辑器。人在创作页，应用内和外部都插在光标处；切到画布，光标和选区都如实拒绝、一个字不变，加在文末照成；切回来再写就成。从没点过、换了一篇没点过，也是没有位置。写进去的形状一张表，两条入口各走一遍，每行再按一次撤销回到原稿。
- `src/workbench/creation/aiRewrite/aiRewrite.test.ts`：AI 改写从标题选到正文，剩下的半句还是正文（和 Agent 写入同一个 `replaceWithBlocks`）。
- `electron/capabilityCore/mcpSemanticOperationMatrix.test.ts`：没打开时写在光标处被拒，项目文件逐字节不变，照提示改成加在文末就成。
- `electron/capabilityCore/projectOutsideAccess.test.ts`：等待、断开、期限、「看一眼」和「排队」同一拍。
- `electron/capabilityCore/canvasReadSurfaceRegistry.test.ts`（opening a project 一节）：每一种结束都清掉登记。
- `electron/projects/projectCanvasWrite.test.ts`：锁内现值、抛错不写、没变化不写。
- `src/workbench/capability/externalCanvasWriteKeepsLanded.test.ts`：原有的画布合并行为不变。
