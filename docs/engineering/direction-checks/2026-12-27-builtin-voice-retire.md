# 方向检查：自带的配音停用，转写单独成一个模型

**这一处的全图在哪**：下架表 `electron/shared/modelRetirement.ts`；约价 `electron/ai/onboarding/vendorPriceRequest.ts`、`vendorPricePreview.ts`。

### 0. 一句话根因

目录里「声音」这一行同时装着两个真模型：配音 `gpt-4o-mini-tts` 和转写 `whisper-1`。上游只停前一个，而下架表一次只能停一整行。

**停用日的出处**：<https://platform.openai.com/docs/deprecations> ——`gpt-4o-mini-tts` 2027-01-06 停，`whisper-1` 2027-02-26 停（2026-12-27 核）。APIMart 自己的文档没写停用，按上游的日子算。

**转写为什么要拆出来**：不拆，配音一下架，老的转写卡和视频拆解走云端的那条路会跟着断。拆成 `whisper-1` 一行之后，老转写卡存的仍是旧名字，读的时候认到新行，创作者不用点，项目文件不写。它停用的日子记在同一份文件的 `SCHEDULED_RETIREMENTS`，提前三周由到期账提醒。

**退回旧版会怎样**：用 0.25.1 自己的代码读过升级后的目录：旧「声音」那一行会自己长回来，没换的卡照旧（到 1 月 6 日为止）；换过的卡也认得，因为 0.25.1 已有 Seed Audio 1.5。退回 0.24.x，换过的卡认不出新模型，已经出的声音照样能放。存盘格式没动。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 1 月 6 日起，声音卡点生成必失败 | 新卡默认、老卡存着的都是停掉的那个模型 | 上游停用没有提前进表 |
| 换过去按钮写最多 0.9 美元，实扣约 0.03 美元 | 念台词也按六分钟上限报 | 知道长短却按上限报 |
| 换完模型：台词被改写、「已下线」还挂着、六个音色变成一格要自己填的编号 | 把新模型要的写法写回卡上存的内容；换模型只管新参数，不管旧失败 | 供应商的写法漏到创作者写的东西里 |
| 新卡写好台词，发送键是灰的 | 念白「可带」参考音频，发送键当成「必须带」 | 声音没进发送键那份全型号测试 |

### 2. 为什么这一类会一直出现

上游的停用公告只写在它自己的网页上，仓里没有一处记「还没停、但已经定了日子」的模型。这次把日子写进下架表旁边，到期前会自己红。

### 3. 什么会证明这次判断错了

| 出现什么就算判断错了 | 谁来发现 |
|---|---|
| 老卡点生成，发出去的还是停掉的模型；老转写卡转不了；打开老项目就改写文件 | `builtinVoiceRetire.oldUser.test.ts`（0.24.1、0.25.1 真存的项目） |
| 约价低于真扣，或高出一半以上 | `spokenLinePrice.test.ts`；真扣多少由付费小样对账 |
| APIMart 不收某个嗓子 | 付费小样：六个音色中英各一句 |

### 4. 靶子独立性检查

老项目由那两个版本自己的代码存出来；上游是假的，只看发出去的请求。盲区：嗓子像不像、真扣多少，只有付费小样能答。

### 5. 这一整块归谁（P0）

归谁：停用与换成谁归 `modelRetirement.ts`；嗓子对照（名字只写这一处）、发请求时拼的那一句、念几秒归 `electron/shared/audioCapabilities/seedAudio15WireFacts.ts`；报价归 `quoteFinalRequest`。没有新的自写件。

**成熟实现对照（必填）**

- AWS Bedrock 的模型生命周期（<https://docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle.html>）：每个模型一行，写明停用日和推荐替代，停用后请求直接失败、不悄悄换。我们照它：一行一个模型、日子写明、换由创作者点。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 发送时把旧名字悄悄改成新模型 | 小 | 会：下一个停用再写一处特判 | 声音和价都变了，创作者不知道 | 否 |
| 换一种做法 | 拆成两行，配音进下架表，点一下才换，换之前看得到嗓子和约价 | 中 | 停用日进表，到期前先红 | 有一步要点 | **推荐** |
| 删掉 | 配音、转写一起删 | 小 | 不会 | 老转写卡和拆解断掉 | 否 |

### 7. 用户要权衡的核心

换过去更贵（十秒约 0.03 美元），所以不替他换，也不藏。APIMart 提交时按六分钟先押 0.9 美元、出完按实际退（<https://docs.apimart.ai/en/api-reference/audios/seed-audio-1-5/generation> 与产品页都写着），余额不到这个数就发不出去，那句话里说清。

0.25.x 装在用户电脑上、改不了；从外面唯一送得进去的是更新提示，它只显示新版发布说明里加粗的短句。放进 0.26 发布说明第一组：「**自带的配音 2027 年 1 月 6 日停用，升级后换成 Seed Audio 1.5，老项目的声音都在**」/ “**The built-in voice stops on January 6, 2027. Update to switch to Seed Audio 1.5; voices in your old projects stay**”。

## 特征测试清单（动结构前先锁住）

- `electron/projects/builtinVoiceRetire.oldUser.test.ts`、`electron/catalog/modelRetirement.test.ts`
- `electron/ai/onboarding/spokenLinePrice.test.ts`、`electron/shared/audioCapabilities/spokenLine.test.ts`
- `src/workbench/generationCanvas/nodes/soundCardModels.test.tsx`
- `src/workbench/generationCanvas/runner/canRunGenerationNode.test.ts`（声音每个型号、每种方式）
