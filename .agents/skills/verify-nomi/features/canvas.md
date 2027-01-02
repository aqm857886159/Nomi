# 生成画布

生成工作区的画布视图：底部正中加节点条，左下缩放簇，选中节点后节点下方出生成框（提示词 + 底栏）。

## Sub-features

- 加节点条：图片 / 视频 / 声音 / 文字 / 剪辑 | 导入 / +（更多种类）。
- 左下缩放簇：适应视图 / − 百分比 + / ⋯ 视图选项。
- 选中节点 → 生成框（宽 600）：加参考、提示词、快捷预设；底栏 = 模型｜方式｜参数｜高级设置（有才出）· 提示词预设 / 翻译 / Nomi 优化 · 生成。方式是单独一格：视频只有图标，图片带字。

## How to get to it (user POV)

项目里点顶栏「生成」，顶栏「画布 ↔ 列表」切到画布；点加节点条上的「图片」新建一个节点，它会自动选中。

## Driving it with ui.mjs

```bash
node tests/ux/ui.mjs goto canvas                 # 没项目就新建一个，切到生成 · 画布
node tests/ux/ui.mjs goto canvas-node            # 选中（没有就加）一个图片节点，底栏点得到
node tests/ux/ui.mjs goto canvas-node video
node tests/ux/ui.mjs click 'aria:适应视图'
node tests/ux/ui.mjs fill 'css:[data-prompt-box] .ProseMirror' '远景，雨后天台'
node tests/ux/ui.mjs read "document.querySelector('[data-prompt-box] .ProseMirror')?.textContent"
```

## Gotchas

- 1280×800 下新建图片节点后，生成框底栏落在底部「时间轴」条下面（2026-11-15 实测：模型芯片中心点上最顶层是时间轴条），点不到也截不到。`goto canvas-node` 照人的做法逐档缩小画布直到底栏露出来；自己点底栏前先看它是不是被盖住。
- 「适应视图」会把节点放大到占满高度，生成框反而更靠下——别拿它当「让底栏露出来」。
- 点节点正中可能点到「参考图生图」这类入口；选中节点点左上角（出口就这么点）。
- 生成框只有选中的那个节点有；点画布空白处会取消选中、生成框消失。
- 默认隔离实例没钥匙；要验证生成，按 README 用 `--vendor fake-apimart` 起窗口后再点。

### 画布入口清点与取消排队探索

在本工作树完成 `pnpm run build` 后，将 `$walkEvidence` 设为工作树外独立证据目录的绝对路径，再用 Node 24 运行：

```powershell
node tests/ux/full-walk/canvas-exploration.walk.mjs --out $walkEvidence --mode normal
node tests/ux/full-walk/canvas-exploration.walk.mjs --out $walkEvidence --mode queue --seed 687
node tests/ux/full-walk/canvas-exploration.walk.mjs --out $walkEvidence --mode queue --seed $seed --path $replayPath
node tests/ux/full-walk/canvas-exploration.walk.mjs --out $walkEvidence --mode decline
node tests/ux/full-walk/canvas-exploration.walk.mjs --out $walkEvidence --mode settle --seed 687 --runs 1 --path '0:2'
```

- `normal` 从空合成画布选中图片节点，填写提示词并生成，验证假供应商收到请求、画布显示产物，再把产物放到时间轴。固定路线可用同一条命令重走。可传 `--locale en`。
- `queue` 用全新的 10 镜合成分镜，按界面生成并确认，把假供应商已接的任务保持在处理中。由 fast-check 决定什么时候打开任务中心、展开/收起和取消排队。取消后若界面增加了完成数，则记录计数反例。每次探索或缩短都重新创建隔离工程。
- `decline` 从同一批次报价卡点「取消」，回项目库等待保存后比较原稿、分镜方案和画布。关窗后核对假服务的工作请求数。目录和余额探测单独记数。
- `settle` 重放指定取消路线，放开假服务的在途响应，在同批任务行核对原编号、解码图和磁盘上的运行及结果，确认取消项保留、没有多发，并核对任务中心和分镜底栏完成数。
- `exploration.json` 保存第一次失败和缩短后失败的候选目录、`seed`、`path`、次数。重放要用同一构建、语言和证据中的 seed/path。退出码 0 代表走到目标检查且未见该错误，1 为产品反例，2 为前提不全、没走到取消或运行错误。
- `walk.json` 记每屏由可见 DOM 扫出的可命中控件、同一渲染窗口里实际收到的可信点击、该屏 PNG 和未点项。分母是在已拍状态扫描到的控件实例，同一实例跨截图仍算一个。延迟出现、被遮挡、没有 DOM 角色的入口和系统菜单需要另走；整份清单使用独立合成工程。
- 本入口向自己的 Electron 渲染窗口发送 Playwright 鼠键。系统级焦点、原生对话框与共享桌面的原生拖放需要单独取证。走查通过 full-walk 的网络闸及回环假供应商。启动时和收尾后核对五层网闸与隔离模型目录，真供应商的出站尝试即使被拦截也按走查故障退出 2。故障阶段和可用截图记在 walk.json。正向须在新片段中看到同一张原图。批量须看到同一批排队行变为已停、获号的在途镜头继续轮询，并核对批次和顶部完成数。缺少证据记为未覆盖。
