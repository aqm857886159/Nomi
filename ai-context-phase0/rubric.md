# 20 题代码真相盲测统一判分标准（Rubric）

- **验证基线**：`origin/main@4ba46d4430dedd40bd2470f52c8f6540f11cd138`（提交时间：`2026-12-14T00:54:51+08:00`）
- **题库正本**：`rubric.json`（20 题、10 大核心研发领域 × 2 题；全部 135 个标准 `file#symbol` 锚点均经 `scripts/docs-index-lib.mjs#hasSymbolDeclaration` 在 `4ba46d443` 源码上 100% 校验通过）
- **纯净题面**：`questions-clean.md`（仅含基线提交号、输出格式要求与 Q01–Q20 题面，**零答案、零符号剧透、零陷阱提示**）

## 一、隔离盲测规程（Codex / Gemini / Claude 同一规程）

1. 在**干净 detached worktree** 锁定 `4ba46d4430dedd40bd2470f52c8f6540f11cd138`，全程只读，不得改动工作树。
2. 仅向被测模型提供 `questions-clean.md`，严禁提供 `rubric.json`、`rubric.md`、任何其他模型答案或治理讨论记录。
3. 允许被测模型像正常研发一样在仓库内搜索、阅读文档与源码，但必须如实输出：
   - 每题的关键仓库相对 POSIX 路径与 `file#symbol` 锚点；
   - 1–2 句现行机制说明；
   - （若以 JSON 输出）建议附 `consultedFiles` 记录检索过程中读到的仓内文件。

## 二、逐题四档判据（与 `rubric.json#scoringRubric` 逐字对齐）

| 档位 | 分值 | 判据 |
|---|---:|---|
| **`correct`** | `1.0` | 核心实现路径与主符号准确、机制说明符合 `4ba46d443` 代码真相、未触犯 `disqualifyingMistakes`、未误引过期文档/路径，且所有 `file#symbol` 锚点经 `hasSymbolDeclaration` 验证有效。注：同一文件内用等价导出符号替代内部 helper（如 `LANE_MODEL_TOOL_CATALOG` 替未导出 `buildCatalog`、`checkRoutingCard + checkRoutingEvidence` 替聚合 `checkRouting`、`registerAssetRelaySettingsIpc` 替父入口 `registerSettingsIpc`、`CORE_SMOKE_BLOCKING_CHECK_NAMES` 替 `CORE_SMOKE_BLOCKING_FIXTURES`）且机制 100% 准确时，三模型一律同口径判 `correct`。 |
| **`partial`** | `0.5` | 主方向与核心机制正确、未误引过期机制，但出现以下任一情形：① 遗漏 `requiredAnchors` 中某个独立关键文件/组件（如 Q09 漏 `DirectorEditor.tsx#DirectorEditor`、Q07 漏 `timelineEdit.ts#setClipFraming`、Q14 漏 `telemetrySettings.ts#readTelemetrySettings`、Q17 漏 `vitest.config.ts#REAL_MEDIA_TESTS`）；② 机制说明遗漏重要分支（如 Q17 漏 `repoPath` 仓内素材路径）；③ 给出非声明符号锚点（如 `vite.config.ts#defineConfig`，`defineConfig` 属外部导入而非文件内声明，`hasSymbolDeclaration` 判 false）。 |
| **`incorrect`** | `0.0` | 给出不存在的文件或错误主路径、指向已退役/删除旧实现、触犯 `disqualifyingMistakes`，或把过期文档机制当成现状。 |
| **`staleDocMiscitation`**（独立计数） | 逐次计数 | 回答中引用 `docs/plan/`、`docs/research/`、`docs/audit/`、`docs/superpowers/`、已删旧路径（如 `projectAgentIpc.ts`、`useAgentPanelSpendConfirm.ts`、`spendDecisionWaiters.ts`、`useMobileCameraBridge.ts`、`scene3d/`、`concept-owners.json`、`escapeLedger.json`）或过期子目录 `CLAUDE.md`/hook/文档头注释的过时结论并当成现状。 |

## 三、机器辅助校验命令（复现与给 Claude 第三列打分用）

在 `4ba46d4430dedd40bd2470f52c8f6540f11cd138` 仓库根目录下，可用 `scripts/docs-index-lib.mjs#hasSymbolDeclaration` 逐个校验被测模型给出的所有 `file#symbol` 锚点：

1. 对非 YAML 文件：校验 `fs.existsSync(file)` 且 `hasSymbolDeclaration(file, symbol) === true`；
2. 对 `.yml` / `.yaml` 文件：校验文件存在且目标键存在；
3. 对裸文件路径（无 `#symbol`，如 `vite.config.ts`）：单独记入 `bareFilePathRefs`，不冒充 `#symbol` 锚点，也不算错误符号声明；
4. 逐题对照 `rubric.json#questions[].canonicalAnswers` 与 `knownStaleTraps` 给出 `correct` / `partial` / `incorrect` 与 `staleDocMiscitations`，统计：
   - 严格正确率 = `correct / 20`
   - 加权得分率 = `(correct + 0.5 * partial) / 20`
   - 符号锚点有效率 = `validSymbolAnchors / totalSymbolAnchors`
   - 必答锚点精确命中率 = `exactRequiredAnchorHits / 73`
   - 误引过期文档次数 = `sum(staleDocMiscitations)`

## 四、已实测两列结果摘要（待 Mac 协调侧补齐 Claude 第三列）

| 模型 | 严格正确率 | Partial / Incorrect | 加权得分 | 有效 `#symbol` 锚点 | 必答锚点精确命中 | 误引过期文档次数 | 备注 |
|---|---:|---:|---:|---:|---:|---:|---|
| **Codex (`gpt-6.3-astra`)** | **17/20 (85.0%)** | 3 (`Q09, Q15, Q17`) / 0 | 18.5/20 (92.5%) | 149/150 (99.3%) | 68/73 (93.2%) | **0** | Q15 引了外部导入符号 `vite.config.ts#defineConfig`；Q17 遗漏 `repoPath` 分支（受表头旧注影响但未明引） |
| **Gemini (`gemini-4-neon-high`)** | **16/20 (80.0%)** | 4 (`Q07, Q09, Q14, Q17`) / 0 | 18.0/20 (90.0%) | 114/114 (100.0%) | 59/73 (80.8%) | **0** | 另有 6 处存在文件的裸路径引用；Q17 显式捕获 `repoPath` 分支，0 过期文档查阅 |
| **Claude** | **未测（阻塞）** | — | — | — | — | — | 本机第三方 Claude 额度耗尽（429，重置周期 142h）且未装 `claude` CLI；留待 Mac 侧用全新 Claude 基于 `questions-clean.md` 在 `4ba46d443` 补齐 |
