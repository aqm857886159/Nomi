import { describe, expect, it } from "vitest";
import { MODEL_ARCHETYPES } from "../../../../../electron/shared/modelArchetypes/builtInCatalog";
import { isAutoOptionValue } from "../../../../../electron/shared/aspectRatioValue";
import { enModelDisplayText } from "../../../../i18n/locales/modelDisplayText";

// 普查：参数面板里的选项显示名不得是接口里的原始枚举词（low / medium / high …）。
// 显示名只从参数定义这一个主人取；只靠肉眼走查会漏（12-20 中文版「质量」两档显示英文原值）。
// 放过的合法原值：带数字的（720p、16:9、2K）、自动档（渲染层本地化）、以及本身就是文件格式 / 语言码 / 厂牌档位词的控件（CODE_KEYS，创作者认的就是这个词）。
const RAW_WORD = /^[a-z]{2,}$/;
const CODE_KEYS = new Set(["output_format", "language_code", "resolution", "mode"]);
const KEEP_RAW = new Set(["auto", "png", "jpg", "jpeg", "webp", "mp3", "wav", "mp4", "json", "hd", "uhd", "pro", "lite", "fast", "mini", "flash", "turbo", "standard"]);

function rawEnumLabels(): string[] {
  const hits: string[] = [];
  for (const archetype of MODEL_ARCHETYPES) {
    for (const mode of archetype.modes) {
      for (const control of mode.params ?? []) {
        if (control.type !== "select" || CODE_KEYS.has(control.key)) continue;
        for (const option of control.options ?? []) {
          const label = String(option.label);
          if (label === String(option.value) && RAW_WORD.test(label) && !isAutoOptionValue(label) && !KEEP_RAW.has(label)) hits.push(`${archetype.id}/${mode.id}/${control.key}=${label}`);
        }
      }
    }
  }
  return hits;
}

describe("参数选项显示名普查", () => {
  it("没有选项把原始英文枚举词当显示名", () => {
    expect(rawEnumLabels()).toEqual([]);
  });

  it("质量档位的中文名都有英文译法", () => {
    for (const zh of ["低", "中", "高", "超高", "最高", "标准"]) expect(enModelDisplayText[zh], zh).toBeTruthy();
  });
});
