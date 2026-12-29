---
name: h3-storyboard-guide
description: "Break scripts into MiniMax H3 shots with grounded emotional performance, beat tables, shot counts, and acting direction. Use when planning H3 scenes, fixing flat or wooden faces, timing beats, or deciding composition before writing prompts."
license: MIT
metadata:
  nomi:
    version: 1.0.0
    selectable-in-workbench: true
    tools: []
    required-providers: []
    library:
      kind: skill
      indexTier: search-only
      title:
        zh-CN: H3 分镜与表演实测
        en: H3 Storyboard & Performance Guide
      summary:
        zh-CN: 将剧本拆解为 MiniMax H3 镜头与可执行表演动作，每条附实测验证状态（已繁体转简体）。
        en: Turn scripts into MiniMax H3 shots with grounded acting and beat timings, annotated with verification status.
      creatorSummary:
        zh-CN: "把剧本拆成适配 MiniMax H3 的逐镜分镜与可执行表演节拍，附实拍经验参考。"
        en: "Break scripts into MiniMax H3 shots with grounded acting beats and pacing notes."
      appliesTo:
        - video
      group:
        zh-CN: 导演
        en: Directing
      slots: []
      source:
        url: https://github.com/phileiny/h3-storyboard-skill/blob/1c6792baabcb2402cc2dc9252cc34566b4c75f1f/skills/h3-storyboard/SKILL.md
        revision: 1c6792baabcb2402cc2dc9252cc34566b4c75f1f
        author: phileiny
        changes: >-
          Nomi converts the upstream Traditional Chinese text to Simplified Chinese via macOS ICU
          Traditional-Simplified transform, keeps the core principles in SKILL.md, and places the full
          guide and SOURCES.md inside references/. Excludes README.md (which contained an external CLI install
          command). Marks indexTier as search-only for W7 Tier 1 routing. Uses a Nomi-generated local-output
          16:9 WebP cover (seedream-5-5 @ 2K, visually verified clean and watermark-free).
        evidence:
          - https://github.com/phileiny/h3-storyboard-skill/blob/1c6792baabcb2402cc2dc9252cc34566b4c75f1f/skills/h3-storyboard/SKILL.md
          - https://github.com/phileiny/h3-storyboard-skill/blob/1c6792baabcb2402cc2dc9252cc34566b4c75f1f/skills/h3-storyboard/SOURCES.md
          - https://github.com/phileiny/h3-storyboard-skill/blob/1c6792baabcb2402cc2dc9252cc34566b4c75f1f/LICENSE
      preview:
        path: assets/cover.webp
        type: image
        provenance: local-output
---

> Nomi: 本指南已从上游繁体中文转为简体中文。完整实拍归纳正文见 `references/h3-storyboard-full.md`，对照来源与验证证据见 `references/SOURCES.md`；生成参数以 Nomi 中所选 MiniMax H3 模型为准。

# H3 分镜与表演

`minimax-h3` 那份 skill 教你**怎么把已经想好的东西写成 H3 格式**。
这份教你**怎么想**——剧本怎么拆成镜头、情绪怎么变成模型演得出来的动作。

官方和社群的 skill 都停在翻译层，没有人做这段（`instann/minimax-h3-director`
把「自动拆镜」列在 roadmap，还没做）。下面全部是实拍归纳出来的，
每一条都标了验证状态。

---

## 零之二、⭐⭐⭐ 写每一颗之前：先问【这颗要呈现什么】，再决定构图，最后才写内容

**构图不是「内容写完之后顺手决定的东西」。它是第一个决定，因为它决定了其他东西演不演得出来。**

```
✗ 常见的写法（也是最容易失败的）
  内容 → 表演 → 对白 → ……最后顺手填一个景别
  结果：景别永远是最中性的那个（置中、平视、正面），
        而中性构图 ＝ 访谈感、证件照感 —— 它不会传达任何情绪强度

✅ 正确的顺序
  ① 这一颗在戏里要达成什么？（一句话，用观众的感受写，不是用动作写）
     「让人觉得这是他这辈子最高的一刻」而不是「他抬头看大家」
  ② 什么构图能达成它？   ← 机位高度、景别、人在画面里的位置、前景、视线方向
  ③ 然后才写表演、光、对白、道具
```

### 为什么这个顺序不能颠倒

```
表演   脸占画面 1/7 时，「下眼睑微抬」无处可画 → 先有景别，表情才有地方发生
特征   体格、骨相在远景会被抹平 → 先有景别，几何描述才守得住
情绪   「高光时刻」「被排除在外」「他一个人」这些都是【构图讲的】，不是表情讲的：
       仰角＝主导　俯角＝被压　置中＝中性　偏置＋前方留空＝有去向
       前景有人＝被包围　背景空旷＝孤立
光     先知道机位在哪，才知道光从哪来；反过来写一定会打架
```

> ⭐ **一句话：先决定观众要「感觉到什么」，再决定他们「从哪里看」，最后才决定画面里「发生什么」。**

⚠️ 检查的方法也要跟着改：验收一颗镜头时，**先问「它有没有达成它在戏里的目的」**，
　 再问「它有没有照分镜拍出来」。后者是检查表，前者才是导演。
　 一颗可以完全照分镜拍出来，而完全没有达成目的 —— 那时要改的是构图，不是提示词的细节。

---

## 一、🔴 第一定律：一颗镜头装不下太多节拍

**在一颗镜头里塞太多表情节拍，模型会往「平均运动」收敛，把它们全部抹平。**
写了睁眼、扬眉、咬下唇，画面上什么都没发生——而且不会有任何报错。

三个版本的对照实验，同一颗震惊戏、同一颗 seed、同样的脸部节拍：

| | 镜头结构 | 对白 | 情绪峰值的 PSNR | 结果 |
|---|---|---|---|---|
| **A** | 一颗 7 秒特写，9 个节拍 | 无 | **37–42 dB** | 脸完全没动 |
| **B** | 拆成三颗 2–3 秒，各一个主节拍 | 无 | **22–23 dB** | **表情全部到位** |
| **C** | 同 B | 加 `<d>` | **19 dB** | 表演幅度再大一些 |

（PSNR 越低表示画面变化越大。42 dB 等于冻结帧。）

**A → B 是主因：拆镜头。** 从 40 掉到 23，绝大部分的效果在这一步。
**B → C 是加成：对白。** 从 23 再到 19，有帮助但不是机制。

### 所以怎么做

```
① 先数节拍。 一颗镜头超过两三个表情节拍就要拆。
② 拆成 2–3 秒的短镜头，每颗一个主节拍。
③ 有台词就写进去（见下），没有也能成立。
```

**切镜本身就是表演**——观众在切点会自动重新读取角色状态，
所以拆开不只是为了让模型执行得到，也是为了让观众看得到。

> 验证：2026-08-26，Ref2VA 243 帧，三版对照，seed 固定。
> 这是**隔离过的**：A→B 只改镜头结构，B→C 只改一句台词。
>
> 旁证：B 站有支纯本地实测是「统一首帧 · 10 种情绪 · **一支 6 秒一种情绪**」，
> 同一个结论——一支只装一种情绪。

### ⚠️ 这条管的是【脸】—— 大肢体动作的节拍密度上限高很多（2026-10-03，武侠测试）

```
徒手武打，双人中远景（两人从头到鞋入镜）、107 帧、无剪点
一颗约 3 秒写了 8–9 拍：直拳 → 闪 → 低踢 → 抬腿避 → 再一拳 → 格挡 → 侧踢 → 被踢退三步 → 逼近
→ 4 份提示词 × 2 seed，8 颗都照顺序打出来，真速度、不是慢动作；动态量在整段动作期间一直维持高档
```
⭐ 被平均掉的是【表情】那种小幅度、要像素才画得出来的节拍；拳脚、重心转移、被打退这类**全身位移**不会。
→ 拆武打戏时不要套「两三拍就拆」—— 一颗 3 秒塞满招式是可行的，拆镜的理由改成【换角度】而不是【节拍太多】。
⚠️ partly：一个专案、一场戏、每份提示词 2 seed；接触（拳脚真的打到）没有逐格验。

### `<d>` 的角色：它偷时间

有台词的镜头表演幅度更大，但机制不是「对白让脸会动」——
**是 H3 把整支影片的时间重新分配，多给了有台词的那一镜。**

同一支 243 帧的四镜影片，只差一句 VO 对白（其余完全相同：同 seed、
同参考图、同 `ref_image_size=max`）：

```
              Shot 1   Shot 2   Shot 3（有台词）   Shot 4
提示词规格       77 帧    48 帧       74 帧          44 帧
无台词           89       43         55 ❌          56
有台词           88       29         84             42
```

无台词版把情绪峰值那镜压缩到 55 帧，比规格少了 19 帧，演到一半就切走。
有台词版给了 84 帧，脸部最大变化 28.5 dB（无台词 30.2 dB）。

**代价在别的镜头身上。** Shot 4 被压到 42 帧之后：

```
无台词：配角在落地窗外还在走动，阳台雨遮、栏杆都保留
有台词：配角完全不存在，落地窗退化成一扇普通窗户
```

Shot 1 建立的场景元素，有台词版没有延续到 Shot 4。

**所以：**
- 要表演的镜头 → 写台词（内心独白也算，写成旁白版）
- 要背景延续性的镜头 → **不要跟台词放在同一支影片里**，或者两版都跑再剪

内心独白的写法：

```
the young woman, in a small unsteady voice that catches once partway through (S1),
says in an off-screen voiceover: <d>[Chinese]……</d>
while her lips remain completely closed.
```

**情绪写在 delivery 栏位，不是写在 `<d>` 里面。**
官方规格：识别语、ID、动作、delivery 都在 `<d>` 外面，`<d>` 内只放语言标签和逐字台词。

**但不要为了表演硬塞台词。** 设计上就不说话的角色（在听、在回避、在生闷气），
拆短镜头就够了——B 组证明没有台词一样演得出来。

⚠️ 背景垮掉这条的信心度低一阶：两支有台词版都掉了配角，无台词版只有一支。
方向一致但 n 太小，不排除是生成变异。

⚠️ 官方无此记载。MiniMax 的 H3 提示词指南（base／ref 两份）完全没有表情章节。
网路上「H3 擅长微表情」讲的多半是 **Hailuo 02／2.3——托管 API 的不同模型**，
而且托管版前面挂了提示词改写器，开源权重这条路没有。

### 沉默的角色

没有台词的角色，**脸部节拍照样可以写**（B 组验证过），但**大肢体更保险**：

| 脸部（风险较高）| 大肢体（很稳）|
|---|---|
| 咬肌鼓起一次 | 鼻子长长呼气，肩膀跟着落下 |
| 眨眼、视线落到地板 | 手抹过裤子 → 抓住后颈 → 头往前垂 |
| 上眼睑全开 | 头往后退三公分 |
| 下唇往内收 | 握着的东西松开、往下倾斜 |

**locomotion（坐起、站立、走向某处）几乎没失败过**，是最可靠的一类。

---

## 二、⛔ 不要写「什么都不变」

```
❌  From 00:04.800 to 00:05.300 nothing about her changes:
    her eyes stay where they are, her mouth stays where it is, her head does not move.
```

这是很强的「不要动」指令，**会外溢到整颗镜头**——结果是该动的地方也不动了。

**那个「还没反应过来」的空档要留，但变成剪接点：**

```
Shot A 收在「动作停止」
── 剪接点 ──          ← 停顿在这里，后制定格要多久有多久
Shot B 从「反应开始」
```

**停顿是剪接的活，不是生成的活。** 交给后制 100% 可控。

> ⚠️ 这条**未隔离**：写了那句的版本同时也有「九个节拍挤一镜」的问题（见 §一），

---

> 后续完整章节（节奏表、镜头数量、表情与微表演、群戏、转场与对照结论）请按需读取 `references/h3-storyboard-full.md` 与 `references/SOURCES.md`。
