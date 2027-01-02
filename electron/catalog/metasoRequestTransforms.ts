import { desktopT } from "../desktopStrings";
import { z } from "zod";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import {
  HAPPY_WAN_MAX_SEED, H3_MEDIA, H3_RATIOS, H3_RESOLUTIONS, H3_SWITCHES, IMAGE_FORMATS, IMAGE_SIZES, IMAGE_TIERS,
  METASO_VIDEO_TRANSFORM, METASO_VIDEOS, type MetasoVideo,
} from "../shared/catalog/metasoH3";
import { registerRequestTransform, type RequestTransformContext } from "../tasks/requestTransforms";
import { mediaContent, minimaxContent } from "./minimaxContentCodec";

const text = z.string().trim().min(1);
const url = z.string().min(1).refine(value => value.trim() === value, "Invalid media URL");
const wrapped = z.strictObject({ url });
const parts = z.array(z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("text"), text }),
  z.strictObject({ type: z.literal("image_url"), image_url: wrapped, role: z.enum(["first_frame", "last_frame", "reference_image"]) }),
  z.strictObject({ type: z.literal("video_url"), video_url: wrapped, role: z.enum(["reference_video", "base_video"]) }),
  z.strictObject({ type: z.literal("audio_url"), audio_url: wrapped, role: z.literal("reference_audio") }),
]));
const mediaKeys = ["first_frame_url", "last_frame_url", "reference_image_urls", "reference_video_urls", "reference_audio_urls", "base_video_url"];
const mediaList = z.union([url, z.array(url)]);
const sourceMetadata = z.object({
  hasAudio: z.literal(true).optional(), fps: z.literal(24).optional(),
  width: z.int().positive().multipleOf(32).optional(), height: z.int().positive().multipleOf(32).optional(),
  frameCount: z.int().min(107).max(362).refine(n => (n - 107) % 17 === 0).optional(),
  duration: z.number().positive().max(15).optional(), durationSeconds: z.number().positive().max(15).optional(),
}).refine(({ width, height }) => !width || !height || (width * height >= 768 * 768 && width * height <= 768 * 1344),
  "Invalid base_video pixel area");

function hasMedia(body: JsonRecord) {
  return mediaKeys.some(key => Array.isArray(body[key]) ? body[key].length > 0 : body[key] !== undefined);
}

function checkMetadata(input: JsonRecord, spec?: MetasoVideo) {
  if (input.callback_url !== undefined) throw new Error(desktopT("h3.callback"));
  if (spec) {
    const unsupported = ["fast_mode", "context_ir_enabled", "source_task_id", "base_video_url"];
    if (spec.modelKey !== "happywan") {
      if (spec.modelKey !== "seedance-2.5") unsupported.push("output_format");
      for (const flag of [input.aigc_watermark, input.watermark]) {
        if (flag !== undefined && flag !== false) throw new Error(desktopT("metaso.watermark"));
      }
    }
    const key = unsupported.find(name => input[name] !== undefined);
    if (key) throw new Error(desktopT("metaso.unsupported", { key }));
  }
  const limit = (spec ?? H3_MEDIA).referenceSeconds;
  for (const key of ["source_video_metadata", "base_video_metadata", "sourceVideoMetadata", "baseVideoMetadata"]) {
    if (input[key] !== undefined) sourceMetadata.parse(input[key]);
  }
  for (const kind of ["video", "audio"]) {
    const times = input[`reference_${kind}_durations`];
    if (times === undefined) continue;
    const seconds = z.array(z.number().min(spec?.modelKey === "happywan" ? 2 : 0)).parse(times);
    if (seconds.reduce((sum, n) => sum + n, 0) > limit) throw new Error(desktopT("h3.duration", { limit }));
  }
}

function buildContent(body: JsonRecord, regeneration = false, limits = H3_MEDIA) {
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
  if (first > 1 || last > 1 || (!limits.singleLast && last > first)) {
    throw new Error(desktopT(limits.singleLast ? "metaso.frames" : "h3.frames"));
  }
  if ((first || last) && (videos || audios || (!limits.mixedStills && count("reference_image")))) {
    throw new Error(desktopT(limits.mixedStills ? "h3.frameMedia" : "metaso.frameMedia"));
  }
  if (!limits.audioOnly && audios && !images && !videos) throw new Error(desktopT("h3.audio"));
  if (images > limits.images || videos > limits.videos || audios > limits.audios) {
    throw new Error(desktopT("h3.count", { images: limits.images, videos: limits.videos, audios: limits.audios }));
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
  const duration = z.int().min(4).max(body.resolution === "2K" ? 15 : 30).parse(body.duration);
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

const happyWanParameters = z.strictObject({
  generate_audio: z.boolean().optional(),
  seed: z.int().min(0).max(HAPPY_WAN_MAX_SEED).optional(),
  output_format: z.literal("mp4").optional(),
});
const seedance20Parameters = z.strictObject({
  generate_audio: z.boolean().optional(),
  seed: z.int().optional(),
});
const seedance25Parameters = seedance20Parameters.extend({
  output_format: z.literal("mp4").optional(),
});

function definedEntries(record: Record<string, unknown> | undefined) {
  if (!record) return {};
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined));
}

function vendorVideo(body: JsonRecord, spec: MetasoVideo) {
  const content = buildContent(body, false, spec);
  const adaptive = spec.modelKey === "happywan" || content.some(item => item.type !== "text");
  const ratio = z.enum(["adaptive", ...H3_RATIOS]).default(adaptive ? "adaptive" : "16:9")
    .parse(switchValue(body.ratio, body.aspect_ratio));
  if (!adaptive && ratio === "adaptive") throw new Error(desktopT("h3.ratio"));
  const common = {
    model: spec.modelKey, content, ratio,
    resolution: z.enum(spec.resolutions).default("720p").parse(body.resolution),
    duration: z.int().min(spec.min).max(spec.max).parse(body.duration),
    generate_tail_frame: videoParams.shape.generate_tail_frame.parse(switchValue(body.generate_tail_frame, body.return_last_frame)),
  };
  if (spec.modelKey !== "happywan") {
    const schema = spec.modelKey === "seedance-2.5" ? seedance25Parameters : seedance20Parameters;
    const nested = schema.optional().parse(body.model_parameters);
    const merged = schema.parse({
      ...definedEntries(z.object(schema.shape).parse(body)),
      ...definedEntries(nested),
    });
    // 官方默认 generate_audio=true；当只有默认有声且无 seed/output_format 时省略 model_parameters，
    // 既与官方示例一致、保持幂等，也确保未核价的 generate_audio=false 才触发独立扩展字段。
    const normalized = definedEntries({
      ...merged,
      generate_audio: merged.generate_audio === true ? undefined : merged.generate_audio,
    });
    return Object.keys(normalized).length > 0 ? { ...common, model_parameters: normalized } : common;
  }
  if (content.filter(item => item.type === "text").length !== 1) throw new Error(desktopT("metaso.singleText"));
  const nested = happyWanParameters.optional().parse(body.model_parameters);
  const model_parameters = happyWanParameters.parse({
    generate_audio: H3_SWITCHES.generate_audio, output_format: "mp4",
    ...definedEntries(z.object(happyWanParameters.shape).parse(body)), ...definedEntries(nested),
  });
  return {
    ...common, model_parameters,
    aigc_watermark: videoParams.shape.aigc_watermark.parse(switchValue(body.aigc_watermark, body.watermark)),
  };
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
const imageInputs = z.array(z.union([url.transform(image_url => ({ image_url })), z.strictObject({ image_url: url })])).max(3);
function imageBody(body: JsonRecord, request: JsonRecord, extras: JsonRecord = {}) {
  const prompt = text.parse(body.prompt);
  if (Array.from(prompt).length > 2000) throw new Error(desktopT("h3.imagePrompt"));
  const images = imageInputs.default([]).parse(body.images);
  if ((request.kind === "image_edit" || body.mode === "edit" || body.mode === "image_edit") && !images.length) throw new Error(desktopT("h3.edit"));
  const output_format = z.enum(IMAGE_FORMATS).default("jpeg").parse(body.output_format);
  return {
    model: "MiniMax-H3-Image", prompt, size: imageSize(body, extras), output_format,
    ...(output_format === "png" ? {} : { output_compression: z.int().min(0).max(100).default(95).parse(body.output_compression) }),
    enhance_prompt: z.boolean().default(true).parse(body.enhance_prompt),
    ...(images.length ? { images } : {}),
  };
}

function register(name: string, build?: (body: JsonRecord, request: JsonRecord, extras: JsonRecord) => JsonRecord) {
  const transform = (body: unknown, context: RequestTransformContext, allowEmptyPromptForPreview: boolean) => {
    if (!isJsonRecord(body)) throw new Error(desktopT("h3.json"));
    const request = isJsonRecord(context.request) ? context.request : {};
    const extras = isJsonRecord(request.extras) ? request.extras : {};
    const spec = build ? undefined : METASO_VIDEOS.find(row => row.modelKey === body.model);
    checkMetadata(body, spec);
    checkMetadata(extras, spec);
    // 价格预览 IPC 会清空 request.prompt（不让正文过 IPC）；仅在此剥离态且无显式 content/非法值时用占位词测出真实请求体结构
    const effectiveBody = allowEmptyPromptForPreview
      && request.prompt === ""
      && body.content === undefined
      && (body.prompt === "" || body.prompt === undefined)
      ? { ...body, prompt: "…" }
      : body;
    if (build) return build(effectiveBody, request, extras);
    if (!spec) throw new Error(desktopT("metaso.unsupported", { key: "model" }));
    return vendorVideo(effectiveBody, spec);
  };
  registerRequestTransform(
    name,
    (body, context) => transform(body, context, true),
    (body, context) => { transform(body, context, false); },
  );
}

register(METASO_VIDEO_TRANSFORM);
register("metaso-minimax-h3-content", body => generation(body, false));
register("metaso-h3-context-ir-content", body => generation(body, true));
register("metaso-h3-regeneration-body", regeneration);
register("metaso-h3-image-body", imageBody);
