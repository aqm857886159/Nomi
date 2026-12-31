/**
 * 模型把数组/对象**写成了 JSON 字符串**时，边界层自己解开。**一个** owner。
 *
 * 2026-09-06 打包版实测：用户让 Agent（DeepSeek）「从原稿重拆 10 镜」，
 * 「创建或修改镜头卡」连着失败 6 次。模型自己在正文里说对了病因——
 * 「我看到参数需要是数组而不是字符串」「我把 JSON 字符串化两次了」——但它改不回来，
 * 因为每次拿到的回执是 9 个联合分支的 8 行矛盾诉求，加上被原样回显的整包 10 镜 payload。
 *
 * 这不是某个模型的怪癖。把结构化参数二次序列化是**所有**走 JSON 工具调用的模型都会犯的错，
 * 尤其是把 `arguments` 当成一个字符串字段来填的那批（DeepSeek / Qwen / 多数中转端点）。
 * 所以修在最早的共享边界：**参数契约本身**声明「数组，或同一个数组的 JSON 文本」，
 * 两种写法都收，收下之后都变成同一个已校验的数组。
 *
 * 为什么不是「放宽校验」：解出来的东西照样过**同一个** item schema。字符串分支只是
 * 一层运输编码，不是第二种数据形状——解不出、或解出来不是数组，仍然 fail-closed。
 */
import { z, type ZodType } from "zod";

/** JSON 文本 → 值。解不出就原样返回，让下游 schema 去报「期望数组」。 */
function parseJsonText(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  const first = trimmed[0];
  if (first !== "[" && first !== "{") return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

/** The marker documents the text encoding in the raw input schema. */
export const JSON_TEXT_BRANCH_MARKER = "[json-text form]";

const STRING_FORM_HINT = `${JSON_TEXT_BRANCH_MARKER} the same value serialized as JSON text. Prefer the structured form above: send the array itself, not a string containing it.`;

// Registry metadata follows describe() clones of the union.
const JSON_ARRAY_INPUT = z.registry<{ structured: true }>();

export function modelFacingBranch(schema: ZodType): ZodType {
  if (schema instanceof z.ZodUnion && JSON_ARRAY_INPUT.get(schema)?.structured) {
    const [array] = schema.options;
    if (array instanceof z.ZodType) return array;
  }
  return schema;
}

/** Decode JSON text through the same array parser. Only the structured form is advertised. */
export function jsonTolerantArray<T extends ZodType>(
  array: T,
  description?: string,
): z.ZodType<z.output<T>, z.input<T>> {
  // 声明出去的**输入**类型仍然只有结构化那一种。字符串分支是给模型的运输容错，
  // 不是给 TypeScript 调用方的第二种写法——把 `| string` 写进类型，仓库里每一个
  // 读 `nodes` 的地方都要先排除 string，那才是把一次容错扩散成一场类型污染。
  const structured = description ? array.describe(description) : array;
  const text = z.string().describe(STRING_FORM_HINT).transform(parseJsonText).pipe(array);
  const union = z.union([structured, text]);
  JSON_ARRAY_INPUT.add(union, { structured: true });
  return union as z.ZodType<z.output<T>, z.input<T>>;
}
