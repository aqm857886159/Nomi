# 随包片子与接入 APIMart

第一屏的「改这行字」、有项目时顶部的「新手引导」，打开的都是随包片子「冬禾护手霜」那个项目，停在预览；模型设置首页的「APIMart」行打开整页的「连接 APIMart」接入页。

## Sub-features

- 随包片子：改过的那份还在就打开它，删掉了才给一份新的；片子里有三段画面、一条配乐、七句字，一共 426 格。
- 连接 APIMart 接入页：顶部面包屑「← 项目库 › 连接 APIMart」、三张样片、三个数字（模型数 / 最新一代 / 比官方便宜）+「数字怎么来的」、三步（注册 / 充值 / 建 Key 并复制）、「打开官网」「打不开？」、粘贴 Key 的输入框 + 粘贴钮、「回来后回到：项目库」。

## How to get to it (user POV)

随包片子：空库点「改这行字」；库里有项目时点顶部「新手引导」。接入页：项目库右上齿轮 → 设置 →「模型」页签 → 首页「APIMart」那一行（只在还没接过任何模型时有）。

## Driving it with ui.mjs

```bash
node tests/ux/ui.mjs goto first-film             # 从项目库打开随包片子，停在预览
node tests/ux/ui.mjs snap
node tests/ux/ui.mjs goto library
node tests/ux/ui.mjs goto apimart-connect        # 设置 → 模型 → APIMart 接入页
node tests/ux/ui.mjs snap
```

## Gotchas

- `goto first-film` 之后人在那个项目里，不在项目库；要回项目库再 `goto library`。
- 已经接过模型的世界（`--vendor fake-apimart`）模型设置首页没有「APIMart」行，`goto apimart-connect` 会红并说明原因——这是对的，不是坏了。
- 「打开官网」「打不开？」开外部网页，全量体检只记目标、不点；Key 输入框不填真 Key。
