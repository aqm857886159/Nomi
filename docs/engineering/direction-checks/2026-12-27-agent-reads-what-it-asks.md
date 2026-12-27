# 方向检查：助手读素材和画布时，回的是不是它要的那句话

**这一处的全图在哪**：表外（只读不写参数，和「档案 → Agent 写参数」那处交接不算同一处）。读素材：`look_at_media` → 契约 `asset.read` → 界面进程 `mediaToolCall.ts` → 主进程 `assetSound.ts`。看画布：`look_at_canvas` → 契约 `canvas.read` → `canvasReadCompact.ts` 排成文字。

## 0. 一句话根因

读回来的是我们手里有的数据（一百格音量、提示词开头六十字），不是它要拿去用的答案（从哪一帧剪到哪一帧、这一镜说了哪句台词）。答案不在里面，它就再读一遍、换个地方找，每一步都按字数付钱。

## 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `826c57b03c` 看素材时把画布镜头的编号报成付费提醒 | 回的话没答「这个编号该用在哪」 | 回了数据，没回答案 |
| `4b23a0394b` 没量到时长的素材，也说「这一段有效」 | 没有答案，说成有 | 同上 |
| `9d3e87cbf5` 读画布没带镜头和任务的编号，它对不上是哪一镜 | 手里有，没给出来 | 同上 |
| 这次：剪一条 30 秒的片子，读回 18 万字，花约 1.2 美元 | 九段素材各读一百格起伏（7.8 万字）；九镜提示词开头一样、台词被截掉，翻了 12 次项目存档（6.4 万字） | 同上 |

## 2. 为什么这一类会一直出现

读法是照着我们已有的函数接出去的：有解码音频的函数，就给一百格音量；有截断文字的函数，就给开头六十字。没有一步问「它拿这个去填哪一格」。铁律 ⑩ ⑪ ⑫ 不适用：这里只读，不涉及草稿参数、可选项和点击。

## 3. 什么会证明这次判断错了

| 出现什么就算判断错了（含不改结构会冒出的下一个） | 谁来发现 |
|---|---|
| 有声段给了，它还是另找地方量声音，或填不进 `add_clips` | `mediaToolCall.test.ts` 把有声段原样填进 `add_clips` 的参数核对；真模型跑一遍数回话字数 |
| 点了名，它还是去翻项目存档 | `canvasReadPrompts.test.ts` 九镜同开头、点名要整句；真模型跑一遍数翻存档的次数 |
| 量一段声音要很久，读素材超时 | `assetSound.test.ts` 的到点收场，`phase4CapabilityTargets.test.ts` 对着每个读素材工具的时限核 |

## 4. 靶子独立性检查

靶子是一次真窗口剪片的会话：每一步回了多少字都在，不是我们估的。同一个项目在新旧两份代码上重放同样的读法，旧代码量出来的和会话里记的对得上，再比新代码。有声段另和那次手剪的九个剪辑点逐段对过。

## 5. 这一整块归谁（P0）

这一整块：助手为了剪片，去问一条素材、一张画布
归谁：找静音归 ffmpeg 的 `silencedetect`、`volumedetect`（随软件带的 ffmpeg-static 5.3.0，https://ffmpeg.org/ffmpeg-filters.html#silencedetect）；静音怎么算归唯一主人 electron/localSpeech/localSpeechSegments.ts:77（本机听写也用它）；画布排成文字归唯一主人 electron/shared/agentCapabilities/canvasReadCompact.ts:206
我们哪里绕开了它：src/workbench/timeline/agent/mediaToolCall.ts 自己下载整个文件、用浏览器解码、按格子算峰值和均方根，还自带一套 26 秒计时，和听写那份找静音各算各的。这次整套删掉

自写登记：`timeline-media-read`。波形这一半现在就换成 ffmpeg；剩下的素材元数据和源区间引用要守项目授权边界，仍按登记的日期 2027-01-19 复核。

**成熟实现对照**
- [LosslessCut `src/main/ffmpeg.ts`](https://github.com/mifi/lossless-cut/blob/master/src/main/ffmpeg.ts)：剪辑点直接用 ffmpeg `silencedetect` 的起止，不自己解码。照它接。
- [auto-editor](https://github.com/WyattBlue/auto-editor)：按音量切出有声段，再给一点余量。余量是剪辑口味，我们只报事实，留给助手定：那次有一镜开头是没声的动作，好剪法是留着的。

## 6. 三条路

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 一百格改成二十格、小数砍到两位；提示词开头从六十字放到两百字 | 九段仍要一万多字，台词仍可能截掉 | 会：给的还是数据，它还要自己换算 | 低 | |
| 换一种做法 | 有声段用 ffmpeg 直接给起止帧，字段名和 `add_clips` 一样；画布点名给整句，总表里相同的开头只写一次 | 看一条素材多花不到一秒的 ffmpeg | 不会从这两处出现：回的就是要填的那一格 | 有声段说的是有没有声，不是有没有人说话，说明里写清 | 是 |
| 删掉 | 不给声音信息，也不让翻存档 | 掐空要靠猜 | 会，它会用命令行自己量 | 剪得更差 | |

## 7. 用户要权衡的核心

没有要权衡的：读得少、剪得准，不丢任何创作者看得见的东西。

## 特征测试清单

`src/workbench/timeline/agent/mediaToolCall.test.ts`、`src/workbench/timeline/agent/phase4CapabilityTargets.test.ts`、`electron/assets/assetSound.test.ts`、`electron/localSpeech/localSpeechSegments.test.ts`、`electron/shared/agentCapabilities/canvasReadPrompts.test.ts`、`electron/shared/agentCapabilities/canvasRead.test.ts`。
