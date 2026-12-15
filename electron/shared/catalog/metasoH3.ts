// Native MiniMax v2. The same enums drive the controls, validation and credit table.
export const METASO_SOURCE = { url: "https://metaso.cn/minimax-h3/api-docs/llms.txt", checkedAt: "2026-12-15" };
export const H3_RESOLUTIONS = ["480p", "512p", "768P", "1080p", "2K"] as const;
export const H3_RATIOS = ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] as const;
export const H3_SWITCHES = {
  fast_mode: false, context_ir_enabled: false, generate_audio: true, generate_tail_frame: false, aigc_watermark: false,
};
export const IMAGE_FORMATS = ["jpeg", "jpg", "png", "webp"] as const;
export const IMAGE_TIERS = ["1K", "2K", "4K"] as const;
export const IMAGE_SIZES = {
  "1:1": ["1024x1024", "2048x2048", "4096x4096"],
  "16:9": ["1376x768", "2720x1536", "5472x3072"],
  "9:16": ["768x1376", "1536x2720", "3072x5472"],
  "4:3": ["1184x896", "2368x1760", "4736x3552"],
  "3:4": ["896x1184", "1760x2368", "3552x4736"],
  "3:2": ["1248x832", "2496x1664", "5024x3360"],
  "2:3": ["832x1248", "1664x2496", "3360x5024"],
  "21:9": ["1568x672", "3136x1344", "6272x2688"],
  "3:1": ["1728x576", "3552x1184", "7104x2368"],
  "1:3": ["576x1728", "1184x3552", "2368x7104"],
} as const;
export const options = (values: readonly string[]) => values.map(value => ({ value, label: value }));
