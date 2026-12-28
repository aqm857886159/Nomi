# 项目库

打开 Nomi 的第一屏：新建 / 打开项目，另有 Skill、提示词两个页签。

## Sub-features

- 空库：第一屏就是随包的那条片子「冬禾护手霜」——左边「改这行字」，中间片子（点结尾那句 = 改这行字；喇叭 = 放一遍），右边它是怎么来的五句话；右上「新建项目」，旁边的小箭头里有「打开文件夹」。没连模型的人多看见一句「不用注册，不花钱」。
- 有项目时：项目卡网格、「全部 / 本地 / 文件夹」筛选、搜索、右上「新建项目」。
- 页签：项目 / Skill / 提示词。

## How to get to it (user POV)

启动就在这里；在项目里时点顶栏项目名 → 菜单里「回项目库」。

## Driving it with ui.mjs

```bash
node tests/ux/ui.mjs goto library                          # 在项目里会先回项目库；设置弹窗开着会先关
node tests/ux/ui.mjs up --data v0.24.0-library             # 带 3 个老项目起（老用户升级场景）
node tests/ux/ui.mjs shot lib
node tests/ux/ui.mjs snap
```

结果看 `doctor` 的 `where: library`，以及截图里的卡片。

## Gotchas

- 「新建项目」空库、有项目都在右上，走 `newProjectEntry`；「打开文件夹」空库时收在小箭头里，走 `clickOpenFolder`。自己别按文案猜。
- 英文 + 700×720 下，模型提示条第一行文字顶出了条的上沿（2026-11-15 截图所见，没修）。
- 打开已有项目：点卡上的「继续创作」（悬停才显示，`snap` 里有坐标，用 `click 'xy:<x>,<y>'`）；点标题文字不会打开。
- `--data` 只认登记过的夹具名；任意路径会被拒（不碰真实资料）。
