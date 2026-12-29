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

  // pi 按次复制消息。只给已消费的原话附一次选区，后续请求复用当时的正文。
  let selection: { input: AgentMessage; persistedAt?: number; text?: string; release?: () => void } | undefined;
  function changeInput(input?: AgentMessage, persistedAt?: number) {
    selection?.release?.();
    selection = input ? { input, persistedAt } : undefined;
  }

  // custom_message 落盘时 pi 另记时间。刚发送和重建历史时分别认这两个时间，
  // 但正文和原选区也必须相符，不能只凭同一时刻或同一段文字借用选区。
  function sameInput(message: AgentMessage) {
    if (!selection) return false;
    const { input, persistedAt } = selection;
    if (isLaneInputMessage(message) && isLaneInputMessage(input)) {
      return (message.timestamp === input.timestamp || message.timestamp === persistedAt)
        && message.content === input.content && JSON.stringify(message.details) === JSON.stringify(input.details);
    }
    return input.role === 'user' && message.role === 'user' && message.timestamp === input.timestamp
      && JSON.stringify(message.content) === JSON.stringify(input.content);
  }

  function lastCreatorIndex(conversation: readonly AgentMessage[]) {
    let index = conversation.length - 1;
    while (index >= 0 && conversation[index].role !== 'user' && !isLaneInputMessage(conversation[index])) index--;
    return index;
  }

  async function projectEdits(op: LiveLaneOperation, conversation: readonly AgentMessage[], expanded: AgentMessage[]) {
    const index = lastCreatorIndex(conversation);
    if (selection && (index < 0 || !sameInput(conversation[index]))) changeInput();
    const current = selection;
    const source = expanded[index];
    const first = !!current && !op.abortRequested && source?.role === 'user'
      && index === expanded.length - 1 && current.text === undefined;
    const selected = await options.toolLifecycle?.modelInput?.(session.metadata.id, expanded, first);
    if (!current || selection !== current || source?.role !== 'user' || op.abortRequested) return;
    current.text ??= selected ? selected.text : '';
    if (!current.text) return;
    expanded[index] = { ...source, content: typeof source.content === 'string'
      ? source.content + '\n\n' + current.text : [...source.content, { type: 'text', text: current.text }] };
    if (selected) current.release = selected.attached();
  }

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
    changeInput,
    consumedContext: () => consumedContext,
    compose: async (op: LiveLaneOperation, messages: readonly AgentMessage[], turnTools = tools): Promise<AgentMessage[]> => {
      // 存进对话文件的系统行只是 pi 记工具表用的，真正的头在下面现拼。
      const history = messages.filter((message) => message.role !== 'system' && !isLaneResumeMessage(message));
      if (op.canvasQuestion) {
        // Only this effective prompt and its own tool receipt. No past attachments, live edits or model catalogue.
        const index = lastCreatorIndex(history);
        const current = history[index];
        if (!current || !isLaneInputMessage(current) || !current.details.selectionOnly || !sameInput(current)) {
          throw new Error('agent_lane_invalid_command');
        }
        consumedContext = current.details;
        options.input?.activate(current.details);
        const closing = typeof options.systemPromptClosing === 'function' ? options.systemPromptClosing() : options.systemPromptClosing;
        const head = createInitialSystemMessage([op.canvasQuestion.tool.description, closing].filter(Boolean).join('\n\n'),
          turnTools.map(toToolDeclaration));
        if (!head) throw new Error('agent_lane_invalid_command');
        return [head, { role: 'user', content: current.content, timestamp: current.timestamp }, ...history.slice(index + 1)];
      }
      let skipQuestion = false;
      const conversation = history.filter(message => {
        if (isLaneInputMessage(message)) skipQuestion = message.details.selectionOnly === true;
        else if (message.role === 'user') skipQuestion = false;
        return !skipQuestion;
      });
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
      await projectEdits(op, conversation, expanded);
      return head ? [head, ...expanded] : expanded;
    },
  };
}
