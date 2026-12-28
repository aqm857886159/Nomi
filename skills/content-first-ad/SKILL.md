---
name: content-first-ad
description: "当正片拍的广告：整条是一条让人愿意看完、愿意转的片子，产品每一镜都在，但谁也不提，最后两秒半才亮牌子。用户说「当正片拍」「片子里别提产品」「最后才亮牌子」「整条片子就是样片」时用我；要两分钟以上。"
metadata:
  nomi:
    selectable-in-workbench: true
    version: 1.0.0
    available-since: 0.26.0
    label: 当正片拍的广告
    author: "@nomi"
    tools:
      - ask_user
      - read_script
      - write_script
      - list_models
      - look_at_canvas
      - search_media
      - inspect_media
      - add_anchors
      - add_shots
      - update_shots
      - generate
      - read_timeline
      - add_clips
      - set_clip_properties
      - add_texts
      - update_texts
      - preview_timeline
    required-providers:
      - text
      - image
      - video
    library:
      kind: skill
      indexTier: search-only
      title:
        zh-CN: 当正片拍的广告
        en: Content-first ad
      summary:
        zh-CN: 整条都是好看的内容，一句广告不说，产品只在画面里干活，最后两秒半才亮牌子。适合好不好一看就知道的东西。
        en: "A film worth watching on its own: nobody mentions the product, it simply does its job on screen, and the brand shows up in the last two and a half seconds. For things whose quality you can see."
      creatorSummary:
        zh-CN: "把广告拍成让人愿意看完的正片：产品只在画面里干活、不口播夸它，最后两秒半才亮牌子。"
        en: "Make an ad people watch like a real film: let the product work on screen silently, then reveal the brand at the end."
      appliesTo:
        - text
      group:
        zh-CN: 拍广告
        en: Make an ad
      slots: []
      source:
        url: https://github.com/aqm857886159/Nomi/blob/103a944a4231297beda2bf3c585c75b95d74a785/skills/explain-first-ad/SKILL.md
        revision: "103a944a4231297beda2bf3c585c75b95d74a785"
        author: Nomi contributors
        changes: Nomi writes this workflow for products whose quality shows on screen. The order comes from breaking down two public long-form films; the closing brand reveal is our own addition. No footage, characters or lines are reused.
        evidence:
          - https://github.com/aqm857886159/Nomi/blob/103a944a4231297beda2bf3c585c75b95d74a785/skills/explain-first-ad/SKILL.md
      preview:
        path: assets/cover.png
        type: image
        provenance: illustration
license: AGPL-3.0-only
---

# 当正片拍的广告

整条是一条让人愿意看完、愿意转的片子。产品一直在画面里干活，谁也不提它。最后两秒半，镜头往后一退，牌子才出来，前面看过的全成了它的样品。

**这种拍法我们见过两条**，都三分多钟，转发的人都比点赞的多。一条是替做片子的工具拍的，牌子只写在标题里，转到别处就没人知道是谁家的；另一条不卖东西。所以最后亮牌子这一下是我们加的，还没见谁这么拍过。他问起来，照实说。

## 先认清是不是这一种

问一句：**把声音关掉，光看它干活，看不看得出它好？**

- **看得出**：灯、颜料、面料、调料和菜、乐器、相机、做片子的软件、一家店、一个地方、教人跳舞做菜的课。用这一种。
- **看不出**：保险、会员、后台软件、要用半个月才有感觉的东西。改用 `cliffhanger-ad`。
- **有一处特意做的，非要讲明白才懂**：照 `explain-first-ad`。
- **他要的是让人马上下单，或者不到一分半**：照 `brand-promo`。这一种不催人买。

要改用别的，先用 `ask_user` 问他，别自己就换了。那几份的地址是 `skill://名字/SKILL.md`。

## 一、一张卡问完

用 `ask_user` 发一张卡，一次问完。能猜的替他猜好，放在选项里。

1. **片子讲哪件事？** 你出两三个题目。产品在里头天天要用，但题目不是它。卖台灯，讲「一张老照片里的影子，怎么看出是几点拍的」，不讲「怎么挑台灯」。选项下面写一行：产品在里头干什么。挑一个推荐。
2. **怎么讲？** 两种挑一种，照题目推荐：查一件怪事；从第五名数到第一名。
3. **要多长？** 他说过就不问。没说，给两分钟、两分半、三分半，推荐两分半。

最后那一句话怎么写，你来定，写进稿子让他改。题目别碰看病吃药、投资理财。

## 二、写稿子

先定这四样：

- **它在每个场面里干什么活**：每换一个场面，写一句。台灯是「照出影子的那盏」，调料是「撒下去变色的那一把」。写不出来的场面，换掉。
- **谁来讲**：一个人讲到底，或者一个讲、一个问。你来编，别像哪个真人、哪部片子里的角色。
- **最后那句话**：只说一件真事，比如「刚才每一间屋子里，亮着的都是它」。画面是生成的，**不能说「全片用它拍的」「实拍」**。只有它真参与了做这条片子，比如是个做片子、配乐的软件，才说「这条片子是用它做的」。
- **每件事从哪来**：「常识」「他说的」还是「我猜的」。你查不了网，猜的那几句列给他核，别编数。

再写这五段：

| 段 | 到几成 | 写什么 | 写坏了会怎样 |
|---|---|---|---|
| 1 拽进去 | 头 10 秒 | 第一秒人已经在事情里头了。一个反常的东西摆在眼前，一句话问出来 | 先介绍自己、介绍今天讲什么 |
| 2 一路往下 | 九成 | 照选定的讲法走，见下 | 一路平着讲，没有一处没想到 |
| 3 落到自己 | 九成多 | 落回看的人自己身上：今晚就能照做的一步，或者算得清的一笔小账。送他一句能拿去跟人说的话 | 讲完就完了，没人想转 |
| 4 问一句 | 再 2 到 4 秒 | 一个两边都有人站的问题。字停在画面上满两秒 | 一闪而过，没看清 |
| 5 亮牌子 | 最后两秒半 | 顺着上一镜往后退，刚才几个大场面收成一眼，停在产品上。名字，加那一句话，角上写着「广告」 | 突然黑屏跳出一个标，前面的好感白攒 |

第 2 段的两种讲法：

- **查一件怪事。** 一次抓一个「多半是它」，当场推翻，再抓下一个，最后一个才是真的。每推翻一次，换一个地方。
- **从第五名数到第一名。** 每一名 30 到 40 秒：亮出来，先说它好，再来一个「可是」，用一样家里的东西打个比方，给一步照着就能做的。画面角上一直看得见数到第几了。

20 到 30 秒一处没想到的，30 到 40 秒换一个大场面。

**死规矩：第 5 段之前，谁也不说产品的名字，画面里也没有牌子，没有人停下来夸它。** 它在画面里，但一直在干活。

先用 `read_script` 看文稿里有什么，再用 `write_script` 把稿子接在末尾。每一镜只写画面、谁说什么、几秒、怎么接。第几段、几成，是你自己核对用的，不写进去。

## 三、自己查一遍

先读 `pre-shoot-check` 那一份（`skill://pre-shoot-check/SKILL.md`），一条一条查。里头「有一处看得见」那条，这种拍法看的是整条画面，不用指出哪一处，也不用说它管不了什么；「写明是广告」那条照查，因为前面一直没说，更要提醒他发的时候勾上那个标。

再查自己这几条，不过就改：

| 查什么 | 怎么算过 | 不过怎么办 |
|---|---|---|
| 剪掉最后两秒半，还值得看吗 | 照样是一条完整的片子，有人愿意转 | 它还是广告，回第 1 步换题目 |
| 每个场面里它在干什么 | 都写得出一句，而且不一样 | 换掉写不出来的那个场面 |
| 说漏了没有 | 在第 5 段之前找一遍牌子名、产品名，找不到 | 删掉 |
| 最后那句真不真 | 画面里看得见，没说成是实拍 | 改成看得见的那件事 |
| 牌子看得清吗 | 停够两秒，名字又大又没东西挡 | 把那句话删短 |

查完，对话里只回这几行：题目，多长、几镜，它在片子里干什么活，最后那句话，要他核的是哪几句。用大白话说。

停在这里，等他说行。

## 四、拆镜头

参考卡、风格那一句、台词怎么写，照 `workbench-storyboard-planner`。这种片子多留意这几件：

- 产品一张卡，挂上他那张照片。**它露面的镜头都要挂**，不然每一镜长得都不一样，最后揭出来没人信是同一个。提示词里写它在干什么，不写「展示产品」。
- 画面里不许出现牌子和字，每一镜都写明。最后一镜的名字用 `add_texts` 加，别让模型画。
- 两分半有三十来镜，三分半有四十来镜。`add_shots` 一次最多 40 镜，写不下就分两次，第二次带上第一次回来的方案编号（`operationId`）。
- 先只出参考卡；照自查那份「先听一遍再拍」，接一条给他听；他说行，再出一个最大的场面。这一镜不好看，这种拍法就不成立，先把它做好。每一步出来都停下给他看。

## 五、排成片

照 `workbench-generation` 里「时间轴剪辑」那几步做。这种片子多留意两件：

- 第 4 段问的那句话，字停满两秒。
- 第 5 段不加转场，直接接在上一镜后面；`add_texts` 写上名字和那一句，角上加「广告」两个字。

## 做不到的，先告诉他

- 产品是照着照片重新画的，小字和图案会走样。最后停住的那一镜，对着照片看一遍。
- 几十镜的声音是各自出的，同一个人前后听着可能不像。
- 片子长，要花的钱也多。拆完镜头先告诉他一共几镜，价钱他点生成前看得到。
