# 方向检查：把一镜换个类型或模型，画幅就丢（协作仓 #459 顺带）

**这一处的全图在哪**：`docs/engineering/concept-owners/generation.parameter-admission.json`（参数准入，画幅落地也在里面），设计卡 `docs/plan/2026-10-05-storyboard-ratio-and-merge.md`，根因合同 `docs/fixes/2026-12-27-shot-aspect-follows-shot.root-cause.json`。

### 0. 一句话根因

画幅是创作者对这一镜说的话，却和「某个模型的参数」住在同一格；换模型清参数时一起清掉，落地时又因为「没有这一档就不发」退回出厂默认，多数是方图。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 单独改过 9:16 的一镜换成图片，155 个模型里 135 个出反方向或方图 | `shotKindPatch` 清掉整份 `params` | 创作者的话跟着模型参数一起被清 |
| 老项目每一镜写着 16:9，换完 80 个模型出方图、反方向或不带画幅 | 同上，片子上又没有整片画幅兜着 | 同上 |
| Seedream、Agnes 图片等 12 个模型，片子上写着画幅也出方图 | `1024x1024` 这种写法的尺寸控件不算画幅 | 判「这是不是画幅」只认一种写法 |
| 整片 21:9，Z-Image 出方图；Runway 的 Seedance 2.5 选 4:3 发成 16:9 | 分镜「没有就不发」、Runway 按面积挑 | 「没有这一档怎么办」有三份答案 |
| 「图片加视频」镜单独改竖屏，首帧图还是横的 | 首帧只看整片，不看这一镜 | 创作者的话没跟到它喂的那张图 |
| fal 的 Seedream 5.0 Pro 选什么画幅、清晰度都不发 | 线缆表把两个键写进「丢掉」 | 供应商能收的没接（由 Nomi#2450 改，这里的矩阵看住它） |

### 2. 为什么这一类会一直出现

10 月 5 日修过一次，修的是「落到哪个键」，并把「没有这一档就不发」定成诚实缺席。没有人问缺席以后模型会发什么。测试也只看翻译函数的结果，没有一条是换了模型再读真报文的，所以每补一个键，下一个写法照样丢。

#### 三条体验铁律

| 铁律 | 这一处的回答 | 证据 |
|---|---|---|
| ⑩ 说的=摆的 | 说了 9:16，换到哪个模型发出去都是竖的 | `electron/parity/shotAspectAfterSwitch.matrix.test.ts` 读真报文 |
| ⑪ 能选到 | 尺寸只有像素写法的模型，选 `1440x2560` 就是选了竖屏 | `shapeControlKey` |
| ⑫ 点了=以为的 | 没有这一档时用最接近的，整片画幅旁照实说有几镜不是原样 | `unsupportedFilmDefaultKeys` |

### 3. 什么会证明这次判断错了

| 出现什么就算判断错了 | 谁来发现 |
|---|---|
| 创作者反馈「我要的是模型默认的方图，你给我改成横的」 | 反馈收件箱；出现就说明取最接近的不该是默认 |
| 新加的模型换过去画幅反了 | 矩阵自动带上新模型，直接红 |
| 又有一处自己写「挑最接近的一档」 | `generation.parameter-admission` 的概念登记 |

### 4. 靶子独立性检查

- 判据只读真发出去的报文里的宽高，不读翻译函数的结果；翻译错了照样红。
- 改之前跑同一条是红的，改之后全绿。
- 旧测试里写死「没有这一档就回默认」的几条改了断言，每条都写明改成什么、为什么。

### 5. 这一整块归谁（P0）

这一整块：创作者定的画幅，从方案到报文。
归谁：住在哪归 `electron/shared/storyboard/storyboardShotScope.ts`（`shotAspectOverride`、`withOwnAspect`、`keepOwnAspect`）；落到哪一档归 `electron/shared/aspectRatioValue.ts` 的 `landAspectRatio`。
我们哪里绕开了它：主干上 `electron/capabilityCore/semanticAspectRatio.ts:74-88` 和 `electron/catalog/runwayRatio.ts:36-60` 各写一份「最接近」，`electron/shared/aspectRatioValue.ts` 的 `placeAspectRatio` 落不下就丢；三处合成一处。

**成熟实现对照（必填）**：

- Hugging Face diffusers 的 [`classify_height_width_bin`](https://github.com/huggingface/diffusers/blob/0fe91f0368fa636e43701120873fd4270a2e0915/src/diffusers/image_processor.py#L1427)：模型只有固定几档画幅时，取比例最近的一档，不回默认尺寸。我们取同一个做法，多一条「不许跨方向」：创作者要横的，宁可差一点也不能变竖、变方。
- Adobe Firefly 的创作者在官方社区[抱怨过同一件事](https://community.adobe.com/questions-404/maintain-aspect-ratio-selection-when-changing-models-1476802)：换模型，画幅就被重置成横的。说明这是真摩擦，不是我们自己想出来的。
- 自写理由：哪几档可选由各家档案定，画幅住在我们的分镜格式里，没有现成库可接；「最接近」只有十几行。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 换类型那一处清参数时把画幅挑出来 | 最小 | 会：手动路上后一步又把参数整份盖掉；换模型、换方式、参考卡照样丢 | 补一处漏一处 | |
| 换一种做法 | 写入口统一留住这一行的画幅，方案里记原话，发出去时取最接近的，三份「最接近」合成一份 | 几条写死「没有就回默认」的旧断言要改；存盘格式不变 | 经写入口的造不出来；绕开的由矩阵按报文判红 | 有人就想要出厂方图，得自己选 1:1 | 推荐 |
| 删掉 | 不让每一镜单独定画幅，只留整片一个 | 要迁移老项目 | 不会 | 创作者确实有单镜竖屏的用法 | |

### 7. 用户要权衡的核心

模型没有 21:9 时，给一张 16:9，不给方图。横的还是横的，构图能用；方图要重拍。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/agent/storyboardRatioIntent.matrix.test.ts`：六个模型的落画布、写回节点、整片提示。
- `src/workbench/generationCanvas/agent/storyboardShotScope.test.ts`：继承和覆盖的规则没变。
- `electron/capabilityCore/semanticAspectRatio.test.ts`：宿主准入的结果逐条没变。
