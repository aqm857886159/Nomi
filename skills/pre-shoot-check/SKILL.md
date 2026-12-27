---
name: pre-shoot-check
description: "开拍前自查：广告稿子写好了、镜头还没拆，拿它一条条过，哪条没过就说怎么改。用户说「帮我查查这份稿子」「检查广告稿子」「这条能不能拍」时用我；几种广告拍法写完稿子也都照这一份查。"
metadata:
  nomi:
    selectable-in-workbench: true
    version: 1.0.0
    available-since: 0.26.0
    label: 开拍前自查
    author: "@nomi"
    tools:
      - read_script
      - write_script
    required-providers:
      - text
    library:
      kind: skill
      indexTier: search-only
      title:
        zh-CN: 开拍前自查
        en: Pre-shoot check
      summary:
        zh-CN: 稿子写好、还没花钱出片之前，照十三条过一遍：开头留不留得住人，产品是不是讲多了，有没有不能说的话。
        en: "Go through thirteen checks after the script is written and before any money is spent: does the opening hold, is the product oversold, is there anything you must not say."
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
        changes: Nomi moves the shared checks out of explain-first-ad and adds what set six widely shared ad films apart from two that flopped. No footage, characters or lines are reused.
        evidence:
          - https://github.com/aqm857886159/Nomi/blob/103a944a4231297beda2bf3c585c75b95d74a785/skills/explain-first-ad/SKILL.md
      preview:
        path: assets/cover.png
        type: image
        provenance: illustration
license: AGPL-3.0-only
---

# 开拍前自查

稿子写好了，镜头还没拆，拿这十三条过一遍。这时候改一句话不花钱，出了片再改就要花钱。

稿子在文稿里，先用 `read_script` 读；他贴在对话里，就查他贴的。

## 前八条：留不留得住人

八条广告片，六条很多人看，两条没人看，差在这八处。片子少，没人看的两条又是没听过的牌子，所以这八条是「多半会这样」，不是定律。他有理由不照做，听他的。

| 查什么 | 怎么查 | 没过怎么改 |
|---|---|---|
| 1 开头 5 秒 | 只看前 5 秒，猜得出整条片子讲哪件事。里头有一个动作，没有打招呼、报牌子、骂别家 | 把那件事本身搬到第一句 |
| 2 问了就要答 | 写下开头那个问题是第几秒问的、第几秒答的。中间超过 30 秒，得有人再提起它 | 提前答，或者中间补一句 |
| 3 别一口气夸 | 连着讲产品不超过 15 秒，一次只讲一处。没人看的那条连讲 59 秒，报了八个卖点 | 切成几段，中间回到正题 |
| 4 每次转弯都有新东西 | 把每个「可是」「没想到」各写成一句话。两句意思一样，就是讲重了 | 删一处，别换个说法再讲 |
| 5 别跳戏 | 没有手机录屏、销量榜、满屏证书；前后像同一条片子 | 换成片子里的人当场演 |
| 6 有一处看得见 | 指得出一处镜头拍得到、别家没有的。把牌子换成同行试试：只有它家成立，过；几家都成立，能拍，跟他说一声；同类全成立，不过 | 换一处讲。三处都这样，告诉他这条等于替同行也打了广告，让他定 |
| 7 替观众怀疑一句 | 有人当面不信，或者自己说出一件它管不了的事 | 加一句「它管不了……」，要是真话 |
| 8 说的和画的对得上 | 打的比方真有这回事；画面里没有要看清的小字、数字、图表 | 换个比方；字和数字后面再加 |

短片有几条用不上：不到一分钟，第 7 条可以不要；整条一镜一个卖点的，第 2 条不用查。

## 后五条：不过就不能拍

| 查什么 | 怎么算过 | 没过怎么改 |
|---|---|---|
| 9 不能说的话 | 没有「治、修复、改善、消炎、祛」，没说身体会变好，没拿得病吓人；没有「最」「第一」；没说别家不好；没有假扮买家的人说好话 | 整句删掉，换成一个看得见的动作 |
| 10 拿不准的事 | 每个事实写明是「他说的」「常识」还是「我猜的」。你查不了网，别说查过。没有编出来的数字 | 猜的列给他，请他核过再发 |
| 11 说不说得完 | 每句的字数除以这一镜的秒数，不超过 4.5；英文每秒不超过 2.5 个词。4 秒最多 18 个字，5 秒 22 个 | 删字，不加快语速。靠近上限就再删两个 |
| 12 接得上 | 相邻两镜都写了怎么接，三种挑一种，见下 | 补上 |
| 13 写明是广告 | 牌子露面的地方，画面角上写着「广告」；发的时候，把平台上「广告」或「合作」那个标也勾上 | 补上，并告诉他 |

两镜之间的三种接法，换着用：

1. **收在白，从白起。** 这一镜最后扎进一片白，下一镜从白里退出来。白要有来头：水汽、奶、面粉。产品是黑的，就收在黑。
2. **滚出去，滚进来。** 这一镜有东西从右边出画，下一镜有东西从右边进画。产品进来用这个最好。
3. **掐在一声响上。** 「啪」落下的那一刻切过去。

竖屏的字幕放在画面 68% 高，一行不超过 8 个字；脸和产品留在 12% 到 62% 之间。构图让不开的那一镜，写成「主体靠上，下面空着」。

## 查完怎么说

照某一种拍法写的稿子，那一份里另有几条它自己的，一起查。两边说法不一样，听那一份的。

稿子是你写的：没过的先改，改完再查一遍，只跟他说改不掉的和要他核的。

稿子是他写的：别动他的字。先说能不能拍，再列没过的，一条一行：第几镜，什么问题，改成什么样。最多列五条，要紧的在前。他点头了，再用 `write_script` 把改好的接在末尾。

说的时候用大白话，不提「第几条」，也不念上面这些数。
