import type { ModelParameterControl } from "../videoCapabilities/types";

/** Numeric wire values shared by image generation and editing modes that declare n. */
export function imageOutputCount(max: number): ModelParameterControl {
  return {
    key: "n", label: "出图张数", type: "select", defaultValue: 1,
    options: Array.from({ length: max }, (_, index) => ({ value: index + 1, label: String(index + 1) })),
  };
}
