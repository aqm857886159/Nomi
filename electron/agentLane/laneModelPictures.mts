// 发给对话模型的图：它收不收，以及「说不准」的型号退图之后怎么办。
//
// 能不能看图只认目录那一处判据（`modelImageInputSupport`），经 `NomiModelConfig.imageInput` 带到这里。
// 看不了 → 型号描述不写 image，pi 发送前自己把图（含历史里的）换成占位字，原始转录不动。
// 说不准 → 照发；只有**请求本身被服务商退回、且这次带了图**，才不带图重发一次；重发成了才认它不收图。
// 记在内存里：重开软件后再试一次。
import { createAssistantMessageEventStream, isContextOverflow, type AssistantMessage,
  type AssistantMessageEventStream, type Model, type Api, type TranscriptContext } from '@earendil-works/pi-ai';
import type { NomiModelConfig } from '../shared/agentLane/laneModelConfig.js';
import { VendorRequestError } from '../shared/vendorFailure.js';
import { laneErrorAssistant } from './laneProviderGuard.mjs';

type ModelPictureFacts = Pick<NomiModelConfig, 'providerId' | 'modelId' | 'imageInput'>;

const refusedThisRun = new Set<string>();
const keyOf = (config: ModelPictureFacts) => JSON.stringify([config.providerId, config.modelId]);

export function laneModelInput(config: ModelPictureFacts): ('text' | 'image')[] {
  return config.imageInput === 'unsupported' || (config.imageInput === 'unknown' && refusedThisRun.has(keyOf(config)))
    ? ['text'] : ['text', 'image'];
}

/** 这些也是「请求有问题」，但问题不在图上。 */
const NOT_ABOUT_PICTURES: ReadonlySet<string> = new Set([
  'model_not_found', 'context_length_exceeded', 'model_context_window_exceeded', 'content_filter',
]);

/** 服务商把这次请求本身退了回来。欠费、限流、钥匙不对、断网、超时、服务故障都不算（共享分类各有各的类）。 */
export function providerRejectedRequest(failure: Error): boolean {
  if (!(failure instanceof VendorRequestError)) return false;
  const { category, httpStatus, upstreamCode } = failure.structured;
  return category === 'input' && (httpStatus === 400 || httpStatus === 422) && !NOT_ABOUT_PICTURES.has(upstreamCode ?? '');
}

const carriesPictures = (messages: TranscriptContext['messages']) => messages.some((message) =>
  (message.role === 'user' || message.role === 'toolResult')
  && typeof message.content !== 'string' && message.content.some((part) => part.type === 'image'));

/** 这一句自己带来的（上一次回答之后的用户消息与工具结果），不算历史里的。 */
const sinceLastAnswer = (messages: TranscriptContext['messages']) =>
  messages.slice(messages.map((message) => message.role).lastIndexOf('assistant') + 1);

export interface PictureAttempt {
  readonly stream: AssistantMessageEventStream;
  /** 这次调用收场时的结构化失败；没有留证（不是服务商退的）就是 undefined。 */
  failureOf(message: AssistantMessage): Error | undefined;
}

/**
 * 发一次；说不准的型号把带图的请求退回来时，不带图再发一次（只一次）。
 * 退回是在任何正文之前发生的，所以只看第一个事件就够。
 */
export function sendRetryingRefusedPictures(
  config: ModelPictureFacts,
  context: TranscriptContext,
  chosen: Pick<Model<Api>, 'api' | 'provider' | 'id' | 'contextWindow'>,
  attempt: (input: ('text' | 'image')[], settle: (message: AssistantMessage) => AssistantMessage) => PictureAttempt,
  markRefused: (message: AssistantMessage) => AssistantMessage,
): AssistantMessageEventStream {
  const asIs = (message: AssistantMessage) => message;
  const unseen = (message: AssistantMessage) =>
    message.stopReason === 'error' || message.stopReason === 'aborted' ? message : markRefused(message);
  const known = config.imageInput === 'unknown' && refusedThisRun.has(keyOf(config));
  // 已经认定不收图的型号：这一句新带的图照样没被看到，回答上也要写明。
  const first = attempt(laneModelInput(config), known && carriesPictures(sinceLastAnswer(context.messages)) ? unseen : asIs);
  if (config.imageInput !== 'unknown' || known || !carriesPictures(context.messages)) return first.stream;
  const output = createAssistantMessageEventStream();
  void (async () => {
    // 这一层和里头那条流一样要自己收得了场：抛了按出错收，收尾带上结果，不让等的人一直等。
    try {
      let source = first.stream;
      let events = source[Symbol.asyncIterator]();
      let next = await events.next();
      const head = next.done ? undefined : next.value;
      if (head?.type === 'error') {
        const failure = first.failureOf(head.error);
        if (failure && providerRejectedRequest(failure) && !isContextOverflow(head.error, chosen.contextWindow)) {
          source = attempt(['text'], (message) => {
            if (message.stopReason === 'error' || message.stopReason === 'aborted') return message;
            refusedThisRun.add(keyOf(config));
            return unseen(message);
          }).stream;
          events = source[Symbol.asyncIterator]();
          next = await events.next();
        }
      }
      for (; !next.done; next = await events.next()) output.push(next.value);
      output.end(await source.result());
    } catch (err) {
      const error = laneErrorAssistant(chosen, err);
      output.push({ type: 'error', reason: 'error', error });
      output.end(error);
    }
  })();
  return output;
}
