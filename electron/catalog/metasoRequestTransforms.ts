import { desktopT } from "../desktopStrings";
import { z } from "zod";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { H3_RATIOS, H3_RESOLUTIONS, H3_SWITCHES, IMAGE_FORMATS, IMAGE_SIZES, IMAGE_TIERS } from "../shared/catalog/metasoH3";
import { registerRequestTransform, type RequestTransformContext } from "../tasks/requestTransforms";
import { mediaContent, minimaxContent } from "./minimaxContentCodec";

const text = z.string().trim().min(1);
const url = z.string().min(1).refine(value => value.trim() === value, "Invalid media URL");
const wrapped = z.object({ url }).strict();
const parts = z.array(z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text }).strict(),
  z.object({ type: z.literal("image_url"), image_url: wrapped, role: z.enum(["first_frame", "last_frame", "reference_image"]) }).strict(),
  z.object({ type: z.literal("video_url"), video_url: wrapped, role: z.enum(["reference_video", "base_video"]) }).strict(),
  z.object({ type: z.literal("audio_url"), audio_url: wrapped, role: z.literal("reference_audio") }).strict(),
]));
const mediaKeys = ["first_frame_url", "last_frame_url", "reference_image_urls", "reference_video_urls", "reference_audio_urls", "base_video_url"];
const mediaList = z.union([url, z.array(url)]);
const sourceMetadata = z.object({
  hasAudio: z.literal(true).optional(), fps: z.literal(24).optional(),
  width: z.number().int().positive().multipleOf(32).optional(), height: z.number().int().positive().multipleOf(32).optional(),
  frameCount: z.number().int().min(107).max(362).refine(n => (n - 107) % 17 === 0).optional(),
  duration: z.number().positive().max(15).optional(), durationSeconds: z.number().positive().max(15).optional(),
}).refine(({ width, height }) => !width || !height || (width * height >= 768 * 768 && width * height <= 768 * 1344),
  "Invalid base_video pixel area");

function hasMedia(body: JsonRecord) {
  return mediaKeys.some(key => Array.isArray(body[key]) ? body[key].length > 0 : body[key] !== undefined);
}

function checkMetadata(input: JsonRecord) {
  for (const key of ["source_video_metadata", "base_video_metadata", "sourceVideoMetadata", "baseVideoMetadata"]) {
    if (input[key] !== undefined) sourceMetadata.parse(input[key]);
  }
  for (const kind of ["video", "audio"]) {
    const times = input[`reference_${kind}_durations`];
    if (times === undefined) continue;
    const seconds = z.array(z.number().nonnegative().finite()).parse(times);
    if (seconds.reduce((sum, n) => sum + n, 0) > 15) throw new Error(desktopT("h3.duration"));
  }
}

function buildContent(body: JsonRecord, regeneration = false) {
  if (body.content !== undefined && hasMedia(body)) throw new Error(desktopT("h3.mixed"));
  for (const key of mediaKeys) if (body[key] !== undefined) mediaList.parse(body[key]);
  const content = parts.parse(body.content !== undefined ? body.content : [
    ...minimaxContent(body, text.parse(body.prompt)).content, ...mediaContent("video_url", "base_video", body.base_video_url),
  ]);
  const roles = content.map(item => item.type === "text" ? item.type : item.role);
  const count = (role: typeof roles[number]) => roles.filter(value => value === role).length;
  if (!count("text")) throw new Error(desktopT("h3.prompt"));
  if (count("base_video") !== Number(regeneration) || (regeneration && roles.at(-1) !== "base_video")) {
    throw new Error(desktopT("h3.base"));
  }
  const first = count("first_frame");
  const last = count("last_frame");
  const images = count("reference_image") + first + last;
  const videos = count("reference_video");
  const audios = count("reference_audio");
  if (first > 1 || last > first) throw new Error(desktopT("h3.frames"));
  if (first && (videos || audios)) throw new Error(desktopT("h3.frameMedia"));
  if (audios && !images && !videos) throw new Error(desktopT("h3.audio"));
  if (images > 9 || videos > 3 || audios > 3) {
    throw new Error(desktopT("h3.count"));
  }
  return content;
}

const videoParams = z.object({
  resolution: z.enum(H3_RESOLUTIONS),
  fast_mode: z.boolean().default(H3_SWITCHES.fast_mode),
  context_ir_enabled: z.boolean().default(H3_SWITCHES.context_ir_enabled),
  generate_audio: z.boolean().default(H3_SWITCHES.generate_audio),
  generate_tail_frame: z.boolean().default(H3_SWITCHES.return_last_frame),
  aigc_watermark: z.boolean().default(H3_SWITCHES.watermark),
});
function switchValue(primary: unknown, alias: unknown) {
  return primary !== undefined ? primary : alias;
}
function generation(body: JsonRecord, refine: boolean) {
  const content = buildContent(body);
  const media = content.some(item => item.type !== "text");
  const ratio = z.enum(["adaptive", ...H3_RATIOS]).default(media ? "adaptive" : "16:9")
    .parse(body.ratio === undefined ? body.aspect_ratio : body.ratio);
  if (!media && ratio === "adaptive") throw new Error(desktopT("h3.ratio"));
  const duration = z.number().int().min(4).max(body.resolution === "2K" ? 15 : 30).parse(body.duration);
  const common = { model: "MiniMax-H3", content, duration, ratio };
  if (!refine) {
    return {
      ...common,
      ...videoParams.parse({
        ...body,
        generate_tail_frame: switchValue(body.generate_tail_frame, body.return_last_frame),
        aigc_watermark: switchValue(body.aigc_watermark, body.watermark),
      }),
    };
  }
  if (body.resolution !== undefined || body.fast_mode !== undefined) {
    throw new Error(desktopT("h3.refine"));
  }
  return common;
}

function regeneration(body: JsonRecord) {
  const common = z.object({
    resolution: z.literal("2K").default("2K"), aigc_watermark: videoParams.shape.aigc_watermark,
  }).parse({ ...body, aigc_watermark: switchValue(body.aigc_watermark, body.watermark) });
  if (body.fast_mode !== undefined) throw new Error(desktopT("h3.fast"));
  const byTask = body.source_task_id !== undefined;
  if (byTask === (body.content !== undefined || hasMedia(body))) throw new Error(desktopT("h3.source"));
  const source = byTask ? { source_task_id: text.parse(body.source_task_id) } : { content: buildContent(body, true) };
  return { model: "MiniMax-H3", ...common, ...source };
}

function imageSize(body: JsonRecord, extras: JsonRecord = {}) {
  const rawCustom = body.custom_size !== undefined ? body.custom_size : extras.custom_size;
  const custom = z.string().trim().optional().parse(rawCustom) || z.string().trim().optional().parse(body.size);
  if (!custom) {
    if (body.aspect_ratio === undefined && body.resolution === undefined) return "2560x1440";
    const ratio = text.default("16:9").parse(body.aspect_ratio);
    const tier = z.enum(IMAGE_TIERS).default("2K").parse(body.resolution);
    if (!Object.prototype.hasOwnProperty.call(IMAGE_SIZES, ratio)) throw new Error(desktopT("h3.imageRatio"));
    return IMAGE_SIZES[ratio as keyof typeof IMAGE_SIZES][IMAGE_TIERS.indexOf(tier)];
  }
  if (!/^[1-9]\d*x[1-9]\d*$/.test(custom)) throw new Error(desktopT("h3.size"));
  const [w, h] = custom.split("x").map(Number);
  if (w * h < 655360 || w * h > 20000000 || w * 3 < h || h * 3 < w) throw new Error(desktopT("h3.pixels"));
  return custom;
}
const imageInputs = z.array(z.union([url.transform(image_url => ({ image_url })), z.object({ image_url: url }).strict()])).max(3);
function imageBody(body: JsonRecord, request: JsonRecord, extras: JsonRecord = {}) {
  const prompt = text.parse(body.prompt);
  if (Array.from(prompt).length > 2000) throw new Error(desktopT("h3.imagePrompt"));
  const images = imageInputs.default([]).parse(body.images);
  if ((request.kind === "image_edit" || body.mode === "edit" || body.mode === "image_edit") && !images.length) throw new Error(desktopT("h3.edit"));
  const output_format = z.enum(IMAGE_FORMATS).default("jpeg").parse(body.output_format);
  return {
    model: "MiniMax-H3-Image", prompt, size: imageSize(body, extras), output_format,
    ...(output_format === "png" ? {} : { output_compression: z.number().int().min(0).max(100).default(95).parse(body.output_compression) }),
    enhance_prompt: z.boolean().default(true).parse(body.enhance_prompt),
    ...(images.length ? { images } : {}),
  };
}

function register(name: string, build: (body: JsonRecord, request: JsonRecord, extras: JsonRecord) => JsonRecord) {
  const transform = (body: unknown, context: RequestTransformContext, allowEmptyPromptForPreview: boolean) => {
    if (!isJsonRecord(body)) throw new Error(desktopT("h3.json"));
    const request = isJsonRecord(context.request) ? context.request : {};
    const extras = isJsonRecord(request.extras) ? request.extras : {};
    if (body.callback_url !== undefined || extras.callback_url !== undefined) throw new Error(desktopT("h3.callback"));
    checkMetadata(body);
    checkMetadata(extras);
    // 价格预览 IPC 会清空 request.prompt（不让正文过 IPC）；仅在此剥离态且无显式 content/非法值时用占位词测出真实请求体结构
    const effectiveBody = allowEmptyPromptForPreview
      && request.prompt === ""
      && body.content === undefined
      && (body.prompt === "" || body.prompt === undefined)
      ? { ...body, prompt: "…" }
      : body;
    return build(effectiveBody, request, extras);
  };
  registerRequestTransform(
    name,
    (body, context) => transform(body, context, true),
    (body, context) => { transform(body, context, false); },
  );
}

register("metaso-minimax-h3-content", body => generation(body, false));
register("metaso-h3-context-ir-content", body => generation(body, true));
register("metaso-h3-regeneration-body", regeneration);
register("metaso-h3-image-body", imageBody);
