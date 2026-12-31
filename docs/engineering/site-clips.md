# 官网模型页作品片段（转存短片）

模型页作品区放的是从社区原帖截出的 5–10 秒静音循环短片，文件放在 R2 桶 `nomi-site-clips`（不进仓库），由站点 worker 的 `CLIPS` 绑定读取并支持 Range。规则来源：D-1213-model-page-rehost-clips。

- 署名并给原帖链接：作者、平台、播放量、发布日由清单里的 `workUrl` 回 `marketing/content/works/<slug>.json` 取，清单只存截取规格和产物。
- 只截 5–10 秒；成片 16:9、宽至少 480、H.264 + AAC，保留音轨（宫格静音，打开态有声音开关）。
- 不登录任何平台、不碰验证码。B 站和 X 用 `yt-dlp`，YouTube 用 TikHub（密钥只读环境变量 `TIKHUB_API_KEY`，每个视频只请求一次并缓存，总数记在工作目录的 `tikhub/ledger.json`，硬上限 600）。

## 命令（`pnpm run site:clips -- <命令>`）

| 命令 | 作用 |
| --- | --- |
| `add <slug> <原帖地址> <起秒> <止秒> [x,y,w,h] --curation '<JSON>'` | 往 `marketing/content/clips/<slug>.json` 加一条；不给裁切框就居中裁 16:9；**必须带 `--curation`**（见「选片标准」），缺了或任一类判中就拒绝 |
| `build [id…]` | 下载（有缓存不重下）、截取、转码、出封面，写回规格、体积和 sha256 |
| `read-screen [id…]` | 认画面上的字（开头、每一秒、正中、结尾各一帧，macOS 自带的认字），记进清单的 `screen`；`build` 会自动做这一步 |
| `upload [id…]` | 传到 R2；先读回比 sha256，一样就跳过，传完再读回校验，所以可重复跑 |
| `takedown <id> [原因]` | **下架**：删 R2 上的成片、预览版和封面、从清单里删掉这条、记进 `_takedowns.json`（之后 `add` 拒绝同一条） |

中间文件放在环境变量 `NOMI_CLIPS_WORKDIR` 指的目录，不进仓库。

## 选片标准

作品墙只留「这个模型生成的原创作品」。每条短片登记时由审核人逐类判定，命中任一类就不许上墙（已上墙的 `takedown`）：

| 类别 | 键 | 命中情形 |
| --- | --- | --- |
| IP | `ip` | 能认出的版权角色或作品（动画、游戏、特摄、影视），含游戏或影视原画面（标着「原图」的对比图） |
| 音乐 | `music` | 音轨是现成歌曲或翻唱；看原帖标题简介、画面歌词字幕；拿不准就判中 |
| 性暗示 | `sexual` | 内衣、乳沟或臀部特写、衣着暴露的摆拍 |
| 界面 | `ui` | 软件界面、提示词框、教程幻灯片、多图对比表、大段文字，不是作品本身 |
| 名人 | `celeb` | 能认出的真实名人 |
| 弱 | `weak` | 画质差、主体看不清、水印压画面、压着别家 AI 平台的标（Pollo、RHTV 这类，或 Runway 的标压在别家模型的页上；模型自己家的标不算）、画面里标着别的模型名（对比视频只截到一半最常见）、静帧或空画面，不足以代表该模型 |

清单每条的必填字段 `curation`：`{"reviewer":"审核人","date":"YYYY-MM-DD","ip":"none","music":"none","sexual":"none","ui":"none","celeb":"none","weak":"none"}`，六类各填 `none`（未命中）或 `hit`（命中）。门岗 `check-site-works` 遇缺字段、缺类别或任一类为 `hit` 判红；`add` 不带该字段直接拒绝。

**从头到尾是同一个模型。** 对比视频、测评视频最容易截到一半换了模型，只看第一帧看不出来。`build` / `read-screen` 认出别的模型名（含同一家的别的版本号、「其他模型」字样）就报错，`check-site-works` 按清单里的 `screen` 记录判红；没有记录、或记录的指纹和成片对不上，也判红。认字认不出的情形（不写名字就换了画面）仍靠审核人看完整条。写法表在 `scripts/marketing/library/clip-screen.mjs`，新模型上墙时门岗会要求先补它的写法。

## 要求下架时

1. 当天跑 `pnpm run site:clips -- takedown <id> "原因"`。R2 对象即刻删除，`/clips/*` 边缘缓存最长 1 小时（`Cache-Control: max-age=3600`，不设 immutable）。
2. 重新构建官网并发布，格子才会从页面上消失（页面是静态生成的）。
3. 提交 `marketing/content/clips/` 的改动。

## 门岗

`pnpm run check:site` 里的 `check-site-works` 逐条校验清单：id 规范、长度 5–10 秒、宽 ≥480、16:9、sha256 齐全、`workUrl` 必须是同一模型作品文件里的一条、id 不重复、`curation` 齐全且六类都为 `none`。页面生成函数只认清单里的片段，拿不到片段的模型页没有作品区。

## 性能预算与量具

宫格放的是**预览版**（`clips/<id>.preview.mp4`：无音轨、宽 640、约 230kbps（上限 320kbps），每条 ≤450KB，清单里有 `previewBytes` / `previewSha256`），点开才加载带声音的成片（`clips/<id>.mp4`）。`build` 一次产出成片、预览版、封面三份，`upload` 三份一起传，`takedown` 三份一起删。

- 首屏加载（加载完 + 2.5 秒，不含打开态）：1440 宽 ≤3MB，390 宽 ≤2MB。
- 同时在播的视频：桌面最多 4 条，宽度 ≤768 最多 2 条，按「露出面积最大」挑，其余显示封面。
- 用户开了「减少动态效果」或 `Save-Data` 时只显示封面，点开才播。
- 打开态背后的宫格全部暂停；弹层里的片子宽度 ≤ 源宽 ×1.25。

量具：`node scripts/site/clips-wall-probe.mjs [slug …]`（本机跑，需要 playwright 和 `$NOMI_CLIPS_WORKDIR/out` 里的成片）。预算数字写在脚本的 `BUDGETS`，超了退出码 1；`check-site-works` 另外静态卡每条预览版 ≤450KB。

H3 页改前 / 改后（本机 Chromium，2026-12-14）：

| | 改前（宫格直接放带声音成片，进视口就播） | 改后（预览版 + 条数上限） |
| --- | --- | --- |
| 1440 首屏加载字节 | 9.7 MB | 2.57 MB |
| 390 首屏加载字节 | 10.8 MB | 1.63 MB |
| 同时在播 | 1440：5，1024：8，390：6 | 1440：4，390：2 |
| v2 官方播放器（参考） | 1440：2.6 MB，390：11.6 MB，4 个 iframe | — |
