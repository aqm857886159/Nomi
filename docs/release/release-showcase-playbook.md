# 版本亮点与发版宣发制作手册（全流程）

> 目的：杜绝凭记忆漏掉核心功能或新供应商（`v0.25.1` 曾漏写新增内置供应商「秘塔 AI」），并把 **亮点普查 → 内容写作 → 封面配图 → 视频制作 → 验收分发** 收成一套可复用的标准发版流程。

## 1. 全量提交与能力普查（先扫再写，禁止凭记忆）

定稿发布 PR（`release-please--branches--main`）前，必须先跑仓库自动化亮点普查，拉出相对上一正式版的**全部**新增供应商、新增模型快照与用户可见提交：

```sh
node scripts/prepare-release-showcase.mjs --audit-highlights <上一版 tag> HEAD
# 若已写好清单，追加 --showcase vX.Y.Z --check 校验覆盖率
node scripts/prepare-release-showcase.mjs --audit-highlights <上一版 tag> HEAD --showcase vX.Y.Z --check
```

- 从普查输出中筛选真正影响创作者的核心亮点（优先级：新内置供应商 / 新主流模型 → 计费与稳定性关键体验 → 核心工作流交互改进 → 反馈修复）。
- 普查按每个 PR 相对第一父提交的文件差异分类。只有改动 `src/` 或 `electron/` 产品文件的 PR 才是候选，测试、夹具、设计实验室、文档、脚本、门岗和 CI 不算。逐条对照 PR 差异确认用户能做什么，分支名只辅助分组。
- 从 **`0.25.2`** 起，`pnpm run verify:release-notes` 自动对正式亮点清单强制核查：相对上一正式版新增的每一家内置供应商（`BUILTIN_VENDOR_SEEDS`）必须在 `zh` 与 `en` 两侧均被点名，漏写直接判红。

### 从 v0.25.3 起逐条核对 PR

在 `CHANGELOG.md` 的最新正式版（`## vX.Y.Z`）列表中给每条变化标明 PR，例如 `- 导出时片段交界处不再闪白。（#2193）`。一条涉及多个 PR 时逐个列出，如 `（#2193、#2198）`，不写范围。未发布草稿、历史段和 v0.25.2 不补号。

`--showcase vX.Y.Z --check` 和 `verify:release-notes` 共用核对逻辑。后者按上一正式 tag 到本版 tag（未打标用 HEAD）核对，只有 CHANGELOG 也要通过。缺号、找不到对应合并或仅改工程文件都会报错。对照输出路径删掉工程项或改引实际交付的 PR，再核对双语文案。文件范围只能证明存在产品改动，不能证明具体效果。

编号只写在 CHANGELOG。清单、生成的 Markdown 和应用弹窗共用纯产品文案，禁止把编号粘进去。

## 2. 唯一真源清单与多渠道内容写作

1. **只写一份产品真源**：`docs/release-notes/vX.Y.Z.showcase.json`（真实版本、双语短标题；不写日期，发版时 `release-rollout` 自己写，CHANGELOG 标题也不写日期、一句话创作收益、2–4 张亮点卡、分组改进和有依据的反馈修复；禁用内部工程术语）。
2. **校验并导出双端**：
   ```sh
   node scripts/prepare-release-showcase.mjs vX.Y.Z --export-markdown docs/release-notes/vX.Y.Z.md
   node scripts/prepare-release-showcase.mjs vX.Y.Z --export-changelog-json
   node --test scripts/prepare-release-showcase.node-test.mjs
   pnpm run verify:release-notes
   pnpm run build:site   # 把图和短片同步进 marketing/assets/changelog/，连同 worker/mediaAssetSizes.ts 一起提交
   ```
3. **基于同一份真源衍生全渠道宣发文案**（零夸大、零虚构功能、保留创作者口吻）：
   - **微信公众号**：3 个备选标题 + 54 字内摘要 + 完整长图文（标明图 1/2/3 插入位 + 老用户应用内升级 & 新用户下载指引）；
   - **微信群通知短版**：5 条以内直奔重点，带直链与反馈入口；
   - **微信朋友圈短文案**：2–3 句人话节奏，配 `1:1` 或 `2.35:1` 封面直发；
   - **X / 海外宣发短帖**：英文主版本亮点 + 实拍视频/封面配图，拒绝营销腔。

## 3. 封面与配图制作

| 物料 | 尺寸与格式 | 关键要求 |
|---|---|---|
| 应用内主图封面 | `16:9` / `16:10`，WebP `< 600 KB` | 主体靠上，底部给标题留空；确认裁到 `21:9` 仍清晰 |
| 公众号头条封面 | `1800×766`（`2.35:1`），PNG | 核心标题/品牌徽标全部落在居中 **`766×766`（`1:1`）安全区** 内，必须实裁验证转发卡片 |
| 公众号正文配图 | `1280×720` / `1280×800`，PNG | 转 PNG 直传公众号编辑器，避免 WebP 压缩损失 |
| X / 海外横图 | `16:9`（`1600×900`），PNG | 英文文案与界面截图对齐 |

- **素材原则**：优先使用真机界面实景与真实模型成片高清合成；如需 AI 氛围插画封面，先经 ChatCut `submit_image` 估算积分并经确认后再生成（未登录或用户拒付费时走真机合成路线）。
- **目视复核**：每张封面与 `1:1` 裁切图产出后必须亲眼 Read 复核，确保零裁切、零接缝、零重叠。

## 4. 发版宣传视频制作（双轨）

- **轨 A · 应用内循环片（`docs/release-notes/vX.Y.Z/{zh-CN,en}/hero.mp4`）**：
  - 真实项目录屏或模型成片与真画布合成，首尾对齐、静音 H.264、**< 3 MB**，配套同名 WebP 封面；
  - 统一经 `node scripts/prepare-release-showcase.mjs --compress recording.mov docs/release-notes/vX.Y.Z/{locale}/hero` 压缩校验。
- **轨 B · 外宣发布短片（15–45 秒，有声）**：
  - 对标 TapNow / LibTV 等顶尖视频产品发布节奏：前 3 秒直接给最强新模型实拍画面与真画布动作，紧接发前估价/核心工作流对比，结尾清晰版本号与 `nomiaqm.com`。

## 5. 装机双语核验、正式发版与全渠道分发

1. **应用内验收**：Design Lab 的 `update-reminder` 屏逐一核对 `release-showcase-{zh,en}-light` / `dark` / `ready-zh-dark`；检查放大灯箱、键盘切换、`Esc` 分层关闭、减弱动态效果、断网与运行中任务防误重启；RC 包从「设置 › 关于 › 版本亮点」重看本版。
2. **随 RC 提交**：清单、素材、生成的同名 Markdown 与（可选）宣发复核记录一并提交到发布 PR 分支（`release-please--branches--main`）；晋级时 Markdown 漂移会中止。
3. **发布后直链与宣发同步**：核对双端更新元数据与下载直链通过后，按同一份定稿同步推送微信公众号、微信群、朋友圈与 X 账号。

## 已发布样例

[0.25.1 清单](../release-notes/v0.25.1.showcase.json) 已随 `v0.25.1` 切版转为正式清单（中英文主宣传片 `hero.mp4`、封面 `hero.webp` 与两张双语亮点卡按语言存放在 `docs/release-notes/v0.25.1/{zh-CN,en}/`）。注：`v0.25.1` 发布后通过本手册新增的 `--audit-highlights` 补查发现遗漏了新增内置供应商「秘塔 AI（Metaso）」，自 `0.25.2` 起已由 `verify:release-notes` 自动硬拦。
