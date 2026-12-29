> Nomi 说明：本技能与 `h3-storyboard-guide` 互补，专攻 **MiniMax H3 的表演与微表情手艺**（同样适用于其他剧情类视频模型）。时长、清晰度与参考上限以你在 Nomi 中所选模型为准。

# H3 四区微表情表演配方

像 **MiniMax H3** 这类视频模型会忽略抽象心理标签（例如「紧张」「悲伤」「冷漠」），并且经常吞掉否定词（「没有眼泪」「面无表情」反而会画出眼泪和多余表情）。想让人物真演出来，必须把情绪拆成面部四个区域里**看得见的肌肉动作**。

## 1. 四区肌肉框架（眉 · 眼 · 口 · 颌）

下面括弧内保留了可直接抄进英文提示词的原句写法：

- **眉（Brows）**：决定情绪方向，例如眉头聚拢（`her brows pull together`）、内眉上挑（`the inner ends of her brows lift`）、双眉扬起（`her eyebrows rise`）。
- **眼（Eyes）**：决定真假与情绪深浅，例如外眼角收紧（`the outer corners of her eyes tighten` 表示真笑；眼周平展表示客套假笑）、上眼睑抬起露出更多眼白（`her upper lids lift, more white showing` 表示震惊或恐惧）。
- **口（Mouth）**：决定态度，例如嘴角上扬或下拉（`the corners of her mouth lift/pull down`）、嘴角横向拉平（`her mouth stretches sideways` 表示礼貌假笑）、双唇抿成一条细线（`her lips press into a thin line`）。
- **颌（Jaw）**：决定力度与紧绷感，例如咬肌绷起（`her jaw muscles stand out`）、下巴皮肤皱紧（`the skin of her chin creases`）、下颌松垂（`her jaw goes slack`）。

## 2. 五条硬规则

1. **不写解剖编号，不写抽象情绪词。** 只写镜头能拍到的具体动作。
2. **用可量化的物理细节，不用空泛程度副词。** 把「微微」「非常」换成看得见的幅度或结果，例如双唇微张一指宽（`her lips part by a finger's width`）、茶杯在碟子上轻颤作响（`the teacup rattles against the saucer`）、眉心挤出一道竖纹（`a single crease between her brows`）。
3. **动作必须贴合景别。** 极特写只写眼神、嘴唇或指尖动作，不要在紧特写里写走路脚步或大幅挥臂。
4. **不用否定词，不用比喻。** 不要写「面无表情」或「像石头一样」，改写正面可见状态，例如脸部保持静止、目光直视墙面（`her face stays still, her eyes fixed on the wall`）。
5. **情绪转折要拆开拍。** H3 在单个镜头里容易把多段情绪糊在一起；拆成三拍（克制 → 破防 → 释放），中间留短暂的静止停顿。

## 3. 听戏与反应镜头

短剧里不说话的角色往往占去 70% 的切镜，写反应镜头时至少走通以下五步里的三步：
`① 触发停顿 → ② 视线转移 → ③ 呼吸变化 → ④ 身体泄密（咽口水、指节发白）→ ⑤ 余韵停住`。
画面里同时出现三人以上时，反应必须按**时间差、强弱和方向**错开形成波浪感，切忌一排人同步做动作。

## 参考资料库

| 文件 | 覆盖范围 |
| --- | --- |
| `references/acting-facs.md` | 完整四区肌肉对照表、可见幅度换算与景别动作边界 |
| `references/acting-recipes.md` | **30 种短剧高频情绪** → 可直接复用的 H3 肌肉动作短语 |
| `references/acting-listen.md` | 听戏五步链、群戏波浪反应、视线规则与台词标点身体化映射 |
| `references/dialogue-density.md` | H3 对白节奏与台词密度指南 |
| `references/spatial-anchor-and-hold.md` | 空间锚点与镜头末尾定格保持规则 |
| `references/atmosphere-and-light.md` | 情绪氛围与戏剧打光提示词 |
| `references/h3-lexicon-cleanup.md` | 词汇清洗表（需去掉的否定词、比喻与元指令词） |
| `references/camera-four-axis-h3.md` | 针对 H3 调校的四轴运镜写法 |
