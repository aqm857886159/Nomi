# 官网模型页作品片段（转存短片）

模型页作品区放的是从社区原帖截出的 5–10 秒静音循环短片，文件放在 R2 桶 `nomi-site-clips`（不进仓库），由站点 worker 的 `CLIPS` 绑定读取并支持 Range。规则来源：D-1213-model-page-rehost-clips。

- 署名并给原帖链接：作者、平台、播放量、发布日由清单里的 `workUrl` 回 `marketing/content/works/<slug>.json` 取，清单只存截取规格和产物。
- 只截 5–10 秒；成片 16:9、宽至少 480、H.264 + AAC，保留音轨（宫格静音，打开态有声音开关）。
- 不登录任何平台、不碰验证码。B 站和 X 用 `yt-dlp`，YouTube 用 TikHub（密钥只读环境变量 `TIKHUB_API_KEY`，每个视频只请求一次并缓存，总数记在工作目录的 `tikhub/ledger.json`，硬上限 600）。

## 命令（`pnpm run site:clips -- <命令>`）

| 命令 | 作用 |
| --- | --- |
| `add <slug> <原帖地址> <起秒> <止秒> [x,y,w,h]` | 往 `marketing/content/clips/<slug>.json` 加一条；不给裁切框就居中裁 16:9 |
| `build [id…]` | 下载（有缓存不重下）、截取、转码、出封面，写回规格、体积和 sha256 |
| `upload [id…]` | 传到 R2；先读回比 sha256，一样就跳过，传完再读回校验，所以可重复跑 |
| `takedown <id> [原因]` | **下架**：删 R2 上的视频和封面、从清单里删掉这条、记进 `_takedowns.json`（之后 `add` 拒绝同一条） |

中间文件放在环境变量 `NOMI_CLIPS_WORKDIR` 指的目录，不进仓库。

## 要求下架时

1. 当天跑 `pnpm run site:clips -- takedown <id> "原因"`。R2 对象即刻删除，`/clips/*` 边缘缓存最长 1 小时（`Cache-Control: max-age=3600`，不设 immutable）。
2. 重新构建官网并发布，格子才会从页面上消失（页面是静态生成的）。
3. 提交 `marketing/content/clips/` 的改动。

## 门岗

`pnpm run check:site` 里的 `check-site-works` 逐条校验清单：id 规范、长度 5–10 秒、宽 ≥480、16:9、sha256 齐全、`workUrl` 必须是同一模型作品文件里的一条、id 不重复。页面生成函数只认清单里的片段，拿不到片段的模型页没有作品区。

## 性能基线（H3 页，本机 Chromium，2026-12-14，网络不限速）

| | v2（官方播放器） | v3（转存短片） |
| --- | --- | --- |
| 首屏同时在解码的视频 | 4 个 iframe（第三方页面） | 1440 宽 5 个，1024 宽 8 个，390 宽 6 个（都是进视口才播） |
| 页面加载完的总字节（含全部已播片子） | 1440：2.6 MB；390：11.6 MB | 1440：9.7 MB；1024：12.2 MB；390：10.8 MB |
| 第三方播放器 / iframe | 4 | 0 |

1440 宽首屏字节比 v2 多，原因是每条 1–1.5 MB 的成片整条被拉下来循环播放。脚本只在格子进视口时播放、打开弹层时暂停背后的格子。
