# Agent 入口与提示词

桌面会话从 [main.ts](../main.ts) 的 `registerAgentLaneIpc(createDesktopLaneDependencies(...))` 进入。运行时在 [agentLane](../agentLane/)，本目录保留提示词、共享传输类型和上下文辅助函数。

## 跟一条桌面指令

1. [laneIpc.ts](../agentLane/laneIpc.ts) 校验窗口、工作区归属与命令。[laneDesktopRuntime.ts](../agentLane/laneDesktopRuntime.ts) 提供项目、模型、技能、审批和编辑端口。
2. [laneNativeLoader.cts](../agentLane/laneNativeLoader.cts) 的 `openDesktopLaneWorkspace` 加载 [laneWorkspace.mts](../agentLane/laneWorkspace.mts)。浏览历史走 `openLaneHistory`，配置模型后走 `openLane`。
3. [laneSession.mts](../agentLane/laneSession.mts) 管理会话身份与文件持有权。空项目预览和旧 V4 只读转换使用 `SessionManager.inMemory`。首次持久化沿用预览 ID，旧 V4 在可写打开时升级。
4. [laneHost.mts](../agentLane/laneHost.mts) 通过 [laneHostDrive.mts](../agentLane/laneHostDrive.mts) 跑一轮话：发请求、断了重发、到线整理、停，都是 pi 的 `AgentSession`，只从 [lanePiSession.mts](../agentLane/lanePiSession.mts) 打开。每次请求发什么见 [laneRequestComposer.mts](../agentLane/laneRequestComposer.mts)，工具跑之前和之后见 [laneToolHooks.mts](../agentLane/laneToolHooks.mts)，工具审批见 [laneApprovalGate.ts](../agentLane/laneApprovalGate.ts)。重启时先取消待批调用，仅允许标为安全的工具重放。

## 修改本目录时

- [agentContext.ts](context/agentContext.ts) 的 `buildAgentSystemPrompt` 组合语言规则与身份。`resolveRequestedSkill` 在可见目录查找技能，选中技能的正文由 [laneSkillPrompt.mts](../agentLane/laneSkillPrompt.mts) 注入。
- [agentChatContracts.ts](agentChatContracts.ts) 经 [共享契约](../shared/contracts/agentChatContracts.ts) 提供请求与响应类型。桌面命令与工作区投影见 [laneContracts.ts](../shared/agentLane/laneContracts.ts)。
- [contextBinding.ts](context/contextBinding.ts) 描述上下文绑定。[provenance.ts](context/provenance.ts) 与 [provenanceActionGuard.ts](context/provenanceActionGuard.ts) 定义来源标记和动作判定。审批行为以实际工具调用链为准。

运行 `pnpm exec vitest run electron/harness/ electron/agentLane/` 检查提示词与会话。旧档转换、冷开模块图和重启审批另见 [运行时测试](../../tests/agent-runtime/)。
