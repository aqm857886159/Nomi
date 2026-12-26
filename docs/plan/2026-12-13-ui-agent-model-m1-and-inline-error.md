# 设计卡：Agent 模型切换器 M1（单层分签 + 品牌标 + 内联推理 + 搜索）与面板内联错误条（UI-2 + UI-3）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

改动名：Agent 模型切换器 M1（UI-2）与面板内联错误条（UI-3） | 线/负责人：`ui-agent-model-error` | 类别：[新界面]

> **2026-12-13 范围拆分与定稿更新**：UI-3（面板内联错误卡）已拆出至独立 PR #1928；本 PR (#1915) 专注交付 UI-2（Option M1）+ 全量单源品牌图标 + 图片/视频默认「自动选 / Auto」`IconSparkles`（登记于 `docs/design/nomi-design-system.md` §6），拍板合同落新板 `docs/design/boards/2026-12-13-agent-model-m1/AgentModelM1.board.json`（原 12-05 `AgentModelThinking.board.json` 保持零改动）。

## 功能分类
- [x] 新界面 / 改交互
- [ ] 花钱
- [ ] 长跑 / 可打断
- [x] Agent 行为
- [ ] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [ ] 数据格式
- [x] 新增功能 / 性能

## ★0 先查别人
- **TapNow**（`docs/design/boards/2026-12-05-agent-model-thinking/AgentModelThinking.board.json` `priorArt[0]` · `https://docs.tapnow.ai/zh/docs/agent/chat-with-agent`）：AI 视频创作同类将模型与思考强度合并在输入框旁的模型切换入口里，随所选模型有无显示思考档位，不另起二级独立按钮。**确认了**「模型 + 推理档位同属一个入口、仅支持 ≥2 档的模型显示推理控件」，并**改了**旧版在弹层里再套一层 `NomiSelect` 二级下拉的嵌套结构，改为单层分签直选（Option M1）。
- **Claude.ai**（`https://support.claude.com/en/articles/8664678-change-the-model-effort-and-thinking-settings`）：输入框旁的模型触发器直接露出模型与当前 Effort 档位，弹层里一键切换模型与 Effort（Low / Medium / High / Extra high / Max），无需在菜单里再点开二级下拉。**确认了**在「对话」分签顶部以单排内联分段胶囊展示推理深度（一键切换、零嵌套下拉）。
- **Krea Agent**（`https://www.krea.ai/docs/user-guide/agent/overview`）：AI 视频创作同类的提示框模型选择器直接带品牌标识与能力提示，搜索过滤长列表，避免在多模型目录里翻找纯文字下拉。**确认了**全系列模型图标统一走单源品牌图标表（`@lobehub/icons-static-svg` 单色 SVG），且列表项超过 8 个时提供内联搜索框。
- **OpenAI Codex / ChatGPT**（`https://learn.chatgpt.com/codex/models`）：输入框附近模型切换器带清晰选中对勾与精简元信息，且对话级错误内联显示在输入区上方而非顶推整个应用头栏。**确认了** UI-3 把 Agent 面板级错误条从 `<AgentPanelV4Panel>` 外部移入面板内部输入栏正上方，彻底删掉 `size.height - 20` 高度减法补丁。
- 出口：不涉及：本次未新增、扩大或挪动会挡住用户的拒绝 / 加锁 / 等待保护；模型弹层提供 Esc 清空搜索再关闭与点击外部关闭，内联错误卡保留重试 / 重连、展开技术详情、反馈问题与可选关闭按钮。

## ★1 用户怎么用
- **故事**：当创作者在常驻 Agent 面板切换对话模型、调整推理深度、设置默认图片/视频模型，或发送消息遇到连接/指令错误时，希望一步看清品牌图标与能力说明并完成切换，且错误提示就地出现在输入框上方而不是把 Nomi 面板头整条顶下去。
- **人设**：新手（看品牌图标与「文生图/改图 · 最高 4K」能力行快速认出模型，默认「自动选」可一眼看见实际命中模型）与老手（在 20+ 模型目录里直接搜索型号、一键点选推理深度 `低/中/高/超高/最高`，键盘 `Esc` 先清词再关弹层）。
- **操作步骤**：
  1. 点底栏模型钮（已带当前模型 16px 品牌标 + 名称 + 推理短档名），打开 328px 单层分签弹层。
  2. 在「对话」分签顶部一键点选「推理深度」胶囊（若模型支持 ≥2 档）；目录 >8 个时在搜索框键入型号筛选，点击模型立即切换并更新蓝色对勾。
  3. 切到「图片默认」或「视频默认」分签：首项固定「自动选」（标明当前自动选中的模型），下方列表带品牌标、模型名与能力描述行，点击即落盘且与「设置 › AI 策略」同步。
  4. 在「设置 › AI 策略」查看图片/视频默认下拉，同样直接显示单源品牌标。
  5. 若 Agent 发送或连接报错，面板头保持原位不动，圆角浅红错误卡内联在输入栏上方，可点击重试/重连、展开技术详情、反馈问题或关闭。
- **不做什么 + 已知坑**：不新增任何 npm 图标包（只复用已安装的 `@lobehub/icons-static-svg`）；不改设置页布局分组与其它面板文件（由并行线负责）；不改变底层 `assistantModelPref` / `generationModelDefaults` / `laneClient.setThinkingLevel` 持久化契约。
- **真实任务与指标（GSM）**：
  - 任务 1（切换对话模型与推理档位）：目标 = 零嵌套下拉直达切换 → 信号 = 点开模型弹层后 1 次点击完成换模或换档 → 指标 = 走查成功率 100%（量具：`tests/ux/agent-panel-form.walk.mjs`、`tests/ux/agent-panel-mechanics.walk.mjs`、`verify-nomi` 隔离真窗截图）。
  - 任务 2（设置图片/视频默认与设置页同源图标）：目标 = Agent 弹层与设置 › AI 策略看到同一份品牌标与能力说明 → 信号 = 两处选项均带 `NomiIdentityIcon` 且修改相互生效 → 指标 = 对账测试 100% 通过（量具：`src/workbench/ai/modelAvailabilityAgreement.test.ts`、`src/workbench/settings/defaultGenerationModelOptions.test.ts`、`tests/ux/full-walk/playbooks/pb03-default-models.walk.mjs`）。
  - 任务 3（内联错误条不顶推头部且保留结构化错误）：目标 = 报错时面板头零位移、面板高度零硬编码减法 → 信号 = `[data-agent-error="true"]` 位于 `[data-v4-panel]` 内输入栏正上方，保留 `localizedReason`/`raw`/`identity`/`onFeedback` → 指标 = 单测与走查 100% 通过（量具：`src/workbench/ai/v4/agentPanelV4Blocks.test.ts`、`tests/ux/agent-error-surface.walk.mjs`）。
- **★1b 连带界面**：
  - 设置 › AI 策略（`DefaultGenerationModelsSection.tsx`）经 `buildDefaultModelOptions` 自动获得 `icon`，下拉项与触发器同步露出单色品牌图标。
  - Agent 对话流中的失败行与任务卡失败区共用 `V4ErrorBar`，同步获得紧凑圆角警告卡样式与 `onDismiss` 可选关闭能力（流内不传 `onDismiss`，仅面板级发送错误传 `onDismiss`）。
  - `V4PermissionPopover` / `V4SkillPopover` 同步核对明暗对比度与锚点防溢出（`max-w-full`），统一 Agent 弹层视觉层级。
- **★1c 老用户**：不涉及磁盘数据格式变更；老用户的 `assistantModelPref`、`generationModelDefaults`、模型目录与会话历史原样读取，升级后无需迁移即可照常使用，退回上一版无兼容问题。

## ★2 谁说了算
- 模型品牌图标唯一真源：`src/config/modelFamilyIcons.ts`（`modelBrandIcon` + 薄包装 `catalogModelBrandIcon` / `chatModelBrandIcon`）。媒体档案走 `FAMILY_ICON`，对话模型严格按规范 `modelKey` 走 `CHAT_MODEL_KEY_ICON_RULES`，绝不读显示名 `label`（防自定义仿名借牌子）。
- 生成默认选项唯一真源：`src/workbench/settings/defaultGenerationModelOptions.ts`（`buildDefaultModelOptions`），由设置 › AI 策略与 `src/workbench/ai/v4/agentPanelV4ModelRows.ts` 共用，同时附加单源 `icon` 与能力行 `description`。
- Agent 模型弹层投影唯一真源：`src/workbench/ai/v4/agentPanelV4ModelRows.ts`（`buildV4ModelRows` / `chatModelChoices` / `reasoningRow`），渲染唯一宿主 `src/workbench/ai/v4/AgentPanelV4Composer.tsx`（`V4ModelPopover`）与 `src/workbench/ai/v4/AgentPanelV4ModelTrigger.tsx`（`V4ModelTrigger`）。
- 面板级错误条渲染唯一宿主：`src/workbench/ai/v4/AgentPanelV4Panel.tsx` 的 `errorBanner` 槽位（由 `src/workbench/ai/ProjectAgentResidentShell.tsx` 传入），错误条样式与动作唯一宿主 `src/workbench/ai/v4/AgentPanelV4Receipt.tsx`（`V4ErrorBar`）。

## ★3 源头无错与单源演进
- **源头无错（Impossible by Construction）**：
  1. 品牌图标只允许经 `modelFamilyIcons.ts` 派生，`defaultGenerationModelOptions.ts` 与 `agentPanelV4ModelRows.ts` 共用 `catalogModelBrandIcon`，设置页与 Agent 弹层物理上不可能出现两套不同的品牌图标映射。
  2. `V4ModelPopover` 彻底移除内部嵌套 `NomiSelect`，分签 + 内联推理胶囊 + 单层模型列表在结构上消除了二级下拉陷阱（nested dropdown trap）与横向撑破风险。
  3. `ProjectAgentResidentShell.tsx` 把 `[data-agent-error="true"]` 交给 `<AgentPanelV4Panel errorBanner={...} />` 槽位，直接删除 `height={panelError ? size.height - 20 : size.height}`，从布局结构上保证错误横幅永不把面板头顶下去、永不裁切底部输入栏。
- **仓库内单源演进**：
  - 2026-12-05 拍板 `AgentModelThinking`（方案 A）将推理档位并入模型按钮与模型菜单；本次依用户 2026-12-13 拍板「我觉得这部分设计没问题」与 Mac 协调裁决（`IconSparkles` 自动选图标 + 独立新板），保留原 12-05 `AgentModelThinking.board.json` 零改动，新建 `docs/design/boards/2026-12-13-agent-model-m1/AgentModelM1.board.json`（含 `supersedes`）记录新合同并同提交删除旧版二级 `NomiSelect` 嵌套网格，不留双轨（UI-3 面板内联错误卡拆至独立 PR #1928）。

## ★4 全状态
- **空 / 能力不可用**：目录无可用对话模型时，「对话」分签显示「目录里没有可用的」+ 页脚「连接模型 ›」「去设置」一步可走；模型触发器显示「选择模型」无品牌标占位；图片/视频无可用模型时显示空态提示与页脚直达入口。搜索无命中时显示「没有匹配的模型」。
- **加载 / 成功**：模型目录加载后触发器立即显示 16px `NomiIdentityIcon` + 模型名 + 推理短档名；弹层选中项带 `text-nomi-accent` 对勾，图片/视频首项「自动选」展示当前自动命中的真实模型名。
- **失败 / 错误卡**：面板级错误卡内联在输入栏上方，带警告图标、主摘要、操作提示、单行紧凑操作栏（主动作重试/重连 + 复制详情 + 反馈问题 + 技术详情展开 + 可选关闭钮）。
- **取消中 / 过期**：不涉及新异步任务状态；已下线或失效的默认模型在图片/视频分签清晰标注，点击「自动选」或任意可用模型一步恢复。
- **会被数据撑开的地方**：328px 弹层配 `max-w-full`（锚点同设 `max-w-full` 防 300px 窄面板溢出），列表限高 `max-h-[260px] overflow-y-auto`，模型名与能力描述均单行 `truncate`；触发器保留 `familyRoom` / `showModelFamily` 窄屏退让逻辑，7 档推理胶囊 `flex-wrap` 自动换行不裁切。文案全部走 `src/i18n/locales/agentPanelV4.ts`（zh-CN / en），不含免费/计费承诺词。

## 5 中途表
| 状态 | 停止 / Esc | 关窗 / 切面 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 弹层展开（搜索有字） | 首按 Esc 仅清空搜索框，再按关闭弹层 · 不花钱 · 无副作用 | 失焦 / 切面自动关闭弹层 · 不花钱 · 无残留 | 本地目录照常浏览 · 不花钱 · 切模型落本地偏好 | 偏好已落盘，重启恢复 · 不花钱 · 触发器回显 | 幂等切换 · 不花钱 · 以最后一次为准 |
| 切换推理深度胶囊 | Esc 关闭弹层 · 不花钱 · 已选档位留在触发器 | 档位随 lane 状态保留 · 不花钱 · 触发器一致 | 仅本地会话设置 · 不花钱 · 失败走内联错误卡 | 随会话恢复 · 不花钱 · 触发器回显 | 选中同一档跳过重复派发 · 不花钱 |
| 内联错误卡展示 | Esc 不误清连接错误；点关闭仅清可清发送错误 · 不花钱 | 切面保持最新面板状态 · 不花钱 | 显示本地化连接错误 + 重连钮 · 不花钱 | 重启重新建连 · 不花钱 | 重试聚焦输入框而非自动重发花钱消息 |

## 6 外部数据与失败
- `@lobehub/icons-static-svg`（MIT，本地已装静态 SVG）：单色矢量加载失败时 `NomiIdentityIcon` 自动回退首字母字块，不空白、不借别家牌子。
- 目录 `ModelCatalogModelDto`（`electron/catalog/` 投影）：缺少 `pricing` 时不渲染积分；缺少 `archetype` 或非规范 `modelKey` 时退回首字母字块与无描述行，绝不猜品牌或伪造价格。
- 结构化错误（`LaneCommandFailure` / `NomiProblemIdentity`）：`V4ErrorBar` 完整保留 `localizedReason`、`raw`、`identity`、`onFeedback`，绝不把本地化原因抹成未知错误。

## ★7 性能
- 新增交互：打开模型弹层、切换分签（对话 / 图片默认 / 视频默认）、实时输入搜索过滤、一键点选推理深度胶囊。
- 最坏规模：150+ 已启用模型目录（含 30+ 对话模型、60+ 图片模型、60+ 视频模型）。
- 预算：弹层打开与分签切换可见反馈 ≤100ms（p95 ≤150ms），本地数组过滤 150 项 <2ms，无 >50ms 长任务。
- 性能场景：不适用新增独立场景（纯渲染层轻量过滤与静态 SVG 展示，无画布/时间轴高频循环；由现有 `agentPanelV4Performance.test.ts` 与真窗走查确认无回退）。

## 8 真实条件
- 中文浅色 / 中文暗色 / 英文浅色 / 英文暗色：通过 `verify-nomi`（`tests/ux/ui.mjs` 隔离 `--vendor fake-apimart`）在真实 Electron 窗口和设计实验室截图并逐张 `read_file` 肉眼核对。
- 窄窗（300px / 340px 面板）：跑 `tests/ux/agent-panel-mechanics.walk.mjs` 核对触发器带 16px 图标时家族名退让、后半截完整、控件全在面板内。
- 键盘全程：测试 Esc 在搜索框非空时先清空词、再按关闭弹层；Tab/按钮均具语义 role（`tablist`/`tab`/`radiogroup`/`radio`/`listbox`/`option`）。
- Windows / 真付费：本机 macOS 隔离环境，`unverified`（由 CI Linux 与协调侧覆盖）。

## 拍板图清单
- `docs/design/boards/2026-12-13-agent-model-m1/AgentModelM1.board.json`（`supersedes` 12-05 `AgentModelThinking`，含 `agent.composer.model-level`、`agent.model-menu.reasoning-row`、`agent.model-menu.grid`；原 12-05 `AgentModelThinking.board.json` 零改动）

## ★9 验收与回滚
- **验收清单与反例（动手前冻结）**：
  1. `modelFamilyIcons.test.ts`：覆盖 `glm-5.3` / `kimi-k3` / `moonshot-v1-128k` / `step-3.7-flash` / `mistral-large` / `hunyuan-turbos` / `llama-3.3` 与 `catalogModelBrandIcon`；**反例**：显示名为 `"Kimi lookalike"` / `"GLM clone"` 但 `modelKey="custom-model"` 绝不返回品牌 SVG，只返回首字母 fallback。
  2. `defaultGenerationModelOptions.test.ts` & `modelAvailabilityAgreement.test.ts`：设置 › AI 策略（`optionsByMediaKind`）与 Agent（`optionsByKind`）均带单源 `icon` 与能力描述，且「自动选」不误挂品牌标；**反例**：`availability.usable === false` 模型不进入任何列表。
  3. `agentPanelV4ModelRows.test.ts` & `agentPanelV4ModelPopover.test.ts` & `agentPanelV4ModelTrigger.test.ts` & `agentPanelV4Blocks.test.ts`：
     - 弹层宽 `w-[328px] max-w-full`，顶部分签 `[对话 | 图片默认 | 视频默认]`，无嵌套 `NomiSelect`；
     - 支持 ≥2 档推理的模型在「对话」分签内联渲染 `[data-board="agent.model-menu.reasoning-row"]` 胶囊，仅 1 档或无推理支持时不渲染；
     - 列表 >8 项时渲染 `[data-v4-model-search="true"]` 搜索框，≤8 项时不渲染；
     - 触发器带 16px `NomiIdentityIcon` 且保留 `data-v4-model-family` / `data-v4-model-name-tail` / `data-v4-model-level` 契约；
     - UI-3：`[data-agent-error="true"]` 位于 `<AgentPanelV4Panel>` 内输入栏正上方，不再减去 `size.height - 20`，`V4ErrorBar` 保留 `localizedReason`/`raw`/`identity`/`onFeedback` 并支持可选 `onDismiss`。
  4. 门岗：`pnpm run check:board-parity`、`pnpm run check:controls`、`pnpm run check:icon-semantics`、`pnpm run check:i18n`、`pnpm run check:filesize`、`pnpm run typecheck`、`pnpm run lint:ci`、`check-pr-judgement.mjs --pr --stage=push` 全绿。
  5. 真实 Electron 截图（zh-CN & en × dark & light）：亲眼 `read_file` 核对 M1 三个分签 + 触发器图标 + 设置 › AI 策略图标 + 内联错误卡。
- **独立验收**：提交前由 `@pr-verifier` 独立核对以上冻结清单并出验收评语。
- **回滚**：单个 PR 独立分支，直接 `git revert <merge-sha>` 即可无副作用回退，不涉及磁盘数据结构回迁。
