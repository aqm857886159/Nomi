// Agent lane · 打开 pi 自带的那一轮（`AgentSession`）。何时重试、何时整理、停下怎么收尾都是它的，这里只接三处我们独有的：
//   1. 工具先过我们的点头。没点头的那次，工具本身就不跑（`clearedCalls`），不靠谁记得去问。
//   2. 发给模型的那份内容由我们拼好才发。拼的时候出错或叫停，请求就不出去。
//   3. 旧对话的摘要由我们写（创作者原话要留下）。写不成就这次不整理，不退回 pi 的默认摘要。
//
// pi 对扩展里抛出的错大多只记一笔、照旧往下走（1.10.0 `core/extensions/runner.js`，只有 `tool_call` 例外），
// 所以 2、3 两处自己接住错，不指望它停。
import {
  createAgentSession, DefaultResourceLoader, ModelRuntime, SettingsManager,
  type AgentSession, type CompactionResult, type CompactionSettings, type ExtensionAPI, type SessionBeforeCompactEvent,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { AgentMessage, StreamFn } from '@earendil-works/pi-agent-core';
import { lazyStream, type Api, type CredentialStore, type Model, type Provider, type RetryPolicy } from '@earendil-works/pi-ai';
import type { LaneThinkingLevel } from '../shared/agentLane/laneContracts.js';
import type { LaneSession } from './laneSession.mjs';
import type { LaneExecutableTool } from './laneTools.mjs';

export interface LanePiSessionInput {
  /** 对话文件归它一个人写：必须就是 `LaneSession` 手里那一个。 */
  readonly manager: LaneSession['manager'];
  readonly provider: Provider;
  readonly credentials: CredentialStore;
  readonly model: Model<Api>;
  readonly thinkingLevel: LaneThinkingLevel;
  /** 打开时的系统提示。pi 靠它估一条对话有多长；真发出去的那份每次请求现拼（`composeRequest`）。 */
  readonly systemPrompt: string;
  readonly tools: readonly LaneExecutableTool[];
  /** 现在该不该整理、最近的话留多少。pi 每次要决定时现问，不存一份：存进它的设置表，它下一次存别的设置就冲掉了。 */
  readonly compaction: () => CompactionSettings;
  readonly retry: RetryPolicy;
  /** 把拼好的请求交给厂商层（看门狗、改写请求都在那边）。 */
  readonly send: StreamFn;
  /** 这一次调用放不放行。`undefined` = 放行；抛错 = 不放行。 */
  readonly beforeTool: (
    call: { readonly toolCallId: string; readonly toolName: string; readonly args: unknown }, signal: AbortSignal | undefined,
  ) => Promise<{ block: true; reason?: string } | undefined>;
  /** 拼这一次请求。`undefined` = 不发了，这一轮到此为止。 */
  readonly composeRequest: (messages: AgentMessage[]) => Promise<AgentMessage[] | undefined>;
  /** 写旧对话的摘要。 */
  readonly summarize: (event: SessionBeforeCompactEvent) => Promise<CompactionResult>;
  readonly onSummaryFailed?: (error: unknown) => void;
  /** 其余只旁听、不拦路的接线。 */
  readonly listen?: (pi: ExtensionAPI) => void;
  readonly onListenerError: (error: { readonly event: string; readonly error: string }) => void;
}

export async function openLanePiSession(input: LanePiSessionInput): Promise<AgentSession> {
  const clearedCalls = new Set<string>();
  const customTools = input.tools.map((tool): ToolDefinition => ({
    ...tool,
    execute: async (toolCallId, params, signal, onUpdate) => {
      if (!clearedCalls.delete(toolCallId)) throw new Error(`"${tool.name}" was not cleared to run.`);
      return tool.execute(toolCallId, params as object, signal, onUpdate);
    },
  }) as ToolDefinition);

  let ready: { ok: true } | { ok: false; error: unknown } | undefined;
  const provider: Provider = {
    ...input.provider,
    streamSimple: (model, context, options) => lazyStream(model, async () => {
      const composed = ready;
      ready = undefined;
      options?.signal?.throwIfAborted();
      if (!composed) throw new Error('This request was not prepared by Nomi, so it was not sent.');
      if (!composed.ok) throw composed.error;
      return input.send(model, context, options);
    }, undefined, options?.signal),
  };

  const modelRuntime = await ModelRuntime.create({ credentials: input.credentials, modelsPath: null, refreshOnCreate: false });
  modelRuntime.registerNativeProvider(provider);
  await modelRuntime.refresh({ allowNetwork: false });

  const settingsManager = SettingsManager.inMemory({
    retry: { ...input.retry },
    // 保活会在没人说话时自己发请求，那是在花创作者的钱。
    cacheWarming: 'off',
    // 等多久算断由我们的看门狗说（`LANE_STREAM_WATCHDOG`），0 = pi 不再另计一份。
    httpIdleTimeoutMs: 0,
    // 请求只走我们给的 fetch（出网检查和看门狗都在那条路上），不许换成长连接。
    transport: 'sse',
    images: { autoResize: false },
  });
  settingsManager.getCompactionSettings = input.compaction;
  // 这条对话的身份串，不是真实文件夹：pi 会拿它去找用户机器上自己的配置，找不到才对。
  const cwd = input.manager.getCwd();
  const resourceLoader = new DefaultResourceLoader({
    cwd, agentDir: cwd, settingsManager,
    noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    systemPromptOverride: () => input.systemPrompt,
    appendSystemPromptOverride: () => [],
    extensionFactories: [{
      name: 'nomi', hidden: true,
      factory: (pi) => {
        pi.on('tool_call', async (event, ctx) => {
          const call = { toolCallId: event.toolCallId, toolName: event.toolName, args: event.input };
          clearedCalls.delete(call.toolCallId);
          const refused = await input.beforeTool(call, ctx.signal);
          if (!refused) clearedCalls.add(call.toolCallId);
          return refused;
        });
        pi.on('context_with_system', async (event, ctx) => {
          ready = undefined;
          try {
            const messages = await input.composeRequest(event.messages);
            if (!messages) {
              ctx.abort();
              return undefined;
            }
            ready = { ok: true };
            return { messages };
          } catch (error) {
            ready = { ok: false, error };
            return undefined;
          }
        });
        pi.on('session_before_compact', async (event) => {
          try {
            return { compaction: await input.summarize(event) };
          } catch (error) {
            if (!event.signal.aborted) input.onSummaryFailed?.(error);
            return { cancel: true };
          }
        });
        input.listen?.(pi);
      },
    }],
  });
  await resourceLoader.reload();

  const { session, extensionsResult } = await createAgentSession({
    cwd, agentDir: cwd, sessionManager: input.manager, settingsManager, resourceLoader, modelRuntime,
    model: input.model, thinkingLevel: input.thinkingLevel,
    // 只有我们给的工具：pi 自带的读写文件和命令行连登记都不登记。
    tools: input.tools.map((tool) => tool.name), customTools,
  });
  if (extensionsResult.errors.length) {
    session.dispose();
    throw new Error(`agent_lane_extension_failed: ${extensionsResult.errors.map(({ error }) => error).join('; ')}`);
  }
  await session.bindExtensions({ onError: input.onListenerError });
  // pi 会按对话里记过的工具表恢复；能用哪些由我们这次打开时说了算。
  session.setActiveToolsByName(input.tools.map((tool) => tool.name));
  // 一次提了两笔花钱的，点一笔跑一笔。
  session.agent.toolExecution = 'sequential';
  return session;
}
