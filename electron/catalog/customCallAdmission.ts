// 请求脚本凭什么能往外发。三种来路必须说清是哪一种，不说编译不过：
// 真跑批的是整段脚本；取回只重放当初那一笔的回话；试跑每一笔会计费的请求各过一次闸。
import { isScriptWrite } from "./customCallScriptError";

export type ScriptRequest = Readonly<{ method: string; url: string; query?: unknown; body?: unknown }>;
type SendBilled = <T>(send: () => Promise<T>, signal: AbortSignal) => Promise<T>;

export type ScriptAdmission =
  /** 创作者批的是整段脚本，付费闸在它开跑前过了一次（customCallDispatch）。 */
  | { readonly kind: "whole-script" }
  /** 钱已经花过：写请求只重放当初那一笔的回话，读请求照发，但不许借 GET 再下一单。 */
  | { readonly kind: "recovery"; readonly requestHash: string; readonly response: unknown }
  /** 试跑：一笔会计费的请求一单。 */
  | { readonly kind: "per-request"; readonly sendBilled: SendBilled };

export const WHOLE_SCRIPT_APPROVED: ScriptAdmission = Object.freeze({ kind: "whole-script" });

/** 一个值里所有的字。脚本常把整个请求体先 JSON.stringify 再交出来，链接里的字是转过码的，都拆开看。 */
function wordsOf(value: unknown, depth = 0): string[] {
  // 文件的字节不是字：跳过，也免得几十 MB 的图被一个字节一个字节地拆。
  if (depth > 8 || value == null || ArrayBuffer.isView(value) || (Array.isArray(value) && typeof value[0] === "number")) return [];
  if (typeof value === "object") return Object.values(value).flatMap((entry) => wordsOf(entry, depth + 1));
  const text = String(value);
  if (/^\s*[{[]/.test(text)) {
    try { return wordsOf(JSON.parse(text), depth + 1); } catch { return [text]; }
  }
  return [text];
}
function wordsOfCall(call: ScriptRequest): string[] {
  const url = new URL(call.url);
  return [`${url.origin}${url.pathname}`, ...url.searchParams.values(), ...wordsOf([call.query, call.body])];
}

/**
 * 这一段脚本发出的请求里，哪些会计费。不按 HTTP 方法判：有的服务商用 GET 下单，登录、上传、按任务号查询又常常是 POST。
 * 带着这次的提示词就是在下单；没带提示词的写请求，引用了前面回话里的任务号就是在查那一单，
 * 其余带着模型名、或者已经下过一单之后再写的，都按会计费算——多问一次，好过多扣一次。
 */
export function createBilledRequestReader(input: { prompt: string; model: string }) {
  const sent = new Set<string>();
  const handles = new Set<string>();
  let ordered = false;
  const prompt = input.prompt.trim();
  const has = (words: readonly string[], text: string) => text.length > 0 && words.some((word) => word.includes(text));
  // 提示词很短（「猫」）时只认一字不差的那一格，免得链接里碰巧有这个字就当成下单。
  const asks = (words: readonly string[]) => prompt.length >= 12 ? has(words, prompt) : prompt.length > 0 && words.some((word) => word.trim() === prompt);
  return {
    carriesPrompt: (call: ScriptRequest) => asks(wordsOfCall(call)),
    bills(call: ScriptRequest): boolean {
      const words = wordsOfCall(call);
      for (const word of words) if (word.length <= 20_000) sent.add(word);
      const bills = asks(words)
        || (isScriptWrite(call.method) && ![...handles].some((handle) => has(words, handle)) && (ordered || has(words, input.model)));
      if (bills) ordered = true;
      return bills;
    },
    /** 回话里的任务号：够长、不是链接、也不是把我们发的字原样念回来。 */
    replied(response: unknown): void {
      for (const word of wordsOf(response)) {
        if (word.length >= 8 && word.length <= 200 && !/^https?:/i.test(word) && !has([...sent], word)) handles.add(word);
      }
    },
  };
}
