# W-FFMPEG611：Windows 真机上 main 与 #1944（统一 FFmpeg 6.1.1）对照

> **2026-12-14 补证：下面「切镜检测 0 刀」的结论已撤回，见 [`report-addendum.md`](report-addendum.md)。**
> 用协调方指定的素材重测，6.1.1 报 7/7 刀；纯色素材上 6/6 刀且与 Mac 逐位一致。上一轮那份素材的指纹（6,616,559 B）与同命令重建结果（32,395 B）不符，现象无法复现。导出与导入两张表的结论不受影响。

**结论：不通过。**（切镜检测部分作废，导出 / 导入部分仍成立）

导出、导入两条都正常，速度也没退（最大差 +2.5%，在 10% 线内）。但**「镜头切点检测」在 6.1.1 上静默返回 0 刀**：同一份素材、同一支滤镜串，main 出 7 刀，6.1.1 出 0 刀，而且不报错、界面拿到的就是「没有切点」。这不是慢，是坏。

---

## 一、两边各是什么

| | main（基线） | #1944（对照） |
|---|---|---|
| 分支 HEAD | `0df69684b`（`origin/main`） | `ce9ae204f`（`chore/unify-ffmpeg-611`，验收入口） |
| 构建 | `pnpm install --frozen-lockfile` + `pnpm run build` 成功 | 同左，成功 |
| 构建戳 `dist-electron/build-stamp.json` | `e669df79c2…` | `52fe5af225…` |
| 随包 ffmpeg 版本首行 | `ffmpeg version N-92722-gf22fcd4483 … 2000-2018` | `ffmpeg version 6.1.1-essentials_build-www.gyan.dev … 2000-2023` |
| 随包 ffmpeg SHA-256 | `c8abc49e7be62dde8e12972af373959e0076a7b8dc8040eb45978e0608f8781e` | `04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00` |
| 随包 ffmpeg 字节数 | 64,458,752 | 82,797,568 |
| `ensure-ffmpeg-binary.mjs --verify-only` | 不适用（无此脚本） | 通过：`ffmpeg-static 6.1.1 (win32-x64, GPL-3.0-or-later, b6.1.1) verified` |

**SHA 是否和 PR 写的一致**：PR 正文只给了 macOS 两个架构的 SHA，`win32-x64` 没写数字，写的是「由 `ensure-ffmpeg-binary.mjs` 双 SHA 校验」。所以对的是脚本里钉死的值——`sha256: 04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00`、`bytes: 82797568`（`scripts/ensure-ffmpeg-binary.mjs` 第 83–84 行）。实测二进制与这两个值完全一致。

**两边可比吗**：`git diff --stat df9495f411bd..origin/main -- electron/export electron/assets electron/video package.json pnpm-lock.yaml` 输出为空。也就是说 #1944 基线之后 main 只动了门岗与 Agent 线，导出 / 导入 / 检测三块的代码两边一致，差异可以归因到随包二进制。

---

## 二、三件事的实测（同一台机器，各 3 次，同一份素材）

素材指纹见 `harness/fixtures.md`（两边跑之前都核对过 SHA-256）。30 秒时间轴 = 两段 15 秒 1080p30 素材 + 中间 30 帧 dissolve；导出成 870 帧 = 900 − 30，转场重叠确实进了过滤图。

| 事 | main 三次（ms） | 中位 | #1944 三次（ms） | 中位 | 差 | 成败 | 产物核对（两边一致部分） |
|---|---|---|---|---|---|---|---|
| 导出 30 秒含转场时间轴 → MP4 | 5283 / 5291 / 5398 | 5291 | 5231 / 5247 / 5290 | 5247 | **−0.8%** | 6/6 成功 | 1920×1080 / 30fps / 870 帧 / 29.00 s / h264 + aac |
| 导入 10-bit HEVC 素材（转码归一化） | 1330 / 1344 / 1339 | 1339 | 1391 / 1373 / 1360 | 1373 | **+2.5%** | 6/6 成功 | 都转成 h264 / 300 帧 / 10.005 s / aac |
| 镜头切点检测（16 秒 8 段硬切） | 887 / 880 / 893 | 887 | 222 / 209 / 213 | 213 | **−76%（假象）** | **3/3 失败** | main：7 刀 @ 2/4/6/8/10/12/14 s；#1944：**0 刀** |

判据逐条对：
- 「比 main 慢 10% 以上」——没有。最差一条是导入 +2.5%。
- 「有任何一次失败」——有。检测 3 次全是 0 刀，且 main 同素材 3 次都是 7 刀（不是抖）。
- 所以结论写不通过。

导出体积另有 +1.1%（22,590,706 B → 22,832,803 B），帧数、时长、编码、档位都没变。记一笔，不算失败项。

**检测那条「快 76%」是假的**：0 刀时第二趟（按 pts 点名拼联系表）根本不会跑，所以只花了检测那一趟的时间。真修好后这个数会回到 800 ms 量级。

---

## 三、回归在哪：不是阈值松一点，是 `scene` 分数换了刻度

同一帧、同一支 `select='gt(scene,0.1)'`，两版打出来的分数差约 50 倍：

| 切点时刻 | 4.1（main 随包） | 6.1.1（#1944 随包） |
|---|---|---|
| 2 s | 0.529267 | 0.009598 |
| 4 s | 0.695105 | 0.009816 |
| 6 s | 0.425813 | 0.010350 |
| 8 s | 0.581017 | 0.009824 |
| 10 s | 0.503311 | 0.009762 |
| 12 s | 0.439710 | 0.010222 |
| 14 s | 0.654212 | 0.009403 |

产品阈值是 `SHOT_CUT_DETECT_THRESHOLD = 0.1`（`electron/video/detectShotCuts.ts`）。6.1.1 上整段最高分 0.023，**没有任何一帧能过 0.1**，于是 `select` 全部滤掉、`metadata=print` 一行不吐、解析器拿到空串、函数正常返回「0 刀」。全程退出码 0，没有错误，没有日志。

再换一份更接近真实镜头的素材（1080p 实拍风格画面之间硬切）复核，方向一致：4.1 那一刀的分数是 `1.000000`，6.1.1 是 `0.021082`。

两件事要分清：

1. **不是我的脚手架或隔离实例造成的**。绕过产品直接命令行跑同一支滤镜串，结果一样（`-vf "select='gt(scene,0.1)',metadata=print:file=-"`，6.1.1 的 stdout 是 0 字节，4.1 是 430 字节、7 行 `lavfi.scene_score`）。
2. **不是 #1944 改了检测代码**。这一版对 `detectShotCuts.ts` 只改了一行注释（`随附 ffmpeg 4.4` → `ffmpeg-static b6.1.1`），实现与 main 一致。变的是二进制。

---

## 四、门岗为什么没拦住

- `electron/video/detectShotCuts.test.ts` 只测纯函数 `parseShotCutOutput`，喂的是写死的 `REAL_STDOUT`（分数 0.673689 / 0.520391 / 0.630627），**从来不启动 ffmpeg**。输入是字符串常量、输出与二进制无关，所以换 binary 后它必然还是绿（这条是**推断**：按用例内容判定，没有在 6.1.1 上单独实跑这个文件）。
- 唯一会真跑的 `electron/video/shotCutSheetAlignment.realMedia.test.ts` 要本机 1.38 GB 真素材（`NOMI_REAL_MEDIA_DIR`），CI 上没有这份素材，这条腿在 CI 里不执行。它第 141 行的断言（`appliedThreshold` 上的刀数 > 0）本来正好能拦住这一条。
- 一句话：**换二进制这件事，验的是「文件对不对、版本对不对、许可证对不对」，没有验「它算出来的分数还是不是那个量纲」。**

一个可能的补法（交你们定，不是我的拍板）：把「一段固定 2 秒硬切素材，`buildDetectFilter` 必须出 ≥1 刀」做成随包二进制自检的一条，挂在 `ensure-ffmpeg-binary.mjs --verify-only` 或 gates 上。这样下次换 FFmpeg 是在门岗红，而不是等创作者点了「检测镜头」看到「没有切点」。

---

## 五、这次覆盖了什么、没覆盖什么

**覆盖了**：两个包各自构建成功；两边随包二进制版本、SHA、字节数；导出 / 导入 / 检测三条产品路径各 3 次，含产物 ffprobe 核对（编码、分辨率、帧数、时长、音轨）。

**没覆盖**（如实标）：
- **没打安装包**（NSIS / `audit-package.mjs --from-report`），也没更新 `win32-x64` 预算基线。这次只到 `pnpm run build` 产物。
- **没点界面**：三件事都是走产品主进程模块 + 随包二进制，不是鼠标点。界面导出闭环 W1 任务 2 已经验过（出图 → 时间轴 → 预览 → 导出 MP4 能播），这一卡关心的是二进制替换，故没有重复点。
- **没跑真素材腿**：这台机器没有 1.38 GB 的真实素材目录，用的是自造但可复现、含硬切与 10-bit HEVC 的素材（指纹在上）。
- **没验证 macOS 侧**，也没跑 `pnpm run gates` 全量（不在这张卡的判据里）。

---

## 六、复现方式

```
# 1) 素材（只生成一次，两边共用）
bash harness/gen-fixtures.sh

# 2) 每个包各跑三件事，各 3 次（--repo 指向那一版的仓库根，先 build 过）
#    脚手架文件名带 .txt 只为不触发仓库 lint，跑之前 `mv ab-run.cjs.txt ab-run.cjs`
electron harness/ab-run.cjs --repo <仓库根> --op export --reps 3 --out <证据目录> --label main
electron harness/ab-run.cjs --repo <仓库根> --op import --reps 3 --out <证据目录> --label main
electron harness/ab-run.cjs --repo <仓库根> --op detect --reps 3 --out <证据目录> --label main
```

`raw/` 下是六份原始结果（`main-*.json` / `p1944-*.json`），已去掉本机路径。`harness/ab-run.cjs.txt` 是测量脚手架本身（改成 .txt 后缀只为不触发仓库 lint，去掉 .txt 即可直接跑），只 require 各版 `dist-electron/` 里的真实模块，不重写被测逻辑。
