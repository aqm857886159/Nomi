# 模型页栏目：厂商怎么写，Nomi 怎么写

核对日：2026-12-14。下面每一节的结构都来自当天打开的页面，不沿用更早的记忆。Seed Audio 1.5 的字段来自同一天的接口页和产品页。

## 厂商页面各放什么

| 厂商 | 当天打开的页面 | 页面怎么分栏 | 材料从哪来 |
|---|---|---|---|
| OpenAI | <https://developers.openai.com/api/docs/models> | 先给选型（旗舰 / 日常 / 便宜），再按用途分专门模型。每张卡写模型 ID、推理档、输入输出价、上下文、知识截止、工具 | 文档站自己的模型目录。价格写在卡上 |
| Google Gemini | <https://aistudio.google.com/docs/models> | 按模型代号列上下文、最大输出、接受的模态。另有一页按工作负载推荐起点 | 模型指南。弃用和自动改路由写在同一页 |
| ElevenLabs | <https://elevenlabs.io/docs/overview/models> | 按语音、听写、实时代理、音乐分栏。每条写语言数、字数上限、延迟或相对误差，并链到选择指南 | 自己的模型总览。数字来自该页，不另造听感榜 |
| Runway | <https://runwayml.com/research/introducing-runway-gen-4.5> | 一篇发布：能力主张、按场景分组的成片、和别人的盲测名次、已知失败（因果、物体恒存、动作总是成功） | 成片是自己生成的。名次引用 Artificial Analysis，并写明投票方式 |
| Suno | <https://suno.com/v6> | 能力清单（从一段声音长成整曲、两个型号来回试、局部修改、Studio）加一页问答 | 产品页。问答里写积分规则，不写听感分数 |
| 字节 Seed | <https://seed.bytedance.com/en/seedance2_5> | 三块主张：更长的叙事、参考和编辑、面向成片的控制。每块一句能力边界 | 产品页。时长写成单次上限 |
| 阿里云百炼 | <https://www.alibabacloud.com/help/en/model-studio/video-generate-edit-model/> | 先一张「你现在用的模型对应哪条」迁移表，再按文生、参考、编辑列模型 ID、分辨率和秒数 | 帮助中心。规格写在表里 |
| MiniMax | <https://platform.minimax.io/docs/guides/models-intro> | 语言、视频、图像、音频分表。音频行写语言数和情绪数，旧型号放在 Legacy | 平台文档。当前型号和旧型号分开 |
| APIMart Seed Audio 1.5 | <https://apimart.ai/zh/model/seed-audio-1-5> 与 <https://docs.apimart.ai/en/api-reference/audios/seed-audio-1-5/generation.md> | 产品页：能力卡、场景、接入三步、参数表、问答。接口页：互斥任务、字段、示例、结果字段 | 能力边界以接口页为准。产品页补充「单次生成最长六分钟」和场景名单 |

共同的栏目是：这是谁、能做什么、边界在哪、怎么写请求、材料从哪份官方文字来。成片和名次只有在自己生成过或榜单写了的时候才出现。Runway 把做不到的事写成限制，而不是留白。

## Nomi 模型页的栏目

详情页已经是一套模板（`scripts/marketing/library/models-pages.mjs`）。一篇模型介绍写进 `marketing/content/models/<slug>.zh-CN.md` 和同名 `.en.md`，两种语言都在才出页。正文固定四节，多一节标题会被门岗拦住。测评不另起一套页面。

| 栏目 | 读者看到什么 | 材料从哪来 | 怎么做 |
|---|---|---|---|
| 页头 | 名字、厂商、一句话、最多三个可核对的数字 | 介绍的 `headline`，加上目录里的参考上限、时长或榜单名次 | 目录事实来自 `scripts/site/export-site-data.mts`。没有时长就不写「不限时长」 |
| 作品 | 创作者已经公开的成片 | `marketing/content/works/<slug>.json` | 没有作品就不出这一栏 |
| 分数 | 已登记榜单上的名次 | 介绍里的 `evaluation` 引用 `benchmarks.mjs` 的快照 | 没上榜就不要编名次。厂商自己的说法用 `source` / `claim` / `summary`，`summary` 里不写数字 |
| 怎么测 | 测什么、按哪些维度打分 | 介绍的 `protocol` 和 `dimensions` | 只有写了这两项才出现。方法写步骤，不写还没跑出来的分数 |
| 提示词 | 写法要点和可复制提示词 | 正文第三节，加上 `cases` | 还没生成的成片：`media: placeholder`，`mediaNote` 必须含「占位」或 `placeholder`。写成片地址会被格式门岗拒绝 |
| 多少钱 | 公开价表 | 只来自 `scripts/marketing/prices.mjs` | 模型介绍和本页 HTML 不抄金额。没有放进价表的模型，这一栏不出现 |
| 要注意 | 不适合做什么 | `notFor`，没有则用正文第四节 | 写用户会踩的组合，不写内部字段名堆砌 |
| 问答 | 短问短答 | `faqs` | 同时生成 FAQ 结构化数据 |
| 详细介绍 | 四节正文和能力表 | 正文加目录事实 | 能力表只列目录里真有的行 |
| 同类 | 其他模型 | `relatedModels` 的 slug | slug 必须在目录里 |

Seed Audio 1.5 用的就是这套。中文页 `marketing/models/seed-audio-1-5.html`，英文页 `marketing/en/models/seed-audio-1-5.html`。三个案例都是占位。`evaluation.summary` 写明没有公开听感分数。

## 新模型怎么上这一栏

1. 接口页、产品页和价目在同一天各打开一次，把 URL 和核对日写进档案 `sources`。文档没写的枚举不要补。
2. 档案一种模式对应一种请求体。互斥字段放在模式或槽位上，不要等上游 400 再挡。
3. 跑 `pnpm run gen:model-facts`，再跑 `pnpm run build:site`。介绍前言的 `model` 必须等于导出的 `canonicalId`（Seed Audio 1.5 是 `seed audio 1.5`，文件名是 `seed-audio-1-5`）。
4. 中英各一篇，正文只有约定的四节。听感方法放 `protocol`，维度放 `dimensions`，未生成的成片放 `media: placeholder`。
5. 金额只进价表脚本。介绍、设计卡和页面正文不写金额。
6. 能力矩阵写进 PR 的「模型接入」。文档没写的行状态用「文档未写明」，并指向本文件或设计卡。
7. 没有授权的真实生成，不填分数、不贴成片、不把认证账本标成已通过。

## 需要授权的付费生成

以下都还没跑。单价来自 2026-12-14 公开价目 `GET https://api.apimart.ai/api/pricing/model?model=seed-audio-1.5`（HTTP 200）。计价类型是 `per_minute`。下表用的是 `billing_tier_paid_prices`，不是标价 `price_per_minute`。

标价 `0.1875` 是默认档 `text` 的牌价：付费单价 `0.15` 除以会员 `group_ratio` `0.8`。Nomi 的公开预估用付费单价 `0.15`，不用 `0.1875`。登录后的 `/v1/pricing/model` 会按账户再打折，当前报价路径只对图像和视频读取那条，音频仍用这份公开付费单价。

| 档 | 公开付费单价（美元 / 分钟） | 说明 |
|---|---|---|
| text | 0.15 | 生成，且没有参考图、参考音频、参考视频 |
| reference | 0.15 | 生成，带了参考音频或参考图，但没有参考视频。价目里没有单独的参考图档 |
| reference-video | 0.90 | 生成，带了参考视频 |
| separate | 0.05 | 分离。结算时长是各输出轨时长之和 |
| dubbing | 0.60 | 配音 |

产品页只公布了生成的六分钟上限。按付费单价，生成预扣上限是：text 或 reference 六分钟 0.90 美元；reference-video 六分钟 5.40 美元。分离和配音没有公布时长上限，Nomi 不印上限。

建议先授权的四次生成（估算是「假设时长 × 公开付费单价」，不是实测结果，也不是分离或配音的上限）：

| 要授权的一次 | 假设 | 估算 |
|---|---|---|
| 文本生成短样 | 结算 24 秒 | 0.06 美元 |
| 分离 | 各轨时长之和若为 1 分钟 | 0.05 美元。轨更多或更长会更高，不能按「三条轨各算 0.05」去猜 |
| 配音 | 结算 30 秒 | 0.30 美元 |
| 参考视频生成打到公布上限 | 六分钟 | 5.40 美元 |

四次都跑、且分离刚好按一分钟结算时，合计约 5.81 美元。失败或审核拦截的任务，接口页写明不产生费用；这句话只出现在本清单，不写进界面。

自定义音色注册是另一条接口，本清单不含注册费。预置音色名单没有随接口页公布。
