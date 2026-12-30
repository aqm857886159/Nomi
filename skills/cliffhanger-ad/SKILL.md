---
name: cliffhanger-ad
description: "吊胃口的广告：片子讲一件大家都想知道答案的事，最大的答案先压着，讲到一小半借个动作把产品带进来十几秒，再接着讲完。产品跟片子讲的事可以不沾边。用户说「先吊胃口」「悬念」「中间插一段广告」「片子讲别的，顺带提一下产品」时用我；要三分钟以上。"
metadata:
  nomi:
    selectable-in-workbench: true
    version: 1.0.0
    available-since: 0.26.0
    label: 吊胃口的广告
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
        zh-CN: 吊胃口的广告
        en: Cliffhanger ad
      summary:
        zh-CN: 讲一件大家都想知道答案的事，答案先压着，中间借个动作带出产品。产品和内容不沾边也能拍，三分钟以上。
        en: "Tell a story people want the answer to, hold the answer back, and slip the product in mid-way on a natural move. Works even when the product has nothing to do with the topic. Three minutes or longer."
      creatorSummary:
        zh-CN: "先抛一件让人好奇的事压住答案，中间借自然动作带出产品，三分钟以上也能让观众看完。"
        en: "Hook viewers with a question, hold the answer back, and slip the product in mid-way on a natural beat."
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
        changes: Nomi writes this workflow for products that have nothing to do with the topic of the film. The order comes from breaking down one public long-form film; no footage, characters or lines are reused.
        evidence:
          - https://github.com/aqm857886159/Nomi/blob/103a944a4231297beda2bf3c585c75b95d74a785/skills/explain-first-ad/SKILL.md
      preview:
        path: assets/cover.png
        type: image
        provenance: illustration
license: AGPL-3.0-only
---

# 吊胃口的广告

片子讲的是一件大家都想知道答案的事，跟产品可以不沾边。最大的答案先压着不说。讲到一小半，借片子里本来就要做的一个动作，把产品带进来十几秒，再接着讲完。

**这种拍法我们只见过一条**，四分多钟，转发的人比点赞的还多。先后次序可以学；成数和秒数都是那一条的，照着来，别当规矩。他问起来，照实说只见过一条，别许诺会火。

## 先认清是不是这一种

- **合适**：产品不好拍、没什么可看的一处，但人人都可能用上。比如一个软件、一家连锁店、一项上门的服务、一张会员卡。
- **产品上有一处特意做的、镜头拍得到**：照 `explain-first-ad` 拍更省，也更短。
- **他要的是让人马上下单，或者不到一分半**：照 `brand-promo` 拍。太短，前面没讲出什么就插广告，人就走了。
- **看病、吃药、保健品、理财、贷款**：不用这一种。这些事要人信得过，片子闹着玩，反而坏事。

要改用别的，先用 `ask_user` 问他，别自己就换了。那几份的地址是 `skill://名字/SKILL.md`。

## 一、一张卡问完

用 `ask_user` 发一张卡，一次问完。能猜的替他猜好，放在选项里。

1. **片子讲哪件事？** 你出两三个题目。每个都要满足：会买他东西的人本来就想知道；答案出人意料，压得住；讲完能让人照着做一件事。选项写题目，下面写一行：压着的答案是什么，是常识还是我猜的。挑一个推荐。
2. **产品要让人记住哪一句？** 只能一句。照他给的资料写两三句让他挑。
3. **要多长？** 他说过就不问。没说，给三分钟、三分半、四分钟，推荐三分半。

题目别碰看病吃药、投资理财，也别拿哪个真牌子开刀。

## 二、写稿子

先定这五样：

- **压着的答案**：一句话。它在第 4 段之前，一个字都不能漏。
- **两个人**：一个懂行的讲，一个替观众问、嘴硬、猜错。你来编，别像哪个真人、哪部片子里的角色。
- **借什么带进来**：片子讲到一半，正好要换个地方，或者要拿个东西。上车、开门、掏手机、换鞋、点菜，都行。产品就在这个动作里。
- **夸张的那个画面**：带产品的十几秒，画面接着片子的题目玩大一点。片子讲咖啡，就让人踩着一颗咖啡豆冲浪。
- **每件事从哪来**：「常识」「他说的」还是「我猜的」。你查不了网，猜的那几句列给他核。没有数的，用画面比大小，别编一个数。

再写这五段：

| 段 | 到几成 | 写什么 | 写坏了会怎样 |
|---|---|---|---|
| 1 吊起来 | 一成多 | 第一句推翻一件人人都信的事，配一个使劲的画面。只说「最后那个你肯定猜不到」，不说是什么 | 不够怪，或者说漏了，后面没人看 |
| 2 先给两份 | 两成半 | 讲两件有用的，每件 15 到 20 秒，各有一处没想到。末尾有人问一句，这句要换个地方才答得了 | 一件都没讲就插广告，人就走了 |
| 3 带进来 | 三成 | 借那个动作，产品进来，只讲那一句，15 到 20 秒。说完切回来，把刚才没说完的那句话接着说完 | 硬说「这就好比我们家的产品」；或者切回来先说一句「言归正传」 |
| 4 说到做到 | 到最后几秒 | 剩下的全讲完，压着的答案放在后半截。再给一份拿了就能用的单子，主动说一处不好的地方，最后说清楚该转给谁 | 广告播完就没料了，人会骂 |
| 5 尾巴 | 最后 4 到 5 秒 | 第 3 段那个夸张的画面再来一下，名字说一遍 | 不放，三分钟看完早忘了是谁家的 |

- 大约 30 秒一处转弯，每一处都是新的；跟着换个大场面。
- 第 3 段和第 5 段加起来，不超过全长一成。别的地方不提产品。
- 产品的介绍页、录屏，一次不超过两秒。

先用 `read_script` 看文稿里有什么，再用 `write_script` 把稿子接在末尾。每一镜只写画面、谁说什么、几秒、怎么接。第几段、几成，是你自己核对用的，不写进去。

## 三、自己查一遍

先读 `pre-shoot-check` 那一份（`skill://pre-shoot-check/SKILL.md`），一条一条查。里头「问了就答」那条，这种拍法故意不马上答，先讲产品也是故意的，只查中间有没有人再提起、有没有讲两遍。

再查自己这几条，不过就改：

| 查什么 | 怎么算过 | 不过怎么办 |
|---|---|---|
| 答案漏了没有 | 把压着的那句答案，在第 1 到第 3 段里找一遍，找不到 | 删掉漏的那句 |
| 广告有多长 | 第 3 段不超过 20 秒，加上尾巴不超过一成 | 删到只剩那一句 |
| 怎么进来的 | 把产品拿掉，那个动作照样要做 | 换一个本来就要做的动作 |
| 接得回去吗 | 切回来第一句，正好接上被打断的那半句 | 照着前半句重写 |
| 播完还有料吗 | 第 4 段里新的事，比第 2 段多 | 把第 2 段的挪过来，或者补 |

查完，对话里只回这几行：题目，压着的答案，多长、几镜，产品第几秒进来、讲几秒，要他核的是哪几句。用大白话说。

停在这里，等他说行。

## 四、拆镜头

参考卡、风格那一句、台词怎么写，照 `workbench-storyboard-planner`。这种片子多留意这几件：

- 两个人各一张卡，衣服不换。产品有照片就建一张卡，**只挂在第 3 段和第 5 段的镜头上**，别处一张都不挂。
- 三分半有四十来镜。`add_shots` 一次最多 40 镜，分两次写，第二次带上第一次回来的方案编号（`operationId`）。
- 广告那十几秒和尾巴，画面里留出角，写「广告」。
- 先只出参考卡；照自查那份「先听一遍再拍」，接一条给他听；他说行，再出第 1 段那一镜。这一镜不够怪，就先改它，别往下做。每一步出来都停下给他看。

## 五、排成片

照 `workbench-generation` 里「时间轴剪辑」那几步做。这种片子多留意两件：

- 进广告和出广告，都用一声响切过去，别用慢慢变暗。
- 用 `add_texts` 加字幕，竖屏把 `y` 填 `0.68`；第 3 段和第 5 段角上加「广告」两个字。

## 做不到的，先告诉他

- 几十镜的声音是各自出的，两个人前后听着会不像。他在意这个，就让一个人从头讲到尾，另一个只演不说。
- 片子长，要花的钱也多。拆完镜头先告诉他一共几镜，价钱他点生成前看得到。
- 片子里讲的事，他要自己核过再发。讲错了，丢的是他的脸。
