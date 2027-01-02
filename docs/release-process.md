# Nomi 开发版与正式版发布流程

## 1. 日常功能开发

每个功能从最新远端主线创建独立分支和 sibling worktree：

```bash
git fetch origin
git worktree add ../Nomi-feature-name -b feat/feature-name origin/main
cd ../Nomi-feature-name
pnpm install --frozen-lockfile --prefer-offline
pnpm dev
```

每个 worktree 必须拥有自己的 `node_modules` 目录，禁止把它软链接/junction 到主仓或其他 worktree，也不能复制其他 worktree 生成的包链接。pnpm store 已经会在机器范围内复用包内容；共享或串仓的链接会把 Electron 解析到旧 worktree，出现“声明 Electron 43.4.1、实际运行 31.7.7”。`pnpm dev`、`pnpm run build` 和 `pnpm run gates` 会在使用前核对声明、安装包、dist 与真实二进制四份身份。

`pnpm dev` 默认把设置、密钥、缓存和项目放进当前 worktree 的 `.tmp/electron-user-data/dev-<port>`，不会读取正式版的 `~/Documents/Nomi Projects`。

开发完成后只跑改到的测试和 `pnpm run lint:changed`；推送时钩子自动过快检，整套检查在云端跑（规则 R11）。

推送任务分支并创建 PR。禁止直接推送 `main`。

PR 合入后运行 `pnpm run delivery:verify-merged -- --expected-sha <SHA>`：收据保留合入 SHA、观察时的 `tip` 和 `relation`，v4 的 `verifiedOnSha` 标明实际通过检查的 main 提交。禁止直推受保护主线。方案状态由作者按实际进度更新，合入后不会自动另开文档 PR。

### 合后立即验 main（核心冒烟第三道防线，2026-09-22）

- 每合入一个 PR，**立刻**跑 `pnpm run delivery:verify-merged -- --expected-sha <merge SHA>`。
- 仅 main push 运行被取消时，才可沿第一父链由首个全绿后继批验。每个合入所需的所有检查与分片都必须成功。非纯文档要求 `Core Flow Smoke (empty)` 成功，`used` 只记录。
- 遇到失败立即停止合并。按输出命令在上次全绿到实际失败提交之间做第一父链二分。基线未知时人工检查近期合入。
- 冒烟红了**不自动回滚**。先看 `core-smoke-evidence-<fixture>` 里的截图和 `outputs/core-smoke/<fixture>/summary.json`，由人决定修还是 revert。

## 2. 生成可安装的开发预览版

在 PR 上添加 `desktop-preview` label，或者手动运行 GitHub Actions 的 `Desktop Preview` 工作流并填写分支名。

工作流会生成：

- `Nomi Preview` macOS Apple Silicon DMG；
- `Nomi Preview` Windows x64 安装包。

Preview 使用 `com.nomi.app.preview` 和 `Nomi Preview Projects`，可以与正式 Nomi 同时安装。Preview 不接收 stable 自动更新。

**配置与稳定版分家（2026-09-21 起真正生效）**：Preview 有自己的 userData（`<appData>/Nomi Preview`）
和自己的项目根（`Documents/Nomi Preview Projects`）。

在这之前这句话**只写在文档里、代码里没有实现**：Electron 的 `app.getName()` 读的是打进 asar 的
package.json 的 `name`（= `nomi`），`build.productName` 不进 asar——两个包共用同一个 `%APPDATA%\nomi`。
appId 分开只让它们能并存安装，数据并没有分家。后果不是理论问题：装一次 Preview 就足以把模型目录升到
新版本号，回到稳定版之后它读得出来、却改不了，设置页显示成一片空白——也就是 09-21 用户报的那次
「重装之后所有模型配置都没了」。分家现在由 `build/electron-builder.preview.cjs` 的 `extraMetadata.name` 落实。

**首次启动会把稳定版那份配置拷一份过来**（`electron/settings/sideBySideInstallSeed.ts`，只在 Preview
自己那份目录还不存在时做一次），之后两边各走各路。带过去的是供应商/模型/映射与各项偏好；
macOS 上密钥的钥匙串条目名随 app 名走，所以密钥要在 Preview 里重新保存一次（设置页会明确标出
「需要重新保存」，不是静默失效）。Windows 的 DPAPI 绑用户账户不绑 app，照常能解。

**发 Preview 时要记得**：`extraMetadata.name` 一改，用户的 Preview 就换了一个 userData。
现在这个名字是 `Nomi Preview`，**不要再改**——改一次等于让所有 Preview 用户的配置「又不见了」。

预览包只用于确认单个 PR 或临时集成分支，不是正式发布源。

## 3. 选择正式版内容与自动版本号 PR

版本号与 `CHANGELOG.md` 变更草稿由 `.github/workflows/release-please.yml`（官方 `googleapis/release-please-action`，仅开草稿 PR，`skip-github-release: true`）自动维护，**不再手建 `release/<版本>` 分支，也不再手改 `package.json` 版本号**。打标签、出安装包、双语 `docs/release-notes/` 和 GitHub Release 仍 100% 归 `desktop-rc.yml` 与 `desktop-release.yml`。

新版按[版本亮点与发版宣发制作手册（全流程）](release/release-showcase-playbook.md)执行 **全量提交普查 → 唯一真源清单与多渠道文案 → 封面与配图 → 双轨视频 → 装机验收与分发**。晋级时沿用原有发布比例与校验和步骤，将清单写入两个平台的更新元数据。

定稿发布 PR 前必跑 `node scripts/prepare-release-showcase.mjs --audit-highlights <上一版 tag> HEAD`（自 `0.25.2` 起 `verify:release-notes` 自动硬拦漏写新增内置供应商），并同步备齐 `2.35:1` / `1:1` 封面、双语循环视频与微信/X 发布文案。

选择单位是完整 PR，不是某几个文件。

1. **发版前先手动跑一次** `gh workflow run release-please.yml`，跑完再往下做（平时每 6 小时自动跑一次，不随合入跑，手上那份可能落后）。它按 `main` 上符合 Conventional Commits 标题的提交更新同一条草稿 PR（分支 `release-please--branches--main` → `main`），同步改好 `package.json`、`.release-please-manifest.json` 和 `CHANGELOG.md` 变更草稿。如需固定成指定版本号（例如攒了 `feat:` 但要发补丁号 `0.25.2`），在一次提交里写 `Release-As: 0.25.2` 页脚即可，不用手改 `package.json`。
2. 准备发版时，检出 `release-please--branches--main` 分支，在同一条发布 PR 上补齐 Nomi 专属发版物料并推送：
   - 按普查结果整理 `CHANGELOG.md` 正式版中文条目（每条附 `#NNN` PR 编号）与双语 `docs/release-notes/vX.Y.Z.showcase.json` + `vX.Y.Z.md`；
   - 补这一版的 Agent 提案收据样本：`pnpm exec tsx scripts/generate-published-receipt-fixtures.mjs HEAD`，再把生成的 `HEAD.json` 改名为 `vX.Y.Z.json`（写入器取自当前提交，与标签名无关；标签要到晋级时才打），并在同目录 README 的命令里加上这一版。漏了它，`projectAgentProposalReceiptStore.test.ts` 的「当前版本要进格式矩阵」会红，门岗推不上去；
   - 补这一版的老用户目录样本：按 `tests/fixtures/old-user-data/README.md` 用这一版的真实函数落一份，升级矩阵自动把它算进去；
   - 切版前对账：这一版每个用户报的问题，真实场景复现完不完整、准不准确、是不是按用户流程走的、有没有复现成功（`docs/engineering-rules.md` R13）。未验证的在 RC 上补跑，补不了就写进发版说明的已知限制。
3. **触发 PR 必过检查（零新增密钥）**：`Release Please` 只使用仓库自带的 `GITHUB_TOKEN`，按 GitHub 防递归规则不会在每次合入 `main` 时重复触发全套 CI（省掉攒批期间的无效构建）。发版前推送上述发版物料后，执行 `gh pr ready <PR 号>`（或在网页点「Ready for review」；若 PR 已非草稿而需重跑，执行 `gh pr close <PR 号> && gh pr reopen <PR 号>`）。`Quality Gate`（含 `Mac Package`）与 `PR Body` 均监听 `ready_for_review` / `reopened` / `synchronize`，全部必过检查会以真实 PR 合并提交直接跑起，无需新增 PAT 或 App 密钥。

发布 PR 仍通过 `pnpm run merge:pr` 进入 `main`。为保持 RC commit 可追溯，release PR 必须使用 merge commit（`--merge`），不能 squash。

### 发版节奏与授权

- **主线好着就发小版本**（0.25.x），不攒着；大版本等它的挡版清单收齐（用户 2026-12-20、2026-12-27「那就是可以去发一些小版本」，取代 9 月的「攒一大批再发」）。丢东西、多扣钱、打不开，有一条就不发。
- 安装包大、更新一次要重下，靠增量更新和瘦身治，不靠少发版。
- **发版要用户点头**（用户 2026-12-25，见 `CLAUDE.md` AUTO；推翻 10-04 的「过完检查就直接发」）：先过完发版前检查（候选版 + 全功能走查 + 审计报告），带着版本号、改了什么、走查结果去问；检查没过就不发，这条优先。公开 issue 回复同样先问。`production-release` 环境的发布审批由协调会话批：先 `gh api repos/<o>/<r>/actions/runs/<run>/pending_deployments` 看清待批环境，再 POST `state=approved`，comment 写明 RC run 和验收结论；批之前候选版验收截图已亲眼看过、合回 main 的收据已到手；子 agent 不自己批。
- **全功能走查是仓库里的 Playwright 脚本**（`tests/ux/` 下，一功能一条场景、自动截图出报告），加了新功能或改了哪块，同一个 PR 里更新对应场景，缺场景的新功能算没做完；每次发版前在候选版上跑一遍。
- 候选版 RC 必须从发布 PR 分支（`release-please--branches--main`）触发（命令行同时带 `--ref` 与 `-f ref=`），否则发布时报 commit 不一致（见教训 [RC 必须在发布分支上触发](lessons/rc-must-be-dispatched-on-the-release-branch.md)）。

## 4. 构建 Release Candidate

在 GitHub Actions 从发布 PR 分支触发 `Desktop Release Candidate`（命令行：`gh workflow run desktop-rc.yml --ref release-please--branches--main -f ref=release-please--branches--main -f version=<X.Y.Z>`）：

- `ref`: `release-please--branches--main`；
- `version`: `<X.Y.Z>`（与该分支 `package.json` 版本号一致，不带 `v` 前缀）。

RC 工作流会：

1. 验证输入版本与 `package.json` 一致；
2. 运行完整 gates、Electron smoke 和真实用户 journey；
3. 构建 macOS arm64、macOS Intel、Windows x64；
4. 保存自动更新需要的 zip、blockmap 和 yml；
5. 生成绑定 commit SHA 与 workflow run ID 的 `release-manifest.json`。

验收以下真实场景：

**新增两道发版硬门（当前待接线）**：

- Windows 真装、升级、卸载矩阵：用户数据分别位于默认位置、自选位置、安装目录。由安装器修复线建设 Windows 作业；未进 main 前标「待接线」，协调必须在 Windows 的隔离测试目录逐格留证，缺任一格不发。不能用 macOS 门岗代替。
- 核心任务真模型评测：起草分镜、批量出图，使用相同输入、模型和参数对比上一正式版，变差不发。分别由起草失败修复线与批量生成卡死修复线留下可重复评测。未接线前由协调在候选包和上一版隔离资料上逐项实测，缺对比证据不发；现有单版本付费通过不能代替回归比较。

其余验收场景：

- 从上一正式版升级，项目和设置不丢；
- 创建、保存、关闭并重开项目；
- 退回上一正式版：用 RC 打开一个旧项目，改几处、存好、关掉，再用上一正式版打开。图、字、时间轴都在，能接着改、存得住，模型设置还在。「设置 › 关于」退回那一行写着「项目和设置都在」，做不到就不发，或者先把打不开的情况写进发版说明；
- 密钥、安全存储、MCP 和单实例；
- 图片/视频生成与任务恢复；
- FFmpeg、MP4 导出和文件选择器；
- macOS 双架构与 Windows 安装包；
- 官网下载和应用内检查更新；
- **Windows 卡顿巡检**（2026-09-24 起必做）：在一台 Windows 机器上，用 RC 那个 commit 构建后跑
  `NOMI_WALK_FOREGROUND_OK=1 node tests/ux/windows-freeze-sweep.walk.mjs --label rc-<版本>` 和同样参数加 `--held`（模拟同步盘 / 杀毒占用）。
  放行变量必须带：「失焦再聚焦」那一步要真焦点，窗口会到前台；不带就不起 App、按退出码 125 跳过，不出报告。
  PowerShell 先执行 `$env:NOMI_WALK_FOREGROUND_OK='1'`，再跑去掉前缀的同一条命令。
  两份 `tests/ux/shots/windows-freeze-sweep/<label>/report.json` 都必须 0 红、0 残留锁，截图亲眼看过。
  原因：v0.22.0 的三个 Windows 专属问题（等待动效着色器在 D3D11 上编译 100 秒卡死、同步盘占用让存盘锁
  永久卡住、导入被清理错误改写成失败）在 macOS 与 Linux CI 上全部测不出来。
- **Windows 上 Agent 真能说话**（2026-09-24 起必做）：同一台 Windows、同一个 RC 构建，配一个真实文本模型，
  新建项目后在生成面 Agent 面板里连发三句——打招呼、「加一个图片节点，提示词写…，先别生成」、「把它的提示词改成…」。
  三回合都要有回复、节点真的建出来并改掉，工具调用无错。原因：v0.22.0 在 Windows 上点发送**没有任何反应**
  （对话身份被补盘符，`docs/fixes/2026-09-24-lane-identity-host-path.root-cause.json`），Mac 上看不出来。
  背景见 `docs/lessons/mac-only-testing-ships-windows-blind.md`。
- **打包产物的命令沙箱 `active:true` 证据**：在打包好的 `.app` 上跑
  `node tests/ux/packaged-sandbox-active.e2e.mjs <打包产物路径>`，留下那一行
  `packaged sandbox active:true …`。沙箱没起来不会崩、不会红，症状只有
  「Agent 每条命令都要我点头」——只有这条证据能在发版前分辨它。
- 每次改动 `videoDepth/` 后也要按下方清单在 Mac 本机 GPU 上核验深度推理。无硬件 WebGPU 的夜跑机无法提供这项证据。
- **真实付费生产矩阵**（用户 2026-09-26 要求）：在 RC 安装包上把这一版改过的每一处用真模型跑一遍，规矩见 `docs/engineering/delivery-and-review.md`「花钱路径的真实验收」。

### 真素材演练发版门

维护者在候选提交上运行 `pnpm run release:real-media-checklist`，将生成的 Markdown 附到 RC 核查记录，逐行填写提交 SHA、机器、结果和脱敏证据位置。[清单脚本](../scripts/real-media-release-checklist.mjs)从入口、共享步骤和素材登记计算演练范围。夜跑跑不了、归这张清单跑的走查列在脚本的 `RELEASE_WALKS`，使用随仓输入的演练也要逐项核验。可用 `pnpm run --silent release:real-media-checklist -- --json` 导出结构化结果。

1. 先跑 `pnpm run release:real-media-checklist -- --check`。它只检查清单和引用是否完整，不执行演练。CI 和普通夜跑没有私有库，不能为私有项签字。随仓项可复用同一 SHA、相同环境的有效证据，缺证据再跑。
2. 私有项由 macOS 发版机主跑。按表在 Windows 发版机同跑涉及编解码、路径、导入导出和性能的跨平台项。两台机器均先设置 `NOMI_REAL_MEDIA_DIR` 指向本机登记素材库，备好 ffmpeg、ffprobe，按表先在当前提交运行一次 `pnpm build`。命令使用 Bash，Windows 可用 Git Bash。另需目录的行按证据栏准备，不能用小样替换私有素材。
3. 先跑[免费走查](engineering/full-walk.md)和对应演练。付费仅在获准使用相应素材、模型及单次硬上限后，在专用机按小额最便宜档执行，逐条显式设置 `NOMI_SPEND_OK=1`，清除 `NOMI_PAID_REHEARSAL`。按需设置 `TEXT_MODEL` 为本机模型显示名、`VISION_MODEL` 为已授权的供应商/模型 ID。小样通过后再按批准范围完成全套，核对调用次数和账单。未授权或缺凭据记未验证，不放行。
4. 核心任务版本对比的免费演练须取消设置 `NOMI_SPEND_OK`。上一正式版与候选版分别构建，`TARGET_ROOT` 指向对应隔离源码副本的绝对路径，`COMMIT` 填该版归档源码的 40 位小写 SHA。每版分别设置 `LOCALE=zh-CN` 和 `LOCALE=en`，每次用新的绝对证据目录 `OUTPUT`。按相同语言成对比较收据，保留比较结果。演练不能替代真模型评测或安装包验收。
5. 私有项缺目录或素材，起步就红。skip、断言失败、缺指标、缺当次报告或证据文件均红。非零退出只接受版本对比器凭完整收据确认的前台护栏单独退出 1，比较器本身必须退出 0。只有应跑的每台机器逐项通过且证据齐全才可晋级。私有素材、凭据和未脱敏记录留在本机。
6. 在 Windows 候选安装包用新资料目录、空白画布与独立本机 ComfyUI 实例走一遍 **连接 → 自检 → 保存参数 → 画布出片**。挑经过节点能力清单确认免费的真实视频工作流，禁用 Partner 节点，让一次排队或执行真实超过五分钟。确认自检仍在等，只停止选中的任务。另跑一次，在 ComfyUI 已受理时关掉 Nomi，产物生成后重开并确认找回原单，查 ComfyUI 请求记录中恢复过程没有新增提交。编辑、保存并重开工作流，确认暴露的参数与画布生成实际送出的输入一致，播放成片并核对时长和画幅。留中英截图、实际提交数、视频规格与两端版本。缺长任务、实机证据或参数读回时该项待验。

RC 发现问题时，在原功能分支或 release 分支修复并重新运行 RC。不要修改已经生成的安装包。

## 5. 晋级正式版

晋级前提交 `docs/release/<主版本>.<次版本>-blockers.json` 与 `docs/release/<主版本>.<次版本>-checkup.json`（如 `0.26-blockers.json`、`0.26-checkup.json`），[体检门岗](../scripts/check-release-nightly-gate.mjs)按 `blockerSchema` 与 `checkupSchema` 核验基线、各层结果、发现项处置及修复 PR 是否已合入候选提交。

晋级前先做「规则体检」，产出一页记录（放 `docs/release-notes/` 同版本目录或 PR 正文）：开头贴 `node scripts/check-rule-aliases.mjs --health --since <上一版 tag>` 的输出（过了复查日的条数、本版增删了哪几条，脚本算，不手数）；这一批逃逸账本（`tests/ux/full-walk/escapeLedger.json`）里的问题，哪些被规则 / 门岗拦住了；哪些没拦住（补上，写清补的是删掉 / 结构 / 门岗 / 文字哪一档）；哪些门岗只会误报（改或删）；这一版改过的规则，各自管住几次、误伤几次、还留不留。对「先查旧决定、比较三条路、逐项查功能去处」这条，每次发版看四件事：第一次推荐有没有被改、谁先提出来的、有没有删错、有没有查了白查；两版之后还是多半由用户先提，就换别的办法，不再加字。

RC 验收通过后：

1. 通过 PR 把 release 分支合入 `main`；
2. 记下成功 RC 工作流页面中的 run ID；
3. 手动运行 `Desktop Release`：
   - `rc_run_id`: 成功 RC 的 run ID；
   - `tag`: `v0.20.0`；
   - `staging_percentage`: 首批比例，默认 `20`，必须为 1–100 整数，`100` 为全量。

正式发布工作流会验证 RC commit 已包含在 `origin/main`，然后：

- 创建不可变版本标签；
- 从指定 RC run 下载原始产物；
- 检查三个公开安装包和更新元数据齐全；
- 生成 `SHA256SUMS.txt`；
- 创建 GitHub Release 并上传同一批已验收产物。

正式发布不会重新构建。

## 6. 发布后直链验收

正式 Release 公开后、对外宣布版本前，必须完成以下检查。不能只检查 HTML 里存在链接，必须真实发起请求并确认没有停在 Releases 页面。

1. 确认 `https://github.com/aqm857886159/Nomi/releases/latest` 指向刚发布的 tag。
2. 分别请求以下 GitHub 直链，跟随重定向后必须返回安装包内容，不能落到 `/releases/latest` 或 `/releases/tag/...` 页面：
   - `https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg`
   - `https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg`
   - `https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-windows-setup.exe`
3. 在 `https://nomiaqm.com/` 和 `https://nomiaqm.com/en/` 实测下载按钮：已知平台应直接请求 `https://nomiaqm.com/download/<平台>`，由我们自己的存储给这一版的安装包（发布后几分钟内抄好；没抄好时跳到 GitHub 上的原文件，也算对）；无法判断 Mac 芯片时应在站内提供三个直链选项，不能把用户送到 Releases 列表。
4. 实测应用更新入口 `https://nomiaqm.com/?download=1&source=app-update&platform=darwin&arch=arm64`，确认只触发一次对应 DMG 下载，并清除一次性查询参数。
5. 检查 `latest-mac.yml`、`latest.yml` 和三个稳定安装包别名都属于本次版本，文件大小非零，下载响应不是 `text/html`。

任一检查失败都不宣布发布完成；先修复 Release 资产或官网路由，再重新执行整套直链验收。

## 7. GitHub 仓库设置

在仓库设置中完成一次性配置：

1. `Settings -> Environments` 创建 `production-release`，设置 required reviewer。
2. 保护 `main`：禁止直接 push，要求 PR，要求 `Quality Gate`、`Mac Package` 和 `PR Body` 通过。
3. `Settings -> Actions -> General -> Workflow permissions` 开启 `Allow GitHub Actions to create and approve pull requests`（已开启；`Release Please` 只用自带 `GITHUB_TOKEN`，不另建 PAT）。
4. 创建 `desktop-preview` label。
5. 不允许 force-push 或删除 release tag。

## 8. macOS 官网直接下载

未签名 macOS 版本无法在应用内直接替换。Nomi 会打开：

```text
https://nomiaqm.com/?download=1&source=app-update&platform=darwin&arch=arm64
```

`arch` 来自桌面主进程真实的 `process.arch`，Intel Mac 会传 `x64`。官网删除一次性参数后立即下载对应 DMG；如果参数无效，则停留在官网并保留普通下载按钮，不把用户丢到 GitHub Release 资产列表。

- RC 前必须运行 `pnpm run feel:nightly`，并确认接触表无未分诊体感发现。


## 9. 分批放和全量

**首批默认 20%**。`Desktop Release` 在原始 RC 产物通过校验之后、上传之前，经唯一入口 `scripts/release-rollout.mjs prepare` 写 `latest.yml` 和 `latest-mac.yml` 的 `stagingPercentage`，并同步两份元数据的 SHA256SUMS；不重建或修改安装包。每台安装由 electron-updater 持久 ID 固定分组，重复检查不会重新抽签。[机制与换版规则](https://www.electron.build/docs/features/auto-update)。

比例只约束应用内 updater 的更新发现。官网、新用户和 tag 手动下载仍可获取新包；未签名 Mac 走官网直接下载也受这个限制。比例不代表实际升级人数。安装目录不能作为项目数据位置的安全保证，仍须通过上面的 Windows 矩阵。

每次发版由发布协调负责：首批后每日运行一次现有 `pnpm run intake:radar`，看报告末尾的「版本健康」。观察窗口为三个 UTC 日历日（日精度，不代表完整72小时，也不会自动按天扩量）。同窗比较新版与上一版，失败率分母为成功+失败，取消和未知另列；每项都写样本数。

用户少，统计上只能排除大的变差，不能证明新版完全没变差。每项先分别给新旧失败率算 Wilson 区间，再合成「新版 − 旧版」的95%区间（Newcombe 1998方法10，无连续性校正）。这样新旧样本少带来的波动都算进去。阈值和每个数的依据统一在 `scripts/lib/intake-radar/health-policy.json`，由协调2026-10-30确定。

- **停止放量**：任一指标新版样本≥10、差值区间下界>0、点估计增加≥5个百分点，并且新版失败来自至少两个不同会话。只集中在一个会话就单列提示，不据此判停；缺sessionId也不能冒充跨会话证据。停止时雷达退出非0。
- **可以全量**：新版窗口内至少三个UTC日期有事件、启动≥10次、唯一主指标image失败率样本≥20、该主指标没有未知结果，且没有任何一项判停。10次启动的依据是旧版每天约47次、20%首批三天约28次，取保守下限10。旧版和次指标不足不额外挡全量。
- **样本不够**：只列以上四项主证据还差多少：观察日期、启动数、image样本、image未知结果。坏缓存代表主指标缺失量未知，也不能全量。此时退出0只表示雷达完成，不能扩量；拉取或输入错误非0，不能称今天健康。

全量结论同时写「image 失败率最多变差 +X 点（95% 上界，n=新/旧）；未覆盖：…」。例如上界+18点，只能说数据尚不能排除18点以内的变差，不能读成“质量正常”或“只会变差一点”。如果旧版完全没有分母，上界保守写+100点并明确无信息，不能排除任何变差。区间针对单项，多个指标一起看不具有总体95%保证；事件也不等于独立用户。

image-edit、video、各能力的疑似本地拒绝占失败比例、更新下载/安装动作、Agent回合都可以触发停止；新版样本不到10时只进「未覆盖」，不挡全量。未覆盖表示这项还没有足够证据，不能当通过；未知结果、缺旧版分母和缺会话身份也另行披露。Agent明确写「Agent 回合（遥测没有这一项）」；安装完成同样没有遥测，动作受理不能替代安装成功证据。

```bash
# 日常雷达（沿用自己的增量缓存）；需要固定比较版本时显式指定
NOMI_HEALTH_NEW_VERSION=0.24.0 NOMI_HEALTH_OLD_VERSION=0.23.2 pnpm run intake:radar
# 调研使用副本，不改变日常雷达的 seenKeys
NOMI_INTAKE_CACHE=/absolute/copied-cache NOMI_HEALTH_NEW_VERSION=0.24.0 NOMI_HEALTH_OLD_VERSION=0.23.2 pnpm run intake:radar
```

遥测只带 major.minor，因此以上参数实际比较 **0.24 / 0.23**，无法区分0.23.2和同系列其他补丁。`<1s + unknown` 是疑似本地拒绝，不能断言原因。更新事件版本是发起动作的当前版本，`install success` 只代表安装动作受理，不能证明升级后启动成功。缺Agent事件必须写「Agent 回合（遥测没有这一项）」。事件数不等于独立用户数；同窗也未控制模型/用户构成，报告是告警信号，不是因果证明。

报告最后一行固定为上述三种结论之一，协调据此决定是否执行全量。两道新硬门证据不全仍保持首批不扩量。已知丢数据、用不了等**严重反馈由协调立即暂停**，不必等待统计显著，也不靠这条判定替代用户反馈。

以下命令默认只读并打印计划。只有明确添加 `--yes` 才改公开资产或发布状态；先核目标再执行。脚本拒绝非 latest、未知/不可变资产状态或无上一稳定版的暂停，不改仓库设置。

```bash
# 全量：两份元数据改为100，同时更新校验和；先打印，再人工执行带--yes的同一命令
node scripts/release-rollout.mjs full --tag v0.24.0
node scripts/release-rollout.mjs full --tag v0.24.0 --yes
# 暂停：标记为pre-release，稳定版的 /releases/latest 回到上一稳定版
node scripts/release-rollout.mjs pause --tag v0.24.0
node scripts/release-rollout.mjs pause --tag v0.24.0 --yes
```

只坏了一块、或只对某类电脑有毛病，先看[怎么先停住](engineering/pause-a-broken-feature.md)，不必停整版。暂停不改yml比例。打开「抢先体验」的人不参加分批，新版一发布就收到；它不是另一条发布通道。已升级的不降级、在途/已缓存下载无法撤回，tag直链仍可下载；官网latest入口也回到上一稳定版（官网自己存的安装包最多晚五分钟跟着退）。官网还存着一份「最新是哪一版」和更新说明，只在它问不到 GitHub 的那一刻给软件用，每五分钟重存一次；全量和暂停带 `--yes` 做完会叫它立刻重存并核对，一分钟内没换成就报红：这时 GitHub 那头已经改好，照报错里那条命令再叫一次就行，不用重跑全量或暂停。公开资产替换不是原子事务：脚本失败立即停止后续放量，由协调读回两份元数据与SHA256SUMS处理，不把部分成功当完成。仓库以后若开启不可变发布，资产重写会拒绝；协调另定独立可变feed或发更高版本，不能临时改设置绕过。

**放坏了用更高版本换版**：暂停当前版 → 修复并验证 → 版本号高于坏版（如0.24.0坏了发0.24.1）→ 按RC和两道硬门完整走 → 新版本首批20%。不能复用坏版版本号或覆盖安装包，让已升级用户滞留。重新发布已暂停版本或自动恢复不在本批范围。
