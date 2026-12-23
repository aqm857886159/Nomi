import type { ModelParameterControl } from "../videoCapabilities/types";

// 参数枚举值的显示名——「接口里的原始词 → 创作者读得懂的名字」的唯一家。
// 参数选项的 `label` 不许是接口原词（low / medium / high …）：档案里凡是这类枚举都走 `enumOptions`，
// 认不得的词直接在模块加载时抛错，不会悄悄把原词印到界面上。
// 英文译法在 `src/i18n/locales/modelDisplayText.ts`（同一批中文名的 en 表）。
const ENUM_LABELS: Readonly<Record<string, string>> = {
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  max: "最高",
  basic: "标准",
  ultra: "极致",
  auto: "auto",
  transparent: "透明底",
  opaque: "不透明",
  loop: "循环",
  "one-shot": "单次",
  triangle: "三角",
  quad: "四边",
  word: "按词",
  character: "按字符",
};

export function enumOptions(values: readonly string[]): ModelParameterControl["options"] {
  return values.map((value) => {
    const label = ENUM_LABELS[value];
    if (label === undefined) throw new Error(`enumOptions: no display name for enum value "${value}" — add it to enumLabels.ts`);
    return { value, label };
  });
}
