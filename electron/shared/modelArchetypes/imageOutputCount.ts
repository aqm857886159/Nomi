import type { ModelParameterControl } from "../videoCapabilities/types";

/** Numeric wire values shared by image generation and editing modes that declare n. */
export function imageOutputCount(max: number): ModelParameterControl {
  return {
    key: "n", label: "出图张数", type: "number", defaultValue: 1,
    min: 1, max, step: 1, options: [],
  };
}
