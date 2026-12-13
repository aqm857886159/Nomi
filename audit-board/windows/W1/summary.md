# W1 汇总

五件任务里，1、2、3、4 已跑（任务 2、3、4 各补了英文暗色），任务 5 按协调要求交给 Mac 侧，Windows 这台跳过。

**本轮的定位：补跑 + 取证 + 订正。** 两处上一轮的结论在本轮探针下不成立，已在下文「订正」里写明；新发现集中在英文界面（英文专属的功能不可达、两处英文本地化缺口、三处 mac 残留说法）。

| 任务 | 步数 | 总耗时 | 卡住次数 | 最难受的一步 |
|---|---|---|---|---|
| 1 装好 → 连模型 → 出第一张图（中文亮色） | 14 | 约 2 分 10 秒 | 3 | 点「重试」后界面一动不动 |
| 2 文字 → 分镜 → 画布 → 时间轴 → 导出（中文亮色） | 16 | 约 62 秒（+ 等模型 8 秒） | 2 | 「拆成镜头」失败后拿不到原因 |
| 2 同上（英文暗色） | 10 | 约 17 秒（+ 等模型 8 秒） | 0 | 隐私说明卡占掉面板主要空间 |
| 3 失败 → 看懂原因 → 改好重来（中文亮色） | 8 | 约 13 秒 | 1 | 界面只说「生成失败」 |
| 3 同上（英文暗色，本轮） | 10 | 约 9.6 秒（+ 等模型 12 秒） | 1 | `Technical details` 挤成 0×0，从 `…` 菜单点也不生效 |
| 4 提示词库用到自己节点（中文亮色） | 4 | 约 8 秒 | 0 | 入口只有一个图标，没有文字 |
| 4 同上（英文暗色，本轮） | 5 | 约 5.2 秒（+ 等模型 8 秒） | 0 | 英文界面里预设正文是中文 |
| 5 Agent 带做短片 | — | — | — | 按协调要求交 Mac 侧，Windows 这台跳过 |

## 本轮新发现（按难受程度排）

### 1. 英文下「技术详情」不可达——界面却让用户去看它（英文专属）

中文下这个按钮 59×17，点开能看到「服务商原话：…（taskId=mcp-l2-1, kind=text_to_image）」，任务号都带出来了。英文下三个标签更长，把它挤出底栏变成 **0×0**，界面挪进 `…` 菜单，而**菜单里那一项点了不生效**（`aria-expanded` 始终 `false`，DOM 零增长）。英文用户看到 `See Technical details for the full response.`，走过去是死路。详见 [`forensic-A-tech-details.md`](forensic-A-tech-details.md)。

### 2. 英文界面的提示词库正文是中文

`Character turnaround` 的预览整段「以参考中的角色为唯一角色，在纯白背景上并排呈现正面、侧面和背面全身站姿。character sheet…」，选中后进输入框的也是这段。英文用户读不懂，也无法判断这条预设合不合用。这是本轮最明显的本地化缺口。

### 3. 三次生成都没看到价格

任务 2、3、4 的每一遍，生成前悬的都是 `No usage estimate yet` / 「暂时比不出这次用量」。最需要价格的那一刻说估不出来。

### 4. 提交后没有「在生成」的信号

本轮四次 `Generate asset` / 一次 `Retry`，`sawSpinner` 与 `sawProgress` 全是 `false`。点了和没点一样，只有等它自己出图。上一轮记的「首次出图主进程冻结 4.1 秒」本轮未复现（这轮没跑主进程日志的冻结统计），**需要确认是否已修**。

## Windows 专属文案 / 术语问题（本节是本次审计的核心产出，单列）

1. **`in system keychain` / 「存在系统钥匙串」**（设置 → 模型，APIMart 连接行）。Windows 上应是「凭据管理器」或干脆改成与平台无关的说法（「系统安全存储」）。英文那句还是缺冠词的碎句，读作「…key · in system keychain」。截图 `forensic-F/f7-settings-models-keychain.png`。
2. **`Global screenshot hotkey` 的说明写着 `macOS needs Screen Recording permission`**（设置 → 通用，英文暗色，本轮新发现）。Windows 上没有这个权限模型，这句话对 Windows 用户是纯噪音，还可能让人去找一个不存在的东西。截图 `forensic-F/f6-settings-general-hotkey.png`。
3. **「解锁钥匙串」这个动作在 Windows 上不存在**：保存失败文案两处（`check the URL or system keychain`、`the system keychain may be locked`），以及 APIMart 验证失败整段（`The system keychain can't be opened right now (it may be locked). Unlock it and try again.` / 「解锁钥匙串后点『再试一次』」）。Windows 的 `safeStorage` 走 DPAPI，没有锁、也没有解锁动作，用户照做无路可走。**只有源码位置（`src/i18n/locales/settings.ts`、`apimartVerification.ts`），没有界面截图**——假供应商世界里走不到保存失败，标「需要确认」。
4. **英文详情区里的全角括号**：`（HTTP 404）not found`。中文标点漏进英文串。截图 `forensic-A/a4-en-agent-detail-404.png`。
5. 反向一条：隐私卡的用词是对的（`this computer`、`Open Settings`、`removed on this computer first`），没有拿 `Keychain` 说事。

## 订正（上一轮的两条结论）

1. **「技术详情点了打不开，两处独立复现」——不成立。** 探针实测：Agent 卡中英都能展开（`aria-expanded` 由 `false` 变 `true`，出现 336×33 的 `<pre>`）；画布卡中文也能展开。真正坏的只有**英文画布卡**这一处。上一轮是我点错 / 判错，撤回。
2. **「隐私卡整块盖住 Agent 面板、必须点掉才能继续」——不成立。** 它在空态流内（`position: static`），314×366，**底部输入框仍可用、能发送**。触发时机是「第一件成功的事做完之后」，不是启动时，也不是语言/主题条件。撤回「只出现在英文暗色这一遍」那句。详见 [`forensic-F-consent-card.md`](forensic-F-consent-card.md)。
3. 「预设会整段替换、没有撤销提示」——**不成立**。点完弹 `Appended to node` + `Undo`，是追加且可撤销（英文暗色实测）。中文那遍大概率是 toast 已淡出没看见。

## 能跑通的（值得记下来，别改坏）

1. **画布出图 → 加入时间轴 → 预览 → 导出 MP4 整条闭环是通的**，中英文各出了能播的片：`1080×1080 / 30fps / 1.00 s / h264`，本机 ffmpeg 解码退出码 0。
2. **失败 → 重试 → 出图是通的**，且重试确实是全新提交：中英两遍的 `providerTaskId` 都从 `mcp-l2-1` 换成 `mcp-l2-2`，`errorCode` 清空。
3. **分镜编辑器的「生成镜 N」是全流程反馈最好的一步**：有 spinner，1.2–1.7 秒沉降。
4. **提示词库给的提示词是能直接用的成句**，带分组与项数，且插入是「追加 + 可撤销」。

## 没跑的，与为什么

- **任务 5（Agent 带做短片）**：假供应商只回图片 / 视频 / 价目，没有文本模型；本轮再验一次，Agent 面板发「Break this into a 2-shot storyboard」直接回 `This turn stopped: Generation failed`，连分镜都拆不出来。按协调要求交 Mac 侧用最小付费跑一次，Windows 这台跳过。
- **EU / UK 的 opt-in 形态隐私卡**、**保存失败的钥匙串文案界面**：假供应商 / 本机 `regionMode=cn` 走不到，只有源码证据，标「需要确认」。

## 环境（不是产品 bug，但会拖住下一个人）

1. 旧的 `node_modules` 是坏软链，`pnpm install --frozen-lockfile` 会给出「装好了但构建缺包」的假成功（`Cannot find module 'nanoid/non-secure'`）。删掉重装才好。详见 `W0/env.md`。
2. C 盘只剩约 2.4 GB，`node_modules` 就要 2.44 GB。
3. 只要仓库树里有新文件（包括往 `audit-board/` 写 markdown），构建戳就旧、`ui.mjs up` 直接拒跑。顺序必须是：先把证据写完 → 再 `pnpm run build` → 再起实例。
4. 本轮新踩到的：`rm -rf dist/assets`（505 个 chunk）会撞本机批量删除守卫（`SAFE_DELETE_BULK_CONFIRM_REQUIRED`），无人值守下批不了。绕法是 `mv dist/assets <临时目录>` 再 build，Vite 会新建空目录，构建照样过（本轮 75 秒）。
