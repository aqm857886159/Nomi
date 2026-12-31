// Agent lane · 谷歌的思考签名被退时，换成它写明的替代值再发一次
//
// 谷歌要求把回话里的 thoughtSignature 原样带回去。中转站换了线路以后，前一条线路签的名后一条不认：助手看完画布再问模型，
// 回来就是 400「Invalid thought signature」，这一轮断在第一步；那个签名留在历史里，这段对话后面几句也会再断。
// pi 只在换模型时丢签名，管不到「同一个模型、供应商换了线路」。
//
// 谷歌给的出路是替代值（https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/thinking/thought-signatures）：
// 放进签名那一格就跳过校验。它同时写明这是最后一手、会让模型答得差一点，所以平时一个不换，被退了才换那次带出去的，后面新签的照旧原样送。
// 文档说只查这一轮的工具调用；2026-12-31 经中转真跑量到前一轮的也查（8 发退 8 发），所以连前几轮的一起换。
import { createHash } from 'node:crypto';
import type { AssistantMessage } from '@earendil-works/pi-ai';

const STAND_IN = 'skip_thought_signature_validator';

/** 被退过的签名（只记哈希）。放在模块上：每开一段对话都会新装一个 provider，而供应商不认的签名换哪段对话都不认。 */
const refused = new Set<string>();

const digest = (signature: string): string => createHash('sha256').update(signature).digest('base64url');

/** 签名开头三个字，够认出是哪条线路签的（2026-12-31 真跑见过两条轮着来：一条都是 AY8，另一条都以 E 开头）。只进日志。 */
const family = (signature: string): string => signature.slice(0, 3);

/** 这句回话是哪条线路签的；没有签名就不知道。 */
export function signedBy(message: AssistantMessage): string | undefined {
  if (message.api !== 'google-generative-ai') return undefined;
  for (const block of message.content) {
    const signature = block.type === 'text' ? block.textSignature : block.type === 'thinking' ? block.thinkingSignature : block.thoughtSignature;
    if (signature) return family(signature);
  }
  return undefined;
}

/** 一次模型调用一本。`outgoing` 是请求出门前的最后一步，`refuse` 在供应商说签名不对时叫。 */
export interface ThoughtSignatureLedger {
  /** 退过的换成替代值，其余原样；记下这次真带出去了哪些。 */
  outgoing<T extends object>(payload: T): T
  /** 这次带出去的全部记成退过，交回它们是哪几条线路签的。一个真签名都没带（换过了还被退）就是空的：再发也是同一份请求。 */
  refuse(): readonly string[]
}

export function thoughtSignatureLedger(): ThoughtSignatureLedger {
  let sent = new Map<string, string>();
  const part = (value: unknown): unknown => {
    const signature = (value as { thoughtSignature?: unknown } | null)?.thoughtSignature;
    if (typeof signature !== 'string' || signature === STAND_IN) return value;
    const id = digest(signature);
    if (refused.has(id)) return { ...(value as object), thoughtSignature: STAND_IN };
    sent.set(id, family(signature));
    return value;
  };
  return {
    outgoing: (payload) => {
      sent = new Map();
      const { contents } = payload as { contents?: unknown };
      if (!Array.isArray(contents)) return payload;
      return { ...payload, contents: contents.map((content: { parts?: unknown }) =>
        Array.isArray(content?.parts) ? { ...content, parts: content.parts.map(part) } : content) };
    },
    refuse: () => {
      for (const id of sent.keys()) refused.add(id);
      return [...new Set(sent.values())];
    },
  };
}
