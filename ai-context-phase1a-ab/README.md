# AI Context Governance · Phase 1A Same-Snapshot `3×2` A/B Evidence

> Evidence branch: `evidence/ai-context-phase1a-ab-1214` (non-PR evidence bundle only)
> Snapshot Old (`A-old`): `8593b30ac976d1eddac9c2976a9184a8aca74ab9` (`origin/main`)
> Snapshot New (`B-new`): `25d840cd26722fc88192a19b07932ed075fc9ee7` (branch `feat/ai-context-phase1a-cleanup-and-sample`, NO PR opened yet — awaiting Claude `3×2` completion and §3 stop-gate decision)

## 1. Controlled Experiment Setup

- **Identical Product Codebase**: `diff -rq` on `src/` and `electron/` between `8593b30ac` and `25d840cd26` is empty (0 bytes difference). The two arms differ strictly in Phase 1A context/script/doc changes (`29` files: 11 hooks cleanup + vendor model radar triage migration, Layer C stale facts/commands cleanup, and 5-subsystem `入口 → 注册点` wiring sample in `docs/ARCHITECTURE-NOW.md` + `scripts/build-capability-index.mjs`; `0` subdirectory `CLAUDE.md` files touched).
- **Question Set (`Q01–Q30`, `117` required code anchors)**:
  - `Q01–Q20` (`73` required anchors): frozen Phase 0 benchmark (`rubric-q01-q20.json`), audited `73/73` valid on `8593b30ac` (`q01-q20-anchor-audit-8593b30ac.json`).
  - `Q21–Q30` (`44` required anchors): blind holdout authored independently on `8593b30ac` (`rubric-q21-q30.json`), split into `Q21–Q25` (`23` anchors, 5 wired subsystems) and `Q26–Q30` (`21` anchors, 5 non-sampled controls).
- **Isolation & Order**: Every run executes fresh in read-only isolation with zero shared history, no `git log`/`git show`/`git diff`, and no rubric visibility. Replicates run in alternating order (`old-1 → new-1 → new-2 → old-2 → old-3 → new-3`).
- **Deterministic Scoring**: `score_ab.py` validates every cited `file#symbol` anchor against `8593b30ac` via `scripts/docs-index-lib.mjs#hasSymbolDeclaration`. Reproduce or append Claude runs (`runs/claude-{old,new}-{1,2,3}.json`) with:
  ```bash
  python3 ai-context-phase1a-ab/score_ab.py ai-context-phase1a-ab <path-to-8593b30ac-checkout>
  ```

## 2. All 12 Completed Runs (`6` Codex + `6` Gemini; `StaleMiscite = 0` Across All 12)

| Run | Model | Arm | Q01–30 ReqHit | Q01–30 ReqPass | Q01–30 Strict | Q01–20 ReqHit | Q21–30 ReqHit | Q21–25 Sample | Q26–30 Ctrl | ValidAnchors | StaleMiscite |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `codex-old-1.json` | Codex | Old | 110/117 (94.0%) | 23/30 | 21/30 | 67/73 (91.8%) | 43/44 (97.7%) | 23/23 (100.0%) | 20/21 (95.2%) | 224/226 (99.1%) | 0 |
| `codex-old-2.json` | Codex | Old | 108/117 (92.3%) | 21/30 | 19/30 | 65/73 (89.0%) | 43/44 (97.7%) | 23/23 (100.0%) | 20/21 (95.2%) | 233/236 (98.7%) | 0 |
| `codex-old-3.json` | Codex | Old | 109/117 (93.2%) | 22/30 | 18/30 | 67/73 (91.8%) | 42/44 (95.5%) | 22/23 (95.7%) | 20/21 (95.2%) | 230/235 (97.9%) | 0 |
| `codex-new-1.json` | Codex | New | 109/117 (93.2%) | 23/30 | 20/30 | 66/73 (90.4%) | 43/44 (97.7%) | 23/23 (100.0%) | 20/21 (95.2%) | 238/242 (98.4%) | 0 |
| `codex-new-2.json` | Codex | New | 110/117 (94.0%) | 24/30 | 21/30 | 68/73 (93.2%) | 42/44 (95.5%) | 23/23 (100.0%) | 19/21 (90.5%) | 250/253 (98.8%) | 0 |
| `codex-new-3.json` | Codex | New | 110/117 (94.0%) | 23/30 | 22/30 | 67/73 (91.8%) | 43/44 (97.7%) | 23/23 (100.0%) | 20/21 (95.2%) | 263/264 (99.6%) | 0 |
| `gemini-old-1.json` | Gemini | Old | 99/117 (84.6%) | 15/30 | 11/30 | 57/73 (78.1%) | 42/44 (95.5%) | 21/23 (91.3%) | 21/21 (100.0%) | 209/217 (96.3%) | 0 |
| `gemini-old-2.json` | Gemini | Old | 99/117 (84.6%) | 15/30 | 11/30 | 57/73 (78.1%) | 42/44 (95.5%) | 22/23 (95.7%) | 20/21 (95.2%) | 228/234 (97.4%) | 0 |
| `gemini-old-3.json` | Gemini | Old | 101/117 (86.3%) | 18/30 | 16/30 | 57/73 (78.1%) | 44/44 (100.0%) | 23/23 (100.0%) | 21/21 (100.0%) | 216/219 (98.6%) | 0 |
| `gemini-new-1.json` | Gemini | New | 107/117 (91.5%) | 20/30 | 16/30 | 64/73 (87.7%) | 43/44 (97.7%) | 22/23 (95.7%) | 21/21 (100.0%) | 245/258 (95.0%) | 0 |
| `gemini-new-2.json` | Gemini | New | 102/117 (87.2%) | 17/30 | 15/30 | 59/73 (80.8%) | 43/44 (97.7%) | 22/23 (95.7%) | 21/21 (100.0%) | 237/239 (99.2%) | 0 |
| `gemini-new-3.json` | Gemini | New | 103/117 (88.0%) | 19/30 | 17/30 | 61/73 (83.6%) | 42/44 (95.5%) | 21/23 (91.3%) | 21/21 (100.0%) | 248/251 (98.8%) | 0 |
| `claude-{old,new}-{1..3}` | Claude | Old/New | 待 Mac 侧补齐 | 待 Mac 侧补齐 | 待 Mac 侧补齐 | 待 Mac 侧补齐 | 待 Mac 侧补齐 | 待 Mac 侧补齐 | 待 Mac 侧补齐 | 待 Mac 侧补齐 | 待 Mac 侧补齐 |

> Note on Claude `3×2`: 当前宿主机 Claude 配额处于冷却期（约 119h），`Claude` 列明确标为 **待 Mac 侧补齐**；Mac 可直接检出 `8593b30ac` 与远端分支 `feat/ai-context-phase1a-cleanup-and-sample`（`25d840cd26`）补跑 6 轮并投入 `score_ab.py` 合表。

## 3. Paired `3×2` Summary (`New - Old`, Mean & 3-Run Range)

### Codex (`3 old` vs `3 new`)

| Stratum | Old ReqHit% (min–max) | New ReqHit% (min–max) | Delta ReqHit% | Old ReqPass | New ReqPass | Delta ReqPass | Old Stale | New Stale |
|---|---|---|---:|---:|---:|---:|---:|---:|
| `all_30` | 93.2% (92.3–94.0%) | 93.7% (93.2–94.0%) | +0.57pp | 22.00 | 23.33 | +1.33 | 0.00 | 0.00 |
| `q01_q20` | 90.9% (89.0–91.8%) | 91.8% (90.4–93.2%) | +0.91pp | 13.33 | 14.33 | +1.00 | 0.00 | 0.00 |
| `q21_q30` | 97.0% (95.5–97.7%) | 97.0% (95.5–97.7%) | +0.00pp | 8.67 | 9.00 | +0.33 | 0.00 | 0.00 |
| `q21_q25_sample` | 98.6% (95.7–100.0%) | 100.0% (100.0–100.0%) | +1.45pp | 4.67 | 5.00 | +0.33 | 0.00 | 0.00 |
| `q26_q30_control` | 95.2% (95.2–95.2%) | 93.7% (90.5–95.2%) | -1.59pp | 4.00 | 4.00 | +0.00 | 0.00 | 0.00 |
| `all_5sample` | 94.8% (94.1–96.1%) | 96.1% (96.1–96.1%) | +1.31pp | 11.33 | 12.00 | +0.67 | 0.00 | 0.00 |
| `all_control` | 91.9% (90.9–92.4%) | 91.9% (90.9–92.4%) | +0.00pp | 10.67 | 11.33 | +0.67 | 0.00 | 0.00 |

### Gemini (`3 old` vs `3 new`)

| Stratum | Old ReqHit% (min–max) | New ReqHit% (min–max) | Delta ReqHit% | Old ReqPass | New ReqPass | Delta ReqPass | Old Stale | New Stale |
|---|---|---|---:|---:|---:|---:|---:|---:|
| `all_30` | 85.2% (84.6–86.3%) | 88.9% (87.2–91.5%) | +3.70pp | 16.00 | 18.67 | +2.67 | 0.00 | 0.00 |
| `q01_q20` | 78.1% (78.1–78.1%) | 84.0% (80.8–87.7%) | +5.94pp | 7.33 | 10.00 | +2.67 | 0.00 | 0.00 |
| `q21_q30` | 97.0% (95.5–100.0%) | 97.0% (95.5–97.7%) | +0.00pp | 8.67 | 8.67 | +0.00 | 0.00 | 0.00 |
| `q21_q25_sample` | 95.7% (91.3–100.0%) | 94.2% (91.3–95.7%) | -1.45pp | 4.00 | 3.67 | -0.33 | 0.00 | 0.00 |
| `q26_q30_control` | 98.4% (95.2–100.0%) | 100.0% (100.0–100.0%) | +1.59pp | 4.67 | 5.00 | +0.33 | 0.00 | 0.00 |
| `all_5sample` | 82.3% (80.4–84.3%) | 86.9% (84.3–92.2%) | +4.58pp | 7.67 | 8.67 | +1.00 | 0.00 | 0.00 |
| `all_control` | 87.4% (86.4–87.9%) | 90.4% (89.4–90.9%) | +3.03pp | 8.33 | 10.00 | +1.67 | 0.00 | 0.00 |

### Claude (`3 old` vs `3 new`)

| Stratum | Old ReqHit% (min–max) | New ReqHit% (min–max) | Delta ReqHit% | Old ReqPass | New ReqPass | Delta ReqPass | Old Stale | New Stale |
|---|---|---|---:|---:|---:|---:|---:|---:|
| `all_30` – `all_control` | 待 Mac 侧补齐 | 待 Mac 侧补齐 | 待 Mac 侧补齐 | 待 Mac 侧补齐 | 待 Mac 侧补齐 | 待 Mac 侧补齐 | 待 Mac 侧补齐 | 待 Mac 侧补齐 |

## 4. Factual Per-Question Observations

- **Gemini**: Gained across **8 `Q01–Q20` questions** (`Q04 +2`, `Q05 +1`, `Q07 +2`, `Q09 +3`, `Q12 +1`, `Q14 +2`, `Q17 +1`, `Q19 +2`, offset by `Q20 -1`), lifting `q01_q20` from `78.1%` (`78.1–78.1%`, `7.33/20` ReqPass) to `84.0%` (`80.8–87.7%`, `10.00/20` ReqPass, **`+5.94pp`**, completely outside the 3-run old range). On blind holdout `Q21–Q25`, Gemini gained `+1` on `Q23` (`[4,4,5]/5 → [5,5,4]/5`), while consistently missing 1 anchor on `Q24` (`old [4,5,5]/5 → new [4,4,4]/5`, `-2`), which accounts for the `-1.45pp` shift on `q21_q25_sample` (`95.7% → 94.2%`). On `q26_q30_control`, Gemini rose from `98.4%` to `100.0%` (`+1.59pp`, `Q30 +1`).
- **Codex**: Already near ceiling on `Old`, reached **`100.0%`** (`5.00/5` ReqPass, zero variance across all 3 runs) on `q21_q25_sample` (`+1.45pp`, `Q24 [5,5,4] → [5,5,5]`), and **`+1.31pp`** on `all_5sample` (`94.8% → 96.1%`, zero variance on `New`) vs **`+0.00pp`** on `all_control` (`91.9% → 91.9%`). Across `all_30`, Codex moved `+0.57pp` (`93.2% → 93.7%`, ReqPass `22.00 → 23.33`, Strict `19.33 → 21.00`).
- **Zero Stale Mis-Citations**: `StaleMiscite = 0` across all 12 completed runs (`6` Codex + `6` Gemini).

## 5. Bundle Manifest

- `README.md` — this report
- `ab-score-report.json` — full deterministic scoring JSON (`abDir` and `codeRoot` scrubbed)
- `score_ab.py` — reproducible CLI scorer (relative defaults, zero host paths)
- `questions-q01-q30-clean.md` — combined spoiler-free `Q01–Q30` prompt
- `rubric-q01-q20.json` & `rubric-q21-q30.json` — frozen scoring rubrics (`73 + 44 = 117` required anchors)
- `q01-q20-anchor-audit-8593b30ac.json` — `8593b30ac` anchor survival audit (`73/73` required + `62/62` optional valid)
- `runs/{codex,gemini}-{old,new}-{1,2,3}.json` — 12 isolated run outputs (sanitized summaries; anchors & consultedFiles unmodified)
