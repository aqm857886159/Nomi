// APIMart https://docs.apimart.ai/en/api-reference/images/seedream-5-5/generation.md（2026-12-27 核）。
// 「4K output」按面板原顺序保留官方取整。控件、发包和反查计价档共用这张表。
export const SEEDREAM_55_MODEL = "seedream-5-5";
export const SEEDREAM_55_4K_SIZES: ReadonlyMap<string, string> = new Map([
  ["1:1", "2880x2880"], ["4:3", "3264x2448"], ["3:4", "2448x3264"],
  ["16:9", "3840x2160"], ["9:16", "2160x3840"], ["3:2", "3504x2336"],
  ["2:3", "2336x3504"], ["21:9", "4368x1872"], ["2:1", "4064x2032"], ["1:2", "2032x4064"],
]);
export const SEEDREAM_55_TIERS: readonly string[] = ["1K", "1.5K", "2K"];
