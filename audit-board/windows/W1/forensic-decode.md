# W1 取证：`decode_failed` 还复现吗，以及两个错误码到底谁是真的

回应 PR 里 13:15 与 14:24 两条要求。**先说结论**：

1. **不是 Windows 解码能力问题，也不是 16×16 的尺寸下限问题**——用产品自己那条命令、产品自带的 ffmpeg、夹具的原始字节，在本机跑，退出码 0、出 1 帧、宽高 16×16。
2. **`decode_failed` 在当前构建上已经不能复现**：同机同构建连续 7 次出图（画布 3 次 + 任务 2 两次 + 任务 3 重试 1 次 + 任务 4 1 次）全部 `providerStatus=succeeded`，主进程日志里一条 `generated-media-decode-rejected` 都没有。
3. **13:01 那笔的 `run.json` 原件已不可恢复**——隔离资料在 `down` 时整目录删除，这条是我这边的操作损失，不是没查。

## 一、解码路径本身：直跑的结论

产品那条解码命令（`electron/assets/generatedMediaDecode.ts` 的 `decodeInvocation` + `MEDIA_DECODER_PROTOCOL_WHITELIST`）：

```
ffmpeg -hide_banner -v error -protocol_whitelist file,pipe,data \
  -i <夹具.png> -map 0:v:0 -frames:v 1 -f framehash -hash crc32 -
```

拿假供应商夹具的**同一份字节**（`buildPng(16, 16, [32,160,160,255])`，复现出来 83 字节，头 8 字节 `89 50 4E 47 0D 0A 1A 0A`、IHDR 写的是 `16×16` 8bit RGBA）在本机跑：

```
#dimensions 0: 16x16
0,          0,          0,        1,     1024, 8da5ce4a
EXIT=0
```

正斜杠路径（`C:/Users/.../fixture-16.png`）与**反斜杠路径**（`C:\Users\...\fixture-16.png`）两种写法都跑通、输出完全一致。所以：

- 没有尺寸下限，16×16 合法（与你在代码里读到的「判据只有出了一帧且宽高为正」一致）；
- `-protocol_whitelist file,pipe,data` 遇到 Windows 盘符路径**不会**被当成协议 `c` 拒掉（两种写法都过）；
- 这个 ffmpeg 能读这个文件。

## 二、随包 ffmpeg

第一行原文：

```
ffmpeg version N-92722-gf22fcd4483 Copyright (c) 2000-2018 the FFmpeg developers
built with gcc 8.2.1 (GCC) 20181201
```

即 `@ffmpeg-installer/ffmpeg@1.1.0` 带的 **2018 年构建**，解析到的路径在 `node_modules/.pnpm/@ffmpeg-installer+ffmpeg@1.1.0/.../win32-x64/ffmpeg.exe`（本机路径已打码）。2018 版对 PNG 没有已知缺口，但版本确实老，记在这里备查。

## 三、当前构建上 7 次出图的结果

一次全新隔离实例里连做 3 次（首生成 + 两次「重新生成」），每笔各自一个新 `providerTaskId`，`attempt` 都是 1：

| 次序 | run.status | job.status | providerStatus | errorCode | providerTaskId |
|---|---|---|---|---|---|
| 1 | completed | ready | succeeded | 无 | mcp-l2-1 |
| 2 | completed | ready | succeeded | 无 | mcp-l2-2 |
| 3 | completed | ready | succeeded | 无 | mcp-l2-3 |

主进程日志**全文**只有这些（同一次会话）：

```
14:33:14 INFO main session-start version=0.25.0 electron=43.4.1 platform=win32-x64
14:33:15 INFO capability rpc-listening port=55224
14:34:12 INFO events preview.local.response method=GET status=200 range=false contentType=image/png
14:36:20 INFO events preview.local.response method=GET status=200 range=false contentType=image/png
14:36:38 INFO events preview.local.response method=GET status=200 range=false contentType=image/png
```

没有 `generated-media-decode-rejected`，也没有 `generated-media-decoded-with-warnings`（说明 ffmpeg 连 stderr 都没吐一个字）。所以你要求的 `reason` / `decoderMessage` / `contentType` / `bytes` / `ms` 这五个字段，**在这一轮的失败上取不到——因为这一轮没有失败**。

这 3 次之前那两次失败（09:4x、12:5x）都在**同一份旧产物**上跑的；本次跑之前仓库重新构建过（72 s，构建戳 fresh）。这是两组结果之间唯一确定的差别。

## 四、13:01 那笔的 `run.json`：原件没了，能说的只有推测

`ui.mjs up` 起的是隔离资料，`down` 时整棵临时目录被删（`scripts/_test-temp.mjs` 的回收），所以那笔 job 的完整对象、事件流、「第几次尝试」都随实例一起没了。**这是我的操作损失**：当时应该在 `down` 之前先拷 `user-data/logs` 与 `projects/**/.nomi/runs/**`。本次已按这个做法把本轮产物存在 `task1-zh-light/capture/`（含 3 份 `run.json`、主进程日志）。

关于「同一笔两个结论」，有一条与现有证据都不冲突的推测，**标明是推测**：

- 现在 `maxAttemptsPerJob=1`，每次「重试」都是**新的一次运行 / 新一个 `providerTaskId`**（本次实测：失败 `mcp-l2-1` → 重试 `mcp-l2-2`）。
- 如果界面上的错误卡还是**上一次**那张（重试后卡片文案不换、或节点复用了旧错误），而 `run.json` 读的是**最新**那次运行，就会出现「界面说 A、盘上写 B」。
- 也就是：**两份真相不一定是同一笔 job 被写了两个码，更可能是「卡片没跟上这一次」**。

要证实只需把界面那张卡和一个具体 job 对上——而**这正好是做不到的**：那张卡上唯一的对应手段就是「技术详情」，而「技术详情」点了打不开（任务 2 第 6 步、任务 3 第 6 步，两处都复现，页面里连 dialog 节点都没有）。**「用户无法把界面这张卡对应到某一笔活儿」本身就是那个 bug 的可感形态**，比错误码写错更早伤到人。

## 五、`provider_task_failed` 是真的，但界面上它和 `decode_failed` 共用一张卡

任务 3 用 `--vendor-fail-task 1` 让供应商侧失败，落盘：

```
run.status     = needs_attention
job.status     = needs_attention
errorCode      = provider_task_failed
providerStatus = failed
providerTaskId = mcp-l2-1
```

界面同一时刻写的字：「**生成失败**」+「完整的原始报文见『技术详情』。」+ 「重试 / 换个模型 / 复制详情 / 反馈问题 / 技术详情」。

对比 13:01 那笔 `decode_failed` 的界面文案（「服务商已经把结果发回来了，只是 Nomi 没读出来」）——**两种失败在界面上是不同的句子，这个分叉是有的**。真正的问题不是「按哪个码分叉」，而是：

- `provider_task_failed` 这一侧**根本没有可读的原因**，只有「生成失败」四个字加一句「去看技术详情」；
- 而「技术详情」打不开。

所以我的判断：**分叉逻辑不用改，先补齐 `provider_task_failed` 的人话原因，并把「技术详情」修成真的能开**。这两件做完，「哪个码是真的」对用户就不再是问题——他自己就能对上。

## 六、顺手量到的一条（与解码无关，但同一次出图）

出第一张图时主进程**整段冻结 4.1 秒**：

```
{"t":"2026-12-13T14:34:14.636Z","kind":"main-stall","ms":4075,"frozen":true,"page":"generation","nodes":"1-20","generating":true}
```

后两次出图是 394 ms / 438 ms（`frozen=false`）。首次出图这 4 秒里界面是僵的，和「提交后没有 spinner」叠在一起，用户看到的就是「点了没反应」。
