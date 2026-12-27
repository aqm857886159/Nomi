# docs/plan 索引地图

> 方案/执行文档按**主题**分组的查找表。文件本身保持平铺（彼此有大量路径互链，移动会断链），本表负责「按主题/状态秒定位」。
> 本索引仍有历史存量缺口；查不到时必须继续全量搜索。`check:docs-index` 保证缺口只减不增。
> 跨阶段总纲另见 [`docs/superpowers/plans/`](../superpowers/plans/)；当前主文档是 [Nomi 统一 Agent 总体方案](../superpowers/plans/2026-08-24-unified-agent-master-plan.md)。
> 新增 plan 时**顺手在本表对应主题下加一行**。
> 状态图例：✅ 已交付 ｜ 🚧 进行中 ｜ ⏳ 已拍板·未开工 ｜ 🧊 暂缓/远期 ｜ 📋 方案待拍板 ｜ ⛔ 已废弃 ｜ 📎 交接/日志
> 📋/⏳/🚧 会进交付账本现役区并被每日提醒（`pnpm run ledger:brief`；账本是本地视图，不进 git）；🧊 列出但不催；无标记 = 未登记存量，不打扰。

## 总收敛与交付主轴

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-12-16-spend-a3-migration-design-card.md](2026-12-16-spend-a3-migration-design-card.md) | **A3 附属付费口迁入 ProductionRun**。浏览器读图、工作流认证和模型试跑共用提交与确认流程，断线后可核对原单。 | 🚧 |
| [2026-09-04-nomi-convergence-execution-plan.md](2026-09-04-nomi-convergence-execution-plan.md) | **Nomi 收敛总执行方案**：以 M0–M5 为主轴，统一 Agent/MCP/分镜表/画布/视频/TikHub/真实 Provider/持久化/重启/视觉和 PR 收敛门槛；current baseline `origin/main@8ff53610`，#471 UI 合同与 #474 Skill 修复已合入但主轴未毕业 | 🚧 |
| [2026-09-05-storyboard-table-v6-design-contract.md](../design/2026-09-05-storyboard-table-v6-design-contract.md) | **分镜表 v6 设计合同**（方向 A，用户已拍板）：信息架构、行/锚状态表、参考列规则+六档案槽矩阵、旧版 15 条功能对账、token/选择器契约草案、不做项与验收清单；样张 `docs/design/mockups/2026-09-05-storyboard-table-v6/` | 📋 |
| [2026-09-05-editing-panel-design-contract.md](../design/2026-09-05-editing-panel-design-contract.md) | **剪辑面设计合同**：布局 C′ + 时间轴补齐 11 条（用户 09-05 拍板），四路实施任务书依据 | ⏳ |
| [2026-09-04-main-convergence-follow-ups.md](2026-09-04-main-convergence-follow-ups.md) | Main 收敛后续明细；历史执行拆解，状态以总方案和 current-main 审计为准 | 📎 |
| [2026-09-07-agent-runtime-rebuild.md](2026-09-07-agent-runtime-rebuild.md) | **Agent 运行时重做方案**（用户 09-06 拍板「整体错了就重做」）：重做/保留七对七边界、以 pi lane 为运行时与转录真相源的九层目标架构、模型优先工具契约规范、切换同 commit 删旧与旧数据分档迁移、8 条验收门、6 阶段与在途分支处置、**3 条待拍板岔路**、两条重做期门岗草案 | 📋 |
| [../architecture-review/2026-09-05-agent-mcp-architecture-review.md](../architecture-review/2026-09-05-agent-mcp-architecture-review.md) | **Agent 与 MCP 架构评审**：五个质疑（两张嘴 / 审批过度通用 / MCP 按内部机制命名 / 每轮失忆 / 接模型主路径顺序）逐条 file:line 证实或推翻，含 6 角色评审与 R3 决策对比表；docs-only 待拍板 | 📋 |

## 模型接入 / Onboarding（最大簇）

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-08-31-provider-model-expansion-certification.md](../superpowers/plans/2026-08-31-provider-model-expansion-certification.md) | Superpowers 执行计划：旗舰模型合同、Runway/KIE/fal、生产 canary 与 PR 交付 | 🚧 |
| 2026-09-03 | 导演台外壳对齐参考产品 | 顶栏 / 左栏 / 底栏 / 时间轴 / 机位 HUD / 骨骼页与参考产品逐区对账并改齐 | 已实现（工作区未提交） |

## 模型档案 / Archetype

| 文件 | 一句话 | 状态 |
|---|---|---|

## 生成画布 / 节点系统

| 文件 | 一句话 | 状态 |
|---|---|---|

## Agent / Harness / 助手


| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-10-02-acp-agent-host.md](2026-10-02-acp-agent-host.md) | **右侧面板做开放宿主**：内置 pi 不动，用户自己的 Codex / Gemini / Claude Agent 经 ACP 接入；session/new 交出 Nomi 的 MCP，外部 Agent 的生成先建节点 + 连线、出付费卡即返回；七片切片与待核实清单 | ⏳ |

## 时间轴 / 预览 / 导出

| 文件 | 一句话 | 状态 |
|---|---|---|

## 项目库 / 素材库 / Workspace / 左面板

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-09-04-cross-device-min-energy-redesign.md](2026-09-04-cross-device-min-energy-redesign.md) | **跨设备继续编辑最低能量轨迹**：设置归位、三步同步说明与双机真实验收边界 | 🚧 |

## 应用壳 / 反馈与社区

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-09-04-real-user-test-contract.md](../qa/2026-09-04-real-user-test-contract.md) | **真实用户测试契约与验收报告模板**：Electron/packaged → H/B/E/T/N → 边界 mock → 持久化/重启 → image2 视觉确认 → changed scope raw V8 | 📋 |
| [2026-09-04-main-convergence-follow-ups.md](2026-09-04-main-convergence-follow-ups.md) | current main 收敛后续：Agent/MCP/storyboard/canvas/同步/live provider/durable handoff/架构三期与 image2 gate | 📋 |

## 性能 / 技术地基 / 巨壳拆分 / 管线

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-10-24-dmg-install-window.md](2026-10-24-dmg-install-window.md) | **DMG 安装窗口**（拍板 B 镜头飞入）：文本 / 图片 / 视频三张媒体卡沿弧线飞进「应用程序」（媒体轨颜色、画布节点图标，token 渲染 1x+2x）、128 大图标、卷名去架构后缀、卷图标加角标，窗口里中英「第一次打开被拦」提示；派生图过期由 `check:icons` 拦，真 DMG 走查 `tests/ux/dmg-install-window.walk.mjs` | 🚧 |

## 落地页 / 营销

| 文件 | 一句话 | 状态 |
|---|---|---|

## 版本执行 / 交接（跨主题）

| 文件 | 一句话 | 状态 |
|---|---|---|



- [2026-09-07 设计系统：从值的字典升级为组件的权威](2026-09-07-design-system-component-authority.md) — 上游 D 档方案：Menu(77 处/20 文件手写) / Dialog(32 文件) / Spinner 三个缺失原语的 R20 build-vs-buy 判断（结论：**买 Radix，别自研**）、Mantine 与 Radix 的 R29 四列表（最刺眼一格：`nomiTheme.ts:221` 配好了 `Menu` defaultProps 却零调用）、primitive 实验室新抓到的 `DesignPagination` 无选中态与 Mantine 色板旁路、刀 0-4 分阶段路线与影响面、R3 三条路对比、**七条「不做什么」**。



## 🤖 自动收录（待人工归位）


> 这些链接由 `.github/workflows/docs-autosync.yml` 在 main 上自动补登，只保证「能被搜到」，
> 不代表已归好类。顺手把某一行挪进上面对应主题的表里即可——挪走后本区自然变短。

- [2026-09-08-g1-use-case-suite](2026-09-08-g1-use-case-suite.md)





- [2026-09-09-b2e-streamdown](2026-09-09-b2e-streamdown.md)
- [2026-09-09-storyboard-anchor-policy](2026-09-09-storyboard-anchor-policy.md)
- [2026-09-17-local-transcription](2026-09-17-local-transcription.md)
- [2026-09-17-mcp-launcher-ownership](2026-09-17-mcp-launcher-ownership.md)
- [2026-09-20-t7-resource-recovery-decision](2026-09-20-t7-resource-recovery-decision.md)
- [2026-11-28-s-g-auto-model-explicit](2026-11-28-s-g-auto-model-explicit.md)
- [README](anchor-real-evidence/README.md)
- [input](anchor-real-evidence/official/input.md)
- [README](storyboard-anchor-policy-evidence/README.md)
- [2026-09-28-site-libraries-seo](2026-09-28-site-libraries-seo.md)
- [2026-09-28-version-cards](2026-09-28-version-cards.md)
- [2026-10-04-director-3dbox-phase3](2026-10-04-director-3dbox-phase3.md)
- [2026-10-04-node-quick-actions-batch1](2026-10-04-node-quick-actions-batch1.md)
- [2026-10-04-unified-undo-design-card](2026-10-04-unified-undo-design-card.md)
- [2026-10-05-agent-aspect-ratio-semantic](2026-10-05-agent-aspect-ratio-semantic.md)
- [2026-10-05-mcp-official-sdk](2026-10-05-mcp-official-sdk.md)
- [2026-10-06-test-routing](2026-10-06-test-routing.md)
- [2026-10-07-ledger-one-file-per-entry](2026-10-07-ledger-one-file-per-entry.md)
- [2026-10-08-shell-redesign](2026-10-08-shell-redesign.md)
- [2026-10-08-update-reminder](2026-10-08-update-reminder.md)
- [2026-10-09-mcp-host-migration](2026-10-09-mcp-host-migration.md)
- [2026-10-10-docs-site](2026-10-10-docs-site.md)
- [2026-10-10-mcp-migration-consent-and-leftovers-direction-check](2026-10-10-mcp-migration-consent-and-leftovers-direction-check.md)
- [2026-10-11-clip-reference](2026-10-11-clip-reference.md)
- [2026-10-12-agent-permission-two-tiers](2026-10-12-agent-permission-two-tiers.md)
- [2026-10-16-manuscript-plan-own-run](2026-10-16-manuscript-plan-own-run.md)
- [2026-10-18-design-lab-macos-ci](2026-10-18-design-lab-macos-ci.md)
- [2026-10-18-shot-table-node](2026-10-18-shot-table-node.md)
- [2026-10-19-creation-ai-rewrite](2026-10-19-creation-ai-rewrite.md)
- [2026-10-21-select-to-iterate](2026-10-21-select-to-iterate.md)
- [2026-10-23-d2-pointer-spend-card](2026-10-23-d2-pointer-spend-card.md)
- [2026-10-23-project-delete-to-trash](2026-10-23-project-delete-to-trash.md)
- [2026-10-23-skill-prompt-library-layout](2026-10-23-skill-prompt-library-layout.md)
- [2026-10-24-push-gate-ci](2026-10-24-push-gate-ci.md)
- [2026-10-26-agent-capability-roadmap](2026-10-26-agent-capability-roadmap.md)
- [2026-10-27-agent-persona](2026-10-27-agent-persona.md)
- [2026-10-29-director-layer-in-page](2026-10-29-director-layer-in-page.md)
- [2026-10-29-installer-keep-user-files](2026-10-29-installer-keep-user-files.md)
- [2026-10-29-project-location-owner.direction-check](2026-10-29-project-location-owner.direction-check.md)
- [2026-10-29-project-location-owner](2026-10-29-project-location-owner.md)
- [2026-11-04-preview-narrow-panels](2026-11-04-preview-narrow-panels.md)
- [2026-11-07-agent-param-eval](2026-11-07-agent-param-eval.md)
- [2026-11-08-model-surfaces-board](2026-11-08-model-surfaces-board.md)
- [2026-11-09-agent-conversation-stick-to-bottom](2026-11-09-agent-conversation-stick-to-bottom.md)
- [2026-11-09-min-window-dialog-clip](2026-11-09-min-window-dialog-clip.md)
- [2026-11-15-archetype-single-entry](2026-11-15-archetype-single-entry.md)
- [2026-11-15-onboarding-board](2026-11-15-onboarding-board.md)
- [2026-11-15-spend-ask-split](2026-11-15-spend-ask-split.md)
- [2026-11-16-agent-writes-params-seam](2026-11-16-agent-writes-params-seam.md)
- [2026-11-17-cost-step1-estimate](2026-11-17-cost-step1-estimate.md)
- [2026-11-17-generation-scope-one-home](2026-11-17-generation-scope-one-home.md)
- [2026-11-17-unverified-usable](2026-11-17-unverified-usable.md)
- [2026-11-22-gen-chain-s4](2026-11-22-gen-chain-s4.md)
- [2026-11-22-nomi-entry-topbar](2026-11-22-nomi-entry-topbar.md)
- [2026-11-22-test-world-owner-only](2026-11-22-test-world-owner-only.md)
- [2026-11-24-ux-simple-ux6-direction-check](2026-11-24-ux-simple-ux6-direction-check.md)
- [2026-11-26-direction-check-model-settings-surface](2026-11-26-direction-check-model-settings-surface.md)
- [2026-11-26-layer-split](2026-11-26-layer-split.md)
- [2026-11-28-evidence-r2-offload-plan](2026-11-28-evidence-r2-offload-plan.md)
- [2026-12-05-agent-model-thinking](2026-12-05-agent-model-thinking.md)
- [2026-12-05-retire-old-models](2026-12-05-retire-old-models.md)
- [2026-12-06-t-text-preregistration](2026-12-06-t-text-preregistration.md)
- [2026-12-13-e-edit-slice2b-transcript](2026-12-13-e-edit-slice2b-transcript.md)
- [2026-12-15-spend-price-single-owner](2026-12-15-spend-price-single-owner.md)
- [2026-12-23-timeline-look-clips](2026-12-23-timeline-look-clips.md)
- [2026-12-23-timeline-look-states](2026-12-23-timeline-look-states.md)
- [2026-12-24-canvas-text-blocks](2026-12-24-canvas-text-blocks.md)
- [2026-06-24-model-param-consistency-invariant](2026-06-24-model-param-consistency-invariant.md)
- [P2-versioning-markers-interop](2026-09-09-competitive-response-plans/P2-versioning-markers-interop.md)
- [2026-12-20-prompt-assist-and-autocomplete](2026-12-20-prompt-assist-and-autocomplete.md)
- [2026-12-20-self-written-narrowing](2026-12-20-self-written-narrowing.md)
- [2026-12-20-w7-skill-routing-and-tiering](2026-12-20-w7-skill-routing-and-tiering.md)
- [2026-12-22-agent-edit-verbs](2026-12-22-agent-edit-verbs.md)
- [2026-12-23-agent-timeline-no-ask](2026-12-23-agent-timeline-no-ask.md)
- [2026-12-23-draft-shots-no-self-redirect.direction-check](2026-12-23-draft-shots-no-self-redirect.direction-check.md)
- [2026-12-25-agent-stale-write](2026-12-25-agent-stale-write.md)
- [2026-12-27-return-last-frame](2026-12-27-return-last-frame.md)
