# 新手引导与接入 APIMart

项目库的「新手引导」会打开示例项目「示例：修好一个小机器人」，停在创作页，自动播放一串讲解气泡；模型设置首页的「APIMart」行打开整页的「连接 APIMart」接入页。

## Sub-features

- 新手引导：入口是项目库顶部「新手引导」胶囊（库里有项目时）或空库动作卡「重看一遍引导」；打开示例项目后底部讲解气泡（标题 + 一句说明 +「自动播放中」+「跳过」），右侧 Agent 面板在没连模型时给「连接 APIMart」卡。
- 连接 APIMart 接入页：顶部面包屑「← 项目库 › 连接 APIMart」、三张样片、三个数字（模型数 / 最新一代 / 比官方便宜）+「数字怎么来的」、三步（注册 / 充值 / 建 Key 并复制）、「打开官网」「打不开？」、粘贴 Key 的输入框 + 粘贴钮、「回来后回到：项目库」。

## How to get to it (user POV)

新手引导：回到项目库，点顶部「新手引导」。接入页：项目库右上齿轮 → 设置 →「模型」页签 → 首页「APIMart」那一行（只在还没接过任何模型时有）。

## Driving it with ui.mjs

```bash
node tests/ux/ui.mjs goto tour                   # 项目库点「新手引导」，停在示例项目的第一段讲解上
node tests/ux/ui.mjs snap
node tests/ux/ui.mjs goto library
node tests/ux/ui.mjs goto apimart-connect        # 设置 → 模型 → APIMart 接入页
node tests/ux/ui.mjs snap
```

## Gotchas

- `goto tour` 之后人在示例项目里（`where` 是 `project:creation`），不在项目库；要回项目库再 `goto library`。
- 讲解气泡自动往下播：同一个 `goto tour` 隔几秒截图，看到的段落不同；比对截图时带上时间。
- 已经接过模型的世界（`--vendor fake-apimart`）模型设置首页没有「APIMart」行，`goto apimart-connect` 会红并说明原因——这是对的，不是坏了。
- 「打开官网」「打不开？」开外部网页，全量体检只记目标、不点；Key 输入框不填真 Key。
