/** 文字里允许断行的偏移集合（偏移 k 表示断在第 k-1 与第 k 个字符之间）。实现与理由见 phraseBoundaries.mjs。 */
export function phraseBoundaries(text: string): Set<number>
/** 按词边界切开（每段是一个不可再断的短语）。 */
export function phraseSplit(text: string): string[]
