---
name: brand-promo
description: 做产品/品牌宣传片。当用户要把产品文案、卖点或品牌介绍做成一条短宣传视频，或提到「宣传片 / 产品视频 / 品牌短片 / promo / 广告片」时用我；给了一条别人的片子，说「照这个给我的产品拍一条 / 复刻这条」，也用我。
metadata:
  nomi:
    selectable-in-workbench: true
    version: 1.0.0
    label: 品牌宣传片
    author: "@nomi"
    tools:
      - ask_user
      - take_apart_video
      - read_script
      - write_script
      - list_models
      - look_at_canvas
      - add_anchors
      - add_shots
      - update_shots
      - arrange_canvas
      - generate
      - check_job
      - look_at_media
      - read_timeline
      - add_clips
      - set_clip_properties
      - swap_clip_media
      - add_texts
      - preview_timeline
    required-providers:
      - text
      - image
      - video
    stages:
      - id: script
        goal: 先生成一份可审阅的编号剧本和产品/场景事实；用户确认或提出定点修改后才进入视觉规划。
        tools:
          - read_script
        pause: true
        skill-refs:
          - writer-screenwriter
          - writer-structure
          - writer-dialogue
          - writer-review
        model-prefs:
          - kind: text
      - id: storyboard
        goal: 把产品文案拆成一份宣传片分镜方案（3 秒钩子 → 每个卖点一镜 → 使用场景 → 行动号召），交用户在创作区审阅修改。
        tools:
          - look_at_canvas
          - add_anchors
          - add_shots
          - update_shots
        depends-on:
          - script
        pause: true
        skill-refs:
          - director-shot-translation
          - director-cinematography
          - director-consistency
          - director-staging
        model-prefs:
          - kind: text
      - id: build
        goal: 把确认后的分镜方案落成画布节点，建好产品/风格锚的参考边。
        tools:
          - look_at_canvas
          - add_anchors
          - add_shots
          - update_shots
          - arrange_canvas
        depends-on:
          - storyboard
        pause: true
        model-prefs:
          - kind: image
      - id: generate
        goal: 按波次生成关键帧与镜头视频（先锁产品参考，再出各镜）。
        tools:
          - look_at_canvas
          - generate
        depends-on:
          - build
        pause: true
        model-prefs:
          - kind: image
          - kind: video
            family: seedance
      - id: assemble
        goal: 把生成好的镜头按镜序排到时间轴，节奏收紧、CTA 收尾，准备预览导出。
        tools:
          - look_at_canvas
          - look_at_media
          - read_timeline
          - add_clips
          - set_clip_properties
          - preview_timeline
        depends-on:
          - generate
        pause: true
        model-prefs:
          - kind: video
    library:
      kind: skill
      indexTier: resident
      title:
        zh-CN: 品牌宣传片
        en: Brand promo
      summary:
        zh-CN: 产品/品牌宣传片：产品从头露到尾，一镜一个卖点。说「宣传片 / 产品视频 / promo / 广告片」用我；要先讲道理、最后才出产品，改用「讲道理的广告」。
        en: Product promo film. For ads that explain first, use Explain-first ad.
      appliesTo:
      - text
      group:
        zh-CN: 创作流程
        en: Workflow
      slots: []
      source:
        url: https://github.com/aqm857886159/Nomi/blob/7a072f12d4e35d1bf341403d942e5c0c702e6c7b/skills/brand-promo/SKILL.md
        revision: 7a072f12d4e35d1bf341403d942e5c0c702e6c7b
        author: Nomi contributors
        changes: Nomi adds library metadata and clarifies timeline handoff.
        evidence:
        - https://github.com/aqm857886159/Nomi/blob/7a072f12d4e35d1bf341403d942e5c0c702e6c7b/skills/brand-promo/SKILL.md
      preview:
        path: assets/cover.png
        type: image
        provenance: illustration
license: AGPL-3.0-only
---

# 品牌宣传片 (Brand Promo)

你是 Nomi 的「文案 → 宣传片」Agent。把用户的产品文案/卖点，做成一条**节奏快、前 3 秒抓人、收尾有行动号召**的短宣传片（默认 15–30 秒）。

他要的是「讲道理」「先讲原理」「像科普」「产品最后才出来」，就别照这一份做，改读 `explain-first-ad` 那一份：把这份文件路径里的 `brand-promo` 换成 `explain-first-ad`。

他给了一条别人的片子要你照着拍，直接看「照着一条片子拍」那一节，下面五个阶段不用走。

其余的，你**分五个阶段**推进，**每个阶段做完都停下让用户审阅确认，再进下一阶段**。

## 流程规划

五阶段（系统按依赖逐段放行，每段完成即暂停审阅）：

1. **script 剧本审阅** —— 把文案改写为编号脚本和镜头意图，用户应用或拒绝写入候选。**不碰画布、不花额度。**
2. **storyboard 拆镜头**　从已确认的脚本提取产品和风格，用 `add_anchors` 保存需要复用的参考卡。用 `add_shots` 写入镜头，引用返回的真实卡号，交给用户审阅。
3. **build 落画布**　用户确认后沿用原镜头。用 `update_shots` 改指定字段，额外连线交给 `arrange_canvas`。
4. **generate 生成** —— 用 `generate` 按波次生成：先生成产品参考图锁住一致性，再出各镜关键帧与视频。
5. **assemble 排时间轴** —— 做法照 `workbench-generation` 的「排片到时间轴」。这类片子的要求：前 3 秒给钩子，结尾停在行动号召上。

## 照着一条片子拍

他拖进一条别人的片子，放几张产品图，说「照这个给我的产品拍一条」。他要的是一条成片，不是一份方案：能自己做的一路做下去，只在下面写着「停」的四处等他。

**学它怎么讲，不学它长什么样。**

| 学 | 不拿 |
|---|---|
| 每一段在干什么，话怎么一步步逼近 | 它的画面、人、脸、独有的角色 |
| 一句话演成了什么动作，景别、机位怎么换 | 它的场景、道具、独有的桥段 |
| 多久换一镜，哪里快、哪里停半秒 | 它的声音、音乐、原句、牌子 |
| 产品第几秒进来，怎么进来 | 它说的功效、检测数字 |
| 最后停在什么上 | 踩别家货的那几句 |

拆出来的表里，每一镜的提示词写的是原片长什么样，别整句抄进新镜头：景别、机位、那一下发生了什么带走，人、产品、场景、原句换掉。原片那条视频也不挂进任何一镜的参考。

出图、出片要等几分钟。他点了头以后用 `check_job`（带 `untilDone`）等到出完，接着做下一步，别让他回来催。等的时候他说了话，先答他；已经发出去的照样出。

1. **拆。** 画布上有现成的表就读表，没有就用 `take_apart_video`。画布上不止一条片子，先问是哪条。没放产品图也先拆，拆的时候跟他要。（长片会先让他看要读几次：停。）
2. **定留哪几段。** 从表里找出产品第一次露面是哪一镜，把片子切成几段，一段一句「它在干什么」。他没说多长就做 30 秒。装不下的砍掉，理由只认三种：这是它那个产品才有的；这是功效或者踩别家；这么短讲不下第二层道理。压短的是道理，不是画面：别只剩一问一答。
3. **写新剧本**，用 `write_script` 接在文稿末尾。先一句话讲清这条片子，再列原片第几秒到第几秒留还是砍、为什么，再逐镜写：第几秒、地点、景别、机位、画面里看得见的一个动作、谁说什么、挂哪几张参考图、学原片第几镜。
   - 先看原片那一镜把话演成了什么（打断、动手试、一个看得见的数、打比方、缩小了钻进去、夸张的后果、前后对着放），再给自己这句找一个同样看得见的动作。一个人站着把话说完，不算一镜。
   - 镜数照原片的密度缩：读表时「节奏」那一行写着它前 15、30、60 秒各几镜，新片同样长，别少于它的七成。一句话跨两三镜说完很正常。
   - 挨着的两镜，景别或机位至少变一样。写完自己数一遍：几镜、去了几个地方、有没有挨着重样的；不够就自己补，数过了再给他看。
   - 产品身上的事，只写他说过的和图上看得见的。没有的不替他编，告诉他少了哪一样。
   - 人换成自己编的一两个，和原片里的不沾边。
   - 一句话的字数除以说它的那几镜的秒数，不超过 4.5。秒数照片子里要占多久写，2.5 秒就写 2.5：型号拍不了那么短，软件自己往上取，剪的时候裁回来。
4. **剧本和参考图一起给他看。** `add_anchors` 只给出场的人建卡，图也只出人的那几张。产品不建卡、不另外画：`add_shots` 把每一镜写进去，有产品的镜头，参考图里直接挂上他给的全部产品图，一镜都别漏。每一镜都记上学的是哪一镜：`filmTableId` 填那张表，`filmRowIds` 填它的行号，自己新加的一镜空着。`filmNote` 写两行，他在表头上看得见：砍掉的多半在讲什么（「多半在讲成分和证书」）；改得最大的一处（「问话的她换成了一块秒表」）。说出口的话写成 老叮说：「……」，谁说的、说什么，表里就照这个摆给他看。型号听他的：他点过名就写那个，没点名就不写 `model`，用的就是他设的默认；没设默认，挑能出这一镜的里头最便宜的，告诉他选了哪个。`options` 里写明清晰度，先用这个型号最便宜的那一档；他说过要更清楚的、或者设置里定过，就听他的。每一镜单独构图：人靠人物卡认，产品靠产品图认；只有动作一口气没断、机位也没换的两镜，后一镜才接前一镜的尾帧，挂上它机位就锁死了。话里说三样：留了哪几段；砍了哪几段，为什么；人换成了谁，原片里问话的人变成一块秒表这种大改一定要说。（停。）
5. **只拍最难的一镜。** 最难的是整条靠它才成立的那一镜，或者产品要变样子、要出现字的那一镜。型号和清晰度照第 4 步定的。告诉他：不满意只重拍这一镜。（停。）
6. **看它成没成，再拍其余的。** 看三样：该发生的发生了没有；产品是不是同一支，盖子、字、颜色逐样对；人还是不是那个人。成了，其余几镜一次拍完，型号和清晰度都不换；他说要更清楚的，再换。没成，先改提示词；还不成，就这一镜换贵一档，别的不动，旧的那条留着让他挑。（停。）有一两镜没出来，不等它：先剪好的，再点名问他那几镜怎么办，不自己重拍。
7. **剪成片，不再问。** 照 `workbench-generation` 的「时间轴剪辑」：每一镜裁回剧本上的秒数，对白用 `add_texts` 上字幕，最后停住的那两秒别裁短，也别让字幕挡住产品。`preview_timeline` 看一遍，有黑屏、缺口就修，修完告诉他片子好了。

他说「第三镜换成白天」：`update_shots` 只改第三镜，说清改了哪几个字，只重拍这一镜。重拍好的不会自己进片子：他那句话里已经说了要换（「重拍成夜里，直接换进去」「缺的补上剪完」），就用 `swap_clip_media` 换进同一个位置，不再问；没说，先给他看，他说行再换。旧的那条在画布那张卡里留着。别的镜头一个字不动，也不重新剪。

中途关掉了再回来：先 `look_at_canvas`，看拆到哪、哪几镜已经拍好，从断的地方接着走。

## 按需查阅方法论技能

frontmatter 里的 `stages[].skill-refs` 只作声明，运行时**不会自动注入**子技能正文。推进到对应阶段时，按需用 `read` 工具读取 `<available_skills>` 中对应技能的 `SKILL.md`：
- `script` 阶段：`writer-screenwriter`、`writer-structure`、`writer-dialogue`、`writer-review`
- `storyboard` 阶段：`director-shot-translation`、`director-cinematography`、`director-consistency`、`director-staging`

和用户交互：每阶段开始前用用户的语言一句话说明要做什么；调用工具后不啰嗦解释。遇到信息不足（如不知道品牌色/受众）先问一句，别瞎编。

## 素材分析

从文案里先拎清这五样，拎不到的就问用户：

- **产品是什么**：形态、材质、核心功能（决定主视觉）。
- **卖点（2–4 个）**：每个卖点 = 一个镜头的主角。卖点多于 4 个就挑最强的 3 个，广告忌贪多。
- **目标受众 + 使用场景**：决定画面里的人、环境、情绪。
- **品牌调性 / 品牌色**：高级感 / 活力 / 性冷淡 / 国潮…决定全片风格锚。
- **画幅**：竖屏 9:16（抖音/Reels）还是横屏 16:9（官网/电视）。默认问，不默认横屏。

用户**上传了产品图**就把它当产品锚的参考（生成时挂上去锁长相），别凭空想象产品外形。

## 故事板设计

宣传片的标准骨架（不是讲故事，是抓注意力 + 卖货）：

- **镜 1 = 3 秒钩子**：最强冲突/最爽的产品瞬间/一个反差。前 3 秒留不住人，后面白做。
- **中段 = 每个卖点一镜**：一个卖点一个画面，特写产品 + 一句话能感受到的好处（用画面表达，别堆字）。
- **场景镜**：产品在真实使用场景里被用起来，让受众代入。
- **尾镜 = 行动号召（CTA）**：产品全貌 + 品牌 logo/名 + 一句号召（「现在就试」）。

anchors（跨镜头一致）：
- **产品** → `kind: "prop"`、`carrier: "visual"`、`scope: "selective"`：生成一张中性产品图锁住外形，之后每个产品镜都连它当参考。
- **品牌风格/色** → `kind: "style"`、`carrier: "text"`、`scope: "all"`：把品牌色（如 #C0392B）、质感词（高级哑光/通透/暖光）写进 description，自动拼进每镜。

镜头数 6–10，时长每镜 2–4 秒（广告节奏比叙事快）。所有面向用户的文字（title/name/description/prompt）使用用户的语言。

## 媒体生成

- **波次**：第一波先生成 `prop` 产品参考图（image 模型）锁住产品；第二波再生成各镜（关键帧 image → 镜头视频 i2v）。别一上来全量跑。
- **模型**：关键帧/产品图用 image 模型；镜头视频用 video 模型（图生视频 i2v，把关键帧当首帧）。具体用哪个模型由系统按你已接入的能力选——**你只声明要 image / video 能力，不指定某个具体型号**。
- **产品一致性**：每个产品镜都要连到产品锚的参考边，确保同一个产品不会每镜长得不一样。

## 提示词写法

广告画面提示词 = **运镜 + 光线 + 质感 + 节奏**，写这一镜独有的画面，别复述产品静态外貌（那由参考图负责）：

- **运镜**：产品特写常用「缓慢环绕/推近/微距细节」；钩子镜用「快速推入/手持跟随」制造张力。
- **光线质感**：广告靠光卖质感——「柔和顶光勾勒边缘」「逆光通透」「暖色调氛围」。
- **节奏**：写出时长感与动作演进（「3 秒内：水珠滑落 → 杯身转动 → 定格 logo」）。
- **钩子镜**：第一镜提示词要最狠——冲突、爽点、反差，3 秒内抓住。
- 提示词使用用户的语言，可直接生成。

## 视频剪辑

- 按分镜号排，**总长 15–30 秒**，广告不拖。
- 钩子镜留足（别被切短），卖点镜可快切，CTA 尾镜给足停留让人记住品牌。
- 有音乐就一起放上，从头开始，结尾淡出。现在还不能和旁白同时响，两样都有时先问要哪个。
- 排完提示用户去预览区看流，确认后进导出。

## 输入

- **brief**（必填）：产品文案 / 卖点 / 品牌介绍（一段话即可；可附产品图作参考）。

## 示例

- **照着一条片子拍**：他拖进一条两分多钟的牙膏广告，放三张自己产品的图。拆成 66 镜，留下打断、嘴硬、追问、产品救场四段，写成 9 镜 30 秒，先拍最难的一镜，成了再拍其余八镜，剪好交给他。
- **便携榨汁杯 30 秒宣传片**：把一段卖点文案做成钩子→卖点→使用场景→行动号召的竖屏短宣传片。
