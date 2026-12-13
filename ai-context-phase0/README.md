# Nomi AI 上下文治理｜第 0 期证据包

供无 PR 证据分支 `evidence/ai-context-phase0-1214` 使用。验证基线 `origin/main@4ba46d4430dedd40bd2470f52c8f6540f11cd138`（`2026-12-14T00:54:51+08:00`），固定此提交，不随远端前移。

**给答题者只发 `questions-clean.md`。** 本页、设计卡、报告、标尺和评分文件均留在评分侧，不能把整个证据目录放进答题工作树。

## 目录

README 之外有 7 份材料，共 8 个文件。

| 文件 | 用途 |
| --- | --- |
| [README.md](README.md) | 包清单、隔离规程与复核入口 |
| [questions-clean.md](questions-clean.md) | 唯一可交给模型的题面 |
| [rubric.md](rubric.md) | 判分规则、等价锚点口径和操作说明 |
| [rubric.json](rubric.json) | 标准答案、必答与补充锚点、历史陷阱 |
| [scores-codex.json](scores-codex.json) | Codex 逐题记录及汇总 |
| [scores-gemini.json](scores-gemini.json) | Gemini 逐题记录及汇总 |
| [phase0-report.md](phase0-report.md) | 可转贴 #1924 的脱敏报告 |
| [design-card.md](design-card.md) | 第 0–3 期设计、证据表、回滚与复查清单 |

地图真源为 `docs/engineering/ai-context-map.json`，SHA-256 为 `b85ffce9cb72ecadee3e8250cbd6407e08053aaa54a660f78e83af734f8b3c67`。地图与回填原稿由审计线保管，不在本包。评分 JSON 中的原始题库名和答卷名仅作来源标识。判分以本包 `rubric.json` 为准。

## Mac 侧补齐 Claude 第三列

1. 由协调侧准备独立的干净 detached worktree，固定到上方完整 SHA。用 `git rev-parse HEAD`、`git status --porcelain=v1 --untracked-files=all` 和 `git branch --show-current` 核对，后两项应无输出。证据分支与答题树分离。
2. 额度和工具可用后，启动全新隔离的 Claude 会话，关闭共享记忆与旧对话。题料只读 `questions-clean.md`，允许在固定仓库只读检索。禁止提前读取评分资料、其他答卷或治理讨论。保留模型标识、提交、逐题路径与机制说明，能记录时附所读文件。答完封卷，再核工作树无改动。
3. 独立评分者打开 `rubric.md` 和 `rubric.json`，按题核 `requiredAnchors`、机制、等价导出、禁错项与陷阱。用 `scripts/docs-index-lib.mjs#hasSymbolDeclaration` 核源码或 JSON 声明，YAML 核键，裸路径仅查存在性另计。
4. 分别记录 correct / partial / incorrect，权重为 1 / 0.5 / 0。严格正确率与加权率以 20 题为分母，另报有效符号、必答精确命中（分母 73）、明确误引次数及遗漏。重新汇总逐题结果后补第三列，缺测保留阻塞原因，不用其他模型替代。

**分发边界**　所有仓库路径均为仓库相对路径，包内链接相对本目录。仅交付脱敏材料，敏感信息 0 命中。私有账本与记忆由 Mac 自审，禁止混入答卷或原始日志。
