// 设计实验室 · 「旧模型下架」取景台的目录行：APIMart 内置目录里**现役**的图片 / 视频 / 音频行（modelKey · 名字 · 档案 · 发布的方式）。
//
// 为什么抄一份：真身在 `electron/catalog/apimartImages.ts` / `apimartAudios.ts`，前者一路拉到 electron 本体，浏览器里加载不了
// （同 nodeComposerB3LabKit 的理由）。抄的这份由 `apimartLabRows.test.ts` 逐行对真身——目录一改这里就红，不会悄悄过期。
import type { ModelCatalogModelDto } from '../../../workbench/api/modelCatalogApi'

type Row = readonly [modelKey: string, labelZh: string, archetypeId: string, modes: readonly string[]]

export const APIMART_IMAGE_LAB_ROWS: readonly Row[] = [
  ["doubao-seedream-5-0-pro", "Seedream 5.0 Pro", "seedream-5-pro", ["text_to_image","image_edit"]],
  ["seedream-5-5", "Seedream 5.5", "seedream-5-5", ["text_to_image","image_edit"]],
  ["doubao-seedream-4.5", "Seedream 4.5", "seedream", ["text_to_image","image_edit"]],
  ["gemini-3.1-flash-image-preview", "Nano Banana 2", "nano-banana-2", ["text_to_image","image_edit"]],
  ["gpt-image-2", "GPT Image 2", "gpt-image-2", ["text_to_image","image_edit"]],
  ["gpt-image-2.5-flare", "GPT Image 2.5 Flare", "gpt-image-2.5-flare", ["text_to_image","image_edit"]],
  ["gpt-image-2.5-sunburst", "GPT Image 2.5 Sunburst", "gpt-image-2.5-sunburst", ["text_to_image","image_edit"]],
  ["gpt-image-2.6-flare", "GPT Image 2.6 Flare", "gpt-image-2.6-flare", ["text_to_image","image_edit"]],
  ["gpt-image-2.6-sunburst", "GPT Image 2.6 Sunburst", "gpt-image-2.6-sunburst", ["text_to_image","image_edit"]],
  ["gemini-nano-banana-2.1", "Nano Banana 2.1", "gemini-nano-banana-2.1", ["text_to_image","image_edit"]],
  ["gemini-nano-banana-2.1-ext", "Nano Banana 2.1 Ext", "gemini-nano-banana-2.1-ext", ["text_to_image","image_edit"]],
  ["gemini-nano-banana-3", "Nano Banana 3", "gemini-nano-banana-3", ["text_to_image","image_edit"]],
  ["gemini-nano-banana-3-ext", "Nano Banana 3 Ext", "gemini-nano-banana-3-ext", ["text_to_image","image_edit"]],
  ["gemini-3.1-flash-lite-image", "Nano Banana Lite", "gemini-3.1-flash-lite-image", ["text_to_image","image_edit"]],
  ["gemini-3.1-flash-lite-image-ext", "Nano Banana Lite Ext", "gemini-3.1-flash-lite-image-ext", ["text_to_image","image_edit"]],
  ["flux-3-image", "FLUX 3", "flux-3-image", ["text_to_image","image_edit"]],
  ["flux-3-image-klein", "FLUX 3 Klein", "flux-3-image-klein", ["text_to_image","image_edit"]],
  ["grok-imagine-image-2.0", "Grok Imagine Image 2.0 官方", "grok-imagine-image-2.0-official", ["text_to_image","image_edit"]],
  ["hy-image-v3.5-preview", "混元图像 3.5", "hy-image-v3.5-preview", ["text_to_image","image_edit"]],
  ["muse-image-ext", "Muse Image", "muse-image-ext", ["text_to_image","image_edit"]],
  ["wan2.7-image", "万相 2.7 图像", "wan2.7-image", ["text_to_image","image_edit"]],
  ["wan2.7-image-pro", "万相 2.7 图像 Pro", "wan2.7-image-pro", ["text_to_image","image_edit"]],
  ["gemini-3-pro-image-preview", "Gemini 3 Pro 图像", "gemini-image-3-pro", ["text_to_image","image_edit"]],
  ["grok-imagine-2.0-ext", "Grok Imagine 2.0", "grok-imagine-image-2", ["text_to_image"]],
  ["qwen-image-2.0", "Qwen-Image 2.0", "qwen-image", ["text_to_image","image_edit"]],
  ["qwen-image-3.0", "Qwen-Image 3.0", "qwen-image-3", ["text_to_image","image_edit"]],
  ["z-image-turbo", "Z-Image Turbo", "z-image-turbo", ["text_to_image"]],
]

export const APIMART_AUDIO_LAB_ROWS: readonly Row[] = [
  ["whisper-1", "Whisper", "apimart-whisper", ["transcribe"]],
  ["suno-v6", "Suno V6", "suno-v6", ["text_to_audio"]],
  ["suno-sounds-v6", "Suno Sounds V6", "suno-sfx-v6", ["text_to_audio"]],
  ["suno-v6-wild", "Suno V6 WILD", "suno-v6-wild", ["text_to_audio"]],
  ["suno-sounds-v6-wild", "Suno Sounds V6 WILD", "suno-sfx-v6-wild", ["text_to_audio"]],
  ["suno-v6-mini", "Suno V6 MINI", "suno-v6-mini", ["text_to_audio"]],
  ["suno-sounds-v6-mini", "Suno Sounds V6 MINI", "suno-sfx-v6-mini", ["text_to_audio"]],
  ["suno-v6.1", "Suno V6.1", "suno-v6.1", ["text_to_audio"]],
  ["suno-sounds-v6.1", "Suno Sounds V6.1", "suno-sfx-v6.1", ["text_to_audio"]],
  ["suno-v6.1-wild", "Suno V6.1 WILD", "suno-v6.1-wild", ["text_to_audio"]],
  ["suno-sounds-v6.1-wild", "Suno Sounds V6.1 WILD", "suno-sfx-v6.1-wild", ["text_to_audio"]],
  ["flowmusic-lyria-3.5", "Lyria 3.5", "lyria-3.5", ["text_to_audio"]],
  ["seed-audio-1.5", "Seed Audio 1.5", "seed-audio-1.5", ["text_to_audio"]],
]

export const APIMART_VIDEO_LAB_ROWS: readonly Row[] = [
  ["viduq3","Vidu Q3","vidu-q3",["image_to_video"]],
  ["kling-3.0-turbo","可灵 3.0 Turbo","kling-3.0-turbo",["text_to_video","image_to_video"]],
  ["happyhorse-1.1","HappyHorse 1.1","happyhorse-1.1",["text_to_video","image_to_video"]],
  ["grok-imagine-1.5-video-apimart","Grok Imagine 1.5","grok-imagine-1.5-video",["text_to_video","image_to_video"]],
  ["veo3.1-fast","Veo 3.1","veo-3.1",["text_to_video","image_to_video"]],
  ["kling-v3","可灵 3.0","kling-3.0",["text_to_video","image_to_video"]],
  ["doubao-seedance-2.0","Seedance 2.0","seedance-2-apimart",["text_to_video","image_to_video"]],
  ["doubao-seedance-2.5","Seedance 2.5","seedance-2.5-apimart",["text_to_video","image_to_video"]],
  ["doubao-seedance-2.5-sample","Seedance 2.5（样片模式）","seedance-2.5-apimart-sample",["text_to_video","image_to_video"]],
  ["seedance-2-6","Seedance 2.6","seedance-2-6-apimart",["text_to_video","image_to_video"]],
  ["MiniMax-H3","MiniMax H3","minimax-h3-apimart",["text_to_video","image_to_video"]],
  ["wan2.7","Wan 2.7","wan-2.7",["text_to_video","image_to_video"]],
  ["wan3.0-video","Wan 3.0","wan-3.0-apimart",["text_to_video","image_to_video"]],
  ["MiniMax-Hailuo-2.3","Hailuo 2.3","hailuo-2.3",["text_to_video","image_to_video"]],
  ["Omni-Flash-Ext","Omni-Flash-Ext","omni-flash-ext",["text_to_video","image_to_video"]],
  ["kling-v4","可灵 4.0","kling-v4",["text_to_video","image_to_video"]],
  ["magi-2","MAGI-2","magi-2",["text_to_video","image_to_video"]],
  ["kling-v4-flash","可灵 4.0 Flash","kling-v4-flash",["text_to_video","image_to_video"]],
  ["kling-v4.5-preview","可灵 4.5 Preview","kling-v4.5-preview",["text_to_video","image_to_video"]],
  ["MiniMax-H3-Max","MiniMax H3-Max","minimax-h3-max",["text_to_video","image_to_video"]],
  ["grok-imagine-video-1.5","Grok Imagine Video 1.5 官方","grok-imagine-video-1.5-official",["text_to_video","image_to_video"]],
  ["pixverse-v6","PixVerse V6","pixverse-v6",["text_to_video","image_to_video"]],
  ["pixverse-v6-max","PixVerse V6 Max","pixverse-v6-max",["text_to_video","image_to_video"]],
  ["muse-video-ext","Muse Video 2.0","muse-video-ext",["text_to_video","image_to_video"]],
  ["flux-3-video","FLUX 3 Video","flux-3-video",["text_to_video","image_to_video"]],
  ["flux-3-video-sample","FLUX 3 Video（样片模式）","flux-3-video-sample",["text_to_video","image_to_video"]],
  ["wan3.0-video-prime","Wan 3.0 Prime","wan-3.0-prime-apimart",["text_to_video","image_to_video"]],
  ["happywan","HappyWan","happywan",["text_to_video","image_to_video"]],
  ["happywan-prime","HappyWan Prime","happywan-prime",["text_to_video","image_to_video"]],
  ["veo3.1-fast-official","Veo 3.1 Fast 官方","veo3.1-fast-official",["text_to_video","image_to_video"]],
  ["veo3.1-quality-official","Veo 3.1 Quality 官方","veo3.1-quality-official",["text_to_video","image_to_video"]],
  ["viduq3-pro","Vidu Q3 Pro","viduq3-pro",["text_to_video","image_to_video"]],
  ["viduq3-turbo","Vidu Q3 Turbo","viduq3-turbo",["text_to_video","image_to_video"]],
  ["viduq4-preview","Vidu Q4 预览版","viduq4-preview",["image_to_video"]],
  ["gemini-omni-1.2-flash","Gemini Omni 1.2 Flash","gemini-omni-1.2-flash",["text_to_video","image_to_video"]],
  ["gemini-omni-1.2-flash-ext","Gemini Omni 1.2 Flash Ext","gemini-omni-1.2-flash-ext",["text_to_video","image_to_video"]],
  ["MiniMax-H3-Regeneration","MiniMax H3 再生成","minimax-h3-regeneration",["text_to_video"]],
]

/** 抄来的行 → 目录 DTO（与生产 `listModels` 同形；`toCatalogModelOptions` 再映射成下拉行）。 */
export function labCatalogRows(rows: readonly Row[], kind: 'image' | 'video' | 'audio'): ModelCatalogModelDto[] {
  return rows.map(([modelKey, labelZh, archetypeId, modes]) => ({
    modelKey, vendorKey: 'apimart', labelZh, kind, enabled: true, published: true, publishedModes: [...modes], availability: { usable: true },
    meta: { archetypeId }, createdAt: '2026-12-05', updatedAt: '2026-12-05',
  }) as unknown as ModelCatalogModelDto)
}
