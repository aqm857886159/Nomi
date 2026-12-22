import { z } from "zod";

/**
 * 一个范围的两条跨字段约束：**要么都给要么都不给**、且末端大于起点。
 *
 * 为什么它必须在动词这一层（2026-09-18 扫描 · R17「防线建在最早能拦住的那层」）：宿主的
 * `inspect_source_range` / `read_waveform` 两条都强制这两条约束，而动词把两端各自声明成可选。
 * 模型只给 `startFrame` 时，翻译层过去会替它补一个 `endFrame: 0`，于是宿主回的是
 * 「Number must be greater than 0」——一个模型没写过的字段、一个它看不懂的数字。约束搬到动词上
 * 之后，pi 的校验器在**调用发出之前**就用动词自己的字段名说清哪儿不对，翻译层也不必再编造缺省值。
 */
export function rangeRefinement(startField: string, endField: string) {
  return (value: Record<string, unknown>, context: z.RefinementCtx): void => {
    const start = value[startField] as number | undefined;
    const end = value[endField] as number | undefined;
    if (start === undefined && end === undefined) return;
    if (start === undefined || end === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom, path: [start === undefined ? startField : endField],
        message: `give both ${startField} and ${endField}, or neither`,
      });
      return;
    }
    if (end <= start) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: [endField], message: `${endField} must be greater than ${startField}` });
    }
  };
}
