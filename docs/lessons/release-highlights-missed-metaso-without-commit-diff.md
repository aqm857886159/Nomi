# 没对比提交历史与供应商种子清单，发版亮点会静默漏掉整家新供应商

> 📎 教训 · 首次记录 2026-12-22 · 状态：✅ 已固化（`scripts/lib/releaseHighlightAudit.mjs` + `scripts/prepare-release-showcase.mjs --audit-highlights` + `scripts/check-release-notes.ts` 对 `>= 0.25.2` 硬拦）
> **触发场景**：切新版本起草 release notes、制作更新亮点弹窗、或写公众号 / X 发版宣发内容时。

**结论**：起草任何版本的发版亮点和宣发物料前，必须运行 `node scripts/prepare-release-showcase.mjs --audit-highlights <上一版 tag> HEAD`，直接对比 Git 提交与 `BUILTIN_VENDOR_SEEDS` / `priceSnapshot.json`，禁止凭记忆或旧草稿挑亮点。

**为什么会踩**：
- `v0.25.1`（`v0.25.0..v0.25.1`）实际上首次内置了完整供应商 **秘塔 AI（Metaso）**（含 `MiniMax-H3`、`MiniMax-H3-Context-IR`、`MiniMax-H3-Regeneration`、`MiniMax-H3-Image`、`HappyWan`、`Seedance 2.0 Mini/Fast/标准版`、`Seedance 2.5`，PR `#1966`/`#1980`/`#1991`/`#1994`），以及 **GPT-6 Luna / GPT-6.1 Terra** 推理档位（PR `#2064`）等核心更新。
- 切版撰写 `v0.25.1.showcase.json` 时只盯着临近发版的模型与更新页 PR（可灵 4.5 Preview、Seedance 2.6、自动时长），没有做全区间提交与供应商种子 diff，结果连 Release 说明和第一版微信封面/文案一起漏掉了「秘塔 AI」。
- 原 `check-release-notes.ts` 只检查标题格式和禁词，看不见「新增了哪家供应商/模型但文案没提」。

**怎么用**：
- 发版前必跑：`node scripts/prepare-release-showcase.mjs --audit-highlights <上一版 tag> HEAD`
- 写完 `vX.Y.Z.showcase.json` 后跑：`node scripts/prepare-release-showcase.mjs --audit-highlights <上一版 tag> HEAD --showcase vX.Y.Z --check`
- 随后按 `docs/release/release-showcase-playbook.md` 同步产出封面（含 `1:1` 实裁）、双轨视频与多渠道发布文案。

**出处**：`v0.25.1` 发布后复盘（`--audit-highlights v0.25.0 v0.25.1 --showcase v0.25.1 --check` 实测抓出 `metaso` 双语漏项）与本 PR `feat/release-highlights-audit-and-media-workflow`。
