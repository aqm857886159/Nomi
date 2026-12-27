// Agent lane · 每次请求发给模型的那一整份（挂在 pi 的 `context_with_system` 上）。
// 旧对话、重试、整理后的样子都由 pi 备好；这里只管两样我们独有的：系统提示现拼（选区、技能、此刻能动什么都会变），
// 创作者的话带着附件和选区，发之前才展开。
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { createInitialSystemMessage, toToolDeclaration } from '@earendil-works/pi-ai';
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts.js';
import { isLaneInputMessage, isLaneResumeMessage } from '../shared/agentLane/laneInputMessage.js';
import type { createLaneApprovalGate } from './laneApprovalGate.js';
import { appendLaneContinuation, laneContinuationText } from './laneContinuation.mjs';
import { renderLaneAuthoritySection, type LiveLaneOperation } from './laneHostRecovery.mjs';
import { laneInputIntent } from './laneInputIntent.mjs';
import { laneOriginalText } from './laneOriginalInput.mjs';
import type { OpenLaneOptions } from './laneRuntimePort.js';
import type { LaneSession } from './laneSession.mjs';
import type { LaneExecutableTool } from './laneTools.mjs';

export function createLaneRequestComposer(deps: {
  session: LaneSession;
  options: OpenLaneOptions;
  tools: readonly LaneExecutableTool[];
  gate: ReturnType<typeof createLaneApprovalGate> | undefined;
  renderModelIndex: (context: LaneComposerContext) => string;
  systemPromptForRun: (runId: string) => Promise<{ prompt: string; closing: string }>;
}) {
  const { session, options, tools, gate, renderModelIndex, systemPromptForRun } = deps;
  let consumedContext: LaneComposerContext | undefined;

  async function expandCreatorInputs(messages: readonly AgentMessage[]): Promise<AgentMessage[]> {
    options.input?.resetPdfStash?.();
    return Promise.all(messages.map(async (message, index): Promise<AgentMessage> => {
      if (!isLaneInputMessage(message)) return message;
      if (!options.input) throw new Error('This lane cannot resolve its recorded input context.');
      const source = message.details.continueFromEntryId && message.details.retryFromEntryId
        ? session.getEntry(message.details.retryFromEntryId)
        : undefined;
      const originalText = source ? laneOriginalText(source) : undefined;
      const content = await options.input.providerContent(
        originalText ? { ...message, content: `${message.content}\n\nOriginal task to continue:\n${originalText}` } : message,
        messages.slice(0, index).reverse().find(isLaneInputMessage)?.details,
      );
      const reference = message.details.continueFromEntryId;
      return {
        role: 'user',
        content: reference === undefined
          ? content
          : appendLaneContinuation(content, laneContinuationText(session.getEntry(reference))),
        timestamp: message.timestamp,
      };
    }));
  }

  return {
    /** 这一次请求用的是哪句话的选区和版本号（点头时要核对它没过期）。 */
    consumedContext: () => consumedContext,
    compose: async (op: LiveLaneOperation, messages: readonly AgentMessage[]): Promise<AgentMessage[]> => {
      // 存进对话文件的系统行只是 pi 记工具表用的，真正的头在下面现拼。
      const conversation = messages.filter((message) => message.role !== 'system' && !isLaneResumeMessage(message));
      const { quote, input, catalogInput } = laneInputIntent(
        session, { sourceTipId: op.fromTipId, promptEntryIds: op.promptEntryIds }, conversation,
      );
      const { prompt, closing } = await systemPromptForRun(op.id);
      const head = createInitialSystemMessage([
        prompt,
        catalogInput ? renderModelIndex(catalogInput.details) : '',
        input?.details.systemPrompt,
        input?.details.skillPrompt,
        quote,
        renderLaneAuthoritySection(gate, tools, options),
        closing,
      ].filter(Boolean).join('\n\n'), tools.map(toToolDeclaration));
      consumedContext = input?.details;
      if (input) options.input?.activate(input.details);
      const expanded = await expandCreatorInputs(conversation);
      return head ? [head, ...expanded] : expanded;
    },
  };
}
