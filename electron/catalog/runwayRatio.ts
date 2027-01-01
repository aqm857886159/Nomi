/**
 * Runway ratio geometry — orientation-based normalization, split from runwayOfficial.ts
 * (R9 size gate). Video + image duals live together here.
 *
 * **视频侧的枚举与判别不住在这里**：它们是「Runway union 的线缆事实」，唯一真相源在
 * `electron/shared/videoCapabilities/runwayWireFacts.ts`——因为**能力面**（各档案的
 * `vendorParams.runway`，住 shared/）与**传输侧归一器**（本文件的消费者 runwayOfficial.ts）
 * 说的必须是同一组值：UI 选得到的就得是发得出去的。分层纪律 R26 规定 `electron/shared/` 不得
 * import `electron/catalog/`，所以那张表只能住 shared，本文件**消费**它而不再自持副本。
 * （此前两处各有一份 = 一个事实两个作者，正是本轮合并要消掉的 P1 并行实现。）
 *
 * 图像侧的 `RUNWAY_IMAGE_RATIO_REMAP` / `runwayRatioOrientation` 与视频侧无重叠，继续住这里。
 * 字段对账见 docs/research/2026-09-02-docaudit-fal-runway-etc.md。
 */
import { landAspectRatio, readAspectRatioGeometry } from "../shared/aspectRatioValue";
import { RUNWAY_WAN_TIERS, runwayVideoRatioEnumForModel } from "../shared/videoCapabilities/runwayWireFacts";

// 旧项目的 4:3、1:1、3:4 用短边命名。按同一清晰度档迁移，不能按接近默认像素面积来猜。
const LEGACY_WAN_PIXELS = new Map([
  ["640:480", "720:544"], ["480:480", "624:624"], ["480:640", "544:720"],
  ["960:720", "1104:832"], ["720:720", "960:960"], ["720:960", "832:1104"],
  ["1440:1080", "1648:1248"], ["1080:1080", "1440:1440"], ["1080:1440", "1248:1648"],
]);

/**
 * 单一 per-model Runway 视频 ratio 归一化点。ratio 已是该模型合法枚举成员 → 原样返回；否则交给全仓同一个落地
 * （`landAspectRatio`）：同比例或同方向最接近的那一档，分辨率取和 1280×720 同档的。以前这里按面积挑，
 * Seedance 2.5 选 4:3、21:9 都会发成 1280:720。没有数字比例的写法（`adaptive`）按方形归一；
 * 方形也没有 → undefined（调用方据此 delete，让 Runway 用默认）。
 */
export function normalizeRunwayVideoRatio(model: string, ratio: string, hasPromptImage = false): string | undefined {
  const enumValues = runwayVideoRatioEnumForModel(model);
  if (!enumValues) return ratio || undefined; // 未建模的模型不动
  let trimmed = ratio.trim();
  if (model === "wan3") {
    trimmed = LEGACY_WAN_PIXELS.get(trimmed) ?? trimmed;
    if (hasPromptImage) {
      return RUNWAY_WAN_TIERS.find(({ auto, pixels }) => auto === trimmed || pixels.includes(trimmed))?.auto ?? "auto_720p";
    }
  }
  if (!trimmed || enumValues.includes(trimmed)) return trimmed || undefined;
  const control = { key: "ratio", defaultValue: "1280:720", options: enumValues.map((value) => ({ value })) };
  const landed = landAspectRatio(readAspectRatioGeometry(trimmed) ? trimmed : "1:1", [control]);
  return landed.ok ? String(landed.value) : undefined;
}

/**
 * 图像侧：在某模型的**官方 ratio 枚举**里挑一个与目标朝向匹配的合法值。枚举本身不在这里——唯一真相源是
 * `electron/shared/imageCapabilities/runwayImageWireFacts.ts`（与档案的 `vendorParams.runway` 同源）。
 *
 * **这个函数取代了原先的 `RUNWAY_IMAGE_RATIO_REMAP`**（2026-09-02 拆平台档案时删）。那张表是
 * 「平台档案 `runway-image` 给全部 9 个产品发同一套比例」的**打补丁**：能力面给非法值 → 传输层
 * 按朝向偷偷改写三个模型（muse / gpt_image_2 / seedream5_lite）。补丁本身还漏——照官方 spec 逐模型
 * 对账，**10 个变体里 10 个**都至少有一个非法值（`1360:768`/`768:1360` 全员不收），只补三个远远不够。
 * 现在能力面（各模型档案的 `vendorParams.runway`）只给得出该模型 enum 内的值，这里退化为
 * **纵深防御**：只有绕过 UI 的 headless / MCP 手写参数才会走到落点逻辑。
 *
 * **落点判据是「形状最接近」，不是「面积最接近」**。
 * 图像模型的 enum 常常同时提供 16:9(1.78) 与 21:9(2.33) 这类同朝向但画幅迥异的档，且各档面积
 * 跨度极大（gpt_image_2 从 1.8M 到 6.3M 像素）。按面积挑会把用户要的 `1280:720`(16:9) 落到
 * `2048:880`(2.33)——朝向"对"了，画幅整个变形。按**宽高比**挑则落到 `2560:1440`，正好是 16:9。
 * （这也正是被删的手工表 `RUNWAY_IMAGE_RATIO_REMAP` 当初挑的那三个值：它编码的就是"保形状"。）
 * 同宽高比多档时取**面积最接近 1280×720** 的那个作次级判据，避免无谓地跳到 4K 档。
 */
export function pickRunwayImageRatioForOrientation(
  enumValues: readonly string[],
  orientation: "square" | "landscape" | "portrait",
  targetAspect?: number,
): string | undefined {
  const ideal = targetAspect ?? (orientation === "square" ? 1 : orientation === "landscape" ? 16 / 9 : 9 / 16);
  let best: string | undefined;
  let bestAspectScore = Infinity;
  let bestAreaScore = Infinity;
  for (const value of enumValues) {
    const m = value.match(/^(\d+)\s*[:x]\s*(\d+)$/);
    if (!m) continue; // auto / auto_1k / auto_2k 不参与形状匹配
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (!a || !b) continue;
    const o = a === b ? "square" : a > b ? "landscape" : "portrait";
    if (o !== orientation) continue;
    const aspectScore = Math.abs(a / b - ideal);
    const areaScore = Math.abs(a * b - 1280 * 720);
    // 先比形状；形状实质相同（差 <0.01）时再比面积。
    if (aspectScore < bestAspectScore - 0.01 || (Math.abs(aspectScore - bestAspectScore) <= 0.01 && areaScore < bestAreaScore)) {
      best = value;
      bestAspectScore = Math.min(aspectScore, bestAspectScore);
      bestAreaScore = areaScore;
    }
  }
  return best;
}

/** 从共享 ratio（"1024:1024" / "1280:720" / "auto_1k"…）判朝向。auto_* 视为方形。 */
export function runwayRatioOrientation(ratio: string): "square" | "landscape" | "portrait" {
  const m = ratio.match(/^(\d+)\s*[:x]\s*(\d+)$/);
  if (!m) return "square"; // auto_1k / auto_2k / 未知 → 方
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!w || !h || w === h) return "square";
  return w > h ? "landscape" : "portrait";
}
