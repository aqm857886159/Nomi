// 「冬禾护手霜」：第一次打开 Nomi 看到的那条片子，全仓唯一定义。
// 主进程按它把随包文件写进项目，渲染层按它摆时间轴、画第一屏、给提示，测试也读它。
// 画面、配乐在 resources/first-film/；来源和许可见 THIRD_PARTY_NOTICES.md。

import type { CanvasPreviewState } from "./canvas/canvasMediaPreview";

/** 项目身份：再点一次打开的就是带这个身份的那一份。 */
export const FIRST_FILM_SEED_KEY = "example:winter-handcream";
/** 这条片子带来的素材在项目里的 kind，也是重填时认出「已经写过」的依据。 */
export const FIRST_FILM_ASSET_KIND = "first-film";
/** `nomi-local://runtime/first-film/<文件名>`：还没建项目时，第一屏从这里放片子。 */
export const FIRST_FILM_RUNTIME_BUNDLE = "first-film";

export type FirstFilmLocale = "zh-CN" | "en";
type Text = Readonly<Record<FirstFilmLocale, string>>;

export const FIRST_FILM_ASPECT = "9:16";

/** 随包文件自己的样子。时长、宽高由 demoAssetSeed.test.ts 用应用自己的探测核对，不靠手抄。 */
export const FIRST_FILM_MEDIA = {
  product: { file: "product.jpg", contentType: "image/jpeg", width: 1045, height: 1400, name: { "zh-CN": "冬禾-产品图.jpg", en: "Donghe product photo.jpg" } },
  shot1: { file: "1.mp4", contentType: "video/mp4", width: 496, height: 864, seconds: 5.056, name: { "zh-CN": "镜1.mp4", en: "Shot 1.mp4" } },
  shot2: { file: "2.mp4", contentType: "video/mp4", width: 496, height: 864, seconds: 5.056, name: { "zh-CN": "镜2.mp4", en: "Shot 2.mp4" } },
  shot3: { file: "3.mp4", contentType: "video/mp4", width: 496, height: 864, seconds: 5.056, name: { "zh-CN": "镜3.mp4", en: "Shot 3.mp4" } },
  music: { file: "music.mp3", contentType: "audio/mpeg", seconds: 14.236735, name: { "zh-CN": "配乐.mp3", en: "Music.mp3" } },
} as const satisfies Readonly<Record<string, FirstFilmMedia>>;

type FirstFilmMedia = {
  readonly file: string;
  readonly contentType: string;
  readonly name: Text;
  readonly width?: number;
  readonly height?: number;
  readonly seconds?: number;
};
export type FirstFilmMediaKey = keyof typeof FIRST_FILM_MEDIA;
export const FIRST_FILM_MEDIA_KEYS = Object.keys(FIRST_FILM_MEDIA) as readonly FirstFilmMediaKey[];
/** 第一屏上的静止画面，从成片里截的：片子停着时先看到它们，不用等视频解码。不进项目。 */
export const FIRST_FILM_STILLS = { ending: "ending.jpg", shots: ["still-1.jpg", "still-2.jpg", "still-3.jpg"] } as const;
export const FIRST_FILM_FILE_NAMES: ReadonlySet<string> = new Set([
  ...FIRST_FILM_MEDIA_KEYS.map((key) => FIRST_FILM_MEDIA[key].file), FIRST_FILM_STILLS.ending, ...FIRST_FILM_STILLS.shots,
]);
/** 随包文件的地址：只当场显示，不进项目文件。 */
export const firstFilmRuntimeUrl = (file: string): string => `nomi-local://runtime/${FIRST_FILM_RUNTIME_BUNDLE}/${file}`;

/** 写进项目以后每份素材的地址。小图和它的状态沿用落盘回执的写法。 */
export type FirstFilmAsset = { readonly url: string; readonly thumbnailUrl?: string; readonly previewState?: CanvasPreviewState };
export type FirstFilmAssets = Readonly<Record<FirstFilmMediaKey, FirstFilmAsset>>;

export const FIRST_FILM_NAME: Text = { "zh-CN": "冬禾护手霜", en: "Donghe Hand Cream" };

type FirstFilmShot = { readonly media: "shot1" | "shot2" | "shot3"; readonly nodeId: string; readonly frames: number; readonly title: Text; readonly prompt: Text };

/** 产品图那张卡。三段画面都照着它拍。 */
export const FIRST_FILM_PRODUCT_NODE = {
  nodeId: "first-film-product",
  title: { "zh-CN": "冬禾-产品图", en: "Donghe product photo" },
  prompt: {
    "zh-CN": "一支护手霜的白底产品图：白色铝管，墨绿色竖纹盖子，管身正中墨绿色「冬禾」二字，正面直立，柔和均匀的棚拍光，干净无杂物。",
    en: "Product photo on white: one white aluminium tube of hand cream, dark green ribbed cap, the brand name in dark green at the centre of the tube, standing upright, soft even studio light, nothing else in frame.",
  },
} as const;

/** 三段画面，按先后首尾相接。frames 是用在片子里的长度，每秒 30 格。 */
export const FIRST_FILM_SHOTS: readonly FirstFilmShot[] = [
  {
    media: "shot1", nodeId: "first-film-shot-1", frames: 152,
    title: { "zh-CN": "冬日手干", en: "Dry winter hands" },
    prompt: {
      "zh-CN": "冬天的窗边，窗外下着雪，一双干燥起皮的手轻轻搓在一起，近景，冷白的自然光，竖屏。",
      en: "By a snowy winter window, a pair of dry, flaking hands rub together, close-up, cool natural light, vertical frame.",
    },
  },
  {
    media: "shot2", nodeId: "first-film-shot-2", frames: 122,
    title: { "zh-CN": "挤霜抹开", en: "Squeeze and smooth in" },
    prompt: {
      "zh-CN": "照着产品图里的护手霜，从铝管里挤出一段乳白的霜落在手背上，指尖慢慢抹开，暖色的窗边光，特写，竖屏。",
      en: "Using the hand cream in the product photo, squeeze a line of white cream from the tube onto the back of a hand and smooth it in slowly, warm window light, extreme close-up, vertical frame.",
    },
  },
  {
    media: "shot3", nodeId: "first-film-shot-3", frames: 152,
    title: { "zh-CN": "产品定格", en: "Closing shot" },
    prompt: {
      "zh-CN": "产品图里的护手霜盖着盖子、盖子朝下稳稳立在木窗台上，整个画面只有这一支护手霜和它自己这一个盖子，没有任何多余的盖子；白色铝管，正中墨绿色「冬禾」二字清晰工整。身后是米色针织围巾，右后方一枝冬青（深绿色带尖刺的叶子和成簇红果）自始至终留在画面里，米色窗帘，窗外是雪景，暖光。镜头只极轻微地缓慢推近，两秒后完全停住不动；护手霜在画面中下部、高度不到画面一半，上方三分之一始终留白，竖屏。",
      en: "The hand cream from the product photo stands firmly on a wooden window sill with its cap on, cap down; the whole frame holds only this one tube and its own one cap, with no spare cap; white aluminium tube with the dark green brand name, clean and sharp, at the centre. A cream knitted scarf behind it, a sprig of holly (dark green spiky leaves and clusters of red berries) at the back right that stays in frame throughout, cream curtain, snow outside the window, warm light. A very slight slow push-in that comes to a full stop after two seconds; the hand cream sits in the lower middle of the frame, less than half its height, with the top third always empty, vertical frame.",
    },
  },
];

export const FIRST_FILM_FRAMES = FIRST_FILM_SHOTS.reduce((total, shot) => total + shot.frames, 0);

type FirstFilmLine = {
  readonly id: string;
  readonly text: Text;
  readonly startFrame: number;
  readonly endFrame: number;
  readonly style: "caption" | "title";
  readonly scale: number;
  readonly fontFamily: "default" | "songti";
  readonly position: { readonly x: number; readonly y: number };
};
const caption = (id: string, startFrame: number, endFrame: number, zh: string, en: string): FirstFilmLine => ({
  id, startFrame, endFrame, text: { "zh-CN": zh, en }, style: "caption", scale: 1.15, fontFamily: "default", position: { x: 0.5, y: 0.75 },
});

/** 护手霜自己的六句，换上他的照片时一起去掉。 */
export const FIRST_FILM_CAPTIONS: readonly FirstFilmLine[] = [
  caption("first-film-line-1", 2, 78, "一到冬天 手干起皮还倒刺", "Winter hands: dry, rough, peeling"),
  caption("first-film-line-2", 80, 152, "涂完黏糊糊 根本不想碰手机？", "Too sticky to touch your phone?"),
  caption("first-film-line-3", 152, 194, "冬禾这支铝管护手霜", "Donghe hand cream, in a metal tube"),
  caption("first-film-line-4", 195, 240, "一挤就是绵密云朵质地", "One squeeze, soft as a cloud"),
  caption("first-film-line-5", 241, 274, "一抹化水 润进纹里还不黏手", "It sinks right in. Never sticky."),
  caption("first-film-line-6", 288, 332, "冬禾护手霜", "Donghe Hand Cream"),
];

/** 最后那句大字：他改的就是这一句。 */
export const FIRST_FILM_ENDING: FirstFilmLine = {
  id: "first-film-ending", startFrame: 333, endFrame: 426,
  text: { "zh-CN": "这个冬天 把嫩手留住", en: "Keep your hands soft this winter" },
  style: "title", scale: 1.22, fontFamily: "songti", position: { x: 0.5, y: 0.21 },
};

/** 带进来的那段对话和片子同名：对话列表直接显示这个名字。 */
export const FIRST_FILM_LANE_NAMES: ReadonlySet<string> = new Set(Object.values(FIRST_FILM_NAME));

type FirstFilmTurn = { readonly role: "user" | "assistant"; readonly text: Text };
/** 做这条片子说的头两句。时间轴摆出来以前说的，只写在第一屏上，不带进项目里的那段对话。 */
export const FIRST_FILM_OPENING_LINES: readonly Text[] = [
  {
    "zh-CN": "我卖一款护手霜，品牌叫「冬禾」，白色铝管、墨绿色盖子。手上还没有产品照，先帮我做一张白底产品图……",
    en: "I sell a hand cream called Donghe, white metal tube, dark green cap. I have no product photo yet, so make me one on white first…",
  },
  {
    "zh-CN": "用这张产品图做一条 15 秒的竖屏带货短片，发抖音。冬天手干开裂的痛点开头，中间挤出来抹开的质感，结尾是产品和一句话……",
    en: "Use that photo to make a 15-second vertical ad for TikTok. Open on dry, cracked winter hands, then the cream being smoothed in, end on the product and one line…",
  },
];
/** 从他说的第三句开始，前两句见上。以他开头，接着往下聊时也是一段完整的对话。 */
export const FIRST_FILM_CONVERSATION: readonly FirstFilmTurn[] = [
  {
    role: "user",
    text: {
      "zh-CN": "三段都出好了，接着剪吧：按顺序排好，配上字幕和结尾那句大字，能直接发抖音。",
      en: "All three shots are done, so go ahead and edit: put them in order, add captions and the big closing line, ready to post.",
    },
  },
  {
    role: "assistant",
    text: {
      "zh-CN": "你听一遍口播和字幕节奏，如果需要微调某句字幕的时间点，或直接按 **9:16** 导出成 MP4，告诉我一声我就接着做。",
      en: "Listen through once for the voiceover and caption timing. If a caption should land earlier or later, or you want the **9:16** MP4 as it is, tell me and I'll carry on.",
    },
  },
  { role: "user", text: { "zh-CN": "第二段剪短一秒，节奏快一点，字幕跟着对上。", en: "Cut one second off the second shot, make it snappier, and keep the captions in sync." } },
  {
    role: "assistant",
    text: {
      "zh-CN": `第二段已从末尾剪短 1 秒，全片收紧到 **14.2 秒**（9:16 满屏无黑边）：\n\n- **节奏与画面**：${FIRST_FILM_SHOTS[1].title["zh-CN"]} 由 5.07 秒压到 4.07 秒（保留了挤霜、抹开和轻触手机的画面），${FIRST_FILM_SHOTS[2].title["zh-CN"]} 自动前移 1 秒无缝接上（0:09.13–0:14.20）。\n- **字幕同步**：「一抹化水 润进纹里还不黏手」已收齐到镜 2 切点（0:09.13）；镜 3 的「冬禾护手霜」和顶部宋体大字「这个冬天 把嫩手留住」也同步前移 1 秒对齐口播。\n\n预览检查全部通过，不过由于裁掉了镜 2 结尾 1 秒，最后一句口播的尾音如果试听觉得收得略急，可以告诉我再微调；满意的话直接说一声，我按 9:16 帮你导出 MP4。`,
      en: "Shot 2 is one second shorter, trimmed from the end, and the film is now **14.2 seconds** (9:16, full frame, no black bars):\n\n- **Pace and picture**: Shot 2 went from 5.07 to 4.07 seconds and still shows the squeeze, the smoothing in and the tap on the phone. Shot 3 moved up one second and follows straight on (0:09.13–0:14.20).\n- **Captions**: “It sinks right in. Never sticky.” now ends on the cut (0:09.13). “Donghe Hand Cream” and the large closing line “Keep your hands soft this winter” moved up one second with the voiceover.\n\nThe preview check passed. Because the last second of Shot 2 is gone, the voiceover may end a little abruptly there; tell me if you want it eased. If you're happy with it, say so and I'll export the 9:16 MP4.",
    },
  },
  { role: "user", text: { "zh-CN": "结尾那句大字再大一点，往下放一些，别贴着顶。", en: "Make the closing line bigger and bring it down a little, away from the top edge." } },
  {
    role: "assistant",
    text: {
      "zh-CN": "已调好：结尾「这个冬天 把嫩手留住」字号放大了一档，并下移到管尾上方一点的位置，既不贴顶、又留出干净呼吸感不压管身。如果看着满意，直接说一声我帮你导出 9:16 的 MP4。",
      en: "Done: “Keep your hands soft this winter” is one step larger and sits just above the tube, clear of the top edge without covering the product. If it looks right to you, say so and I'll export the 9:16 MP4.",
    },
  },
];

/** 片子带来的卡片。 */
export const FIRST_FILM_NODE_IDS: ReadonlySet<string> = new Set([FIRST_FILM_PRODUCT_NODE.nodeId, ...FIRST_FILM_SHOTS.map((shot) => shot.nodeId)]);
export const firstFilmResultId = (nodeId: string): string => `${nodeId}-result`;

// 数「他自己做过什么」（上手清单、首次出片、要不要问他遥测）时，随包带来的不算；
// 他在这份项目里自己拍的、自己聊的照算。认的是内容带没带进来，不是项目是不是示例。
/** 这张卡上的成品是随包带来的（他重拍过就换了成品，不再算）。 */
export const isShippedFirstFilmResult = (node: { readonly id: string; readonly result?: { readonly id?: string } }): boolean =>
  FIRST_FILM_NODE_IDS.has(node.id) && node.result?.id === firstFilmResultId(node.id);
/** 这条对话开头有几句助手的话是随包带来的。 */
export const shippedAssistantTurns = (laneName: string): number =>
  FIRST_FILM_LANE_NAMES.has(laneName) ? FIRST_FILM_CONVERSATION.filter((turn) => turn.role === "assistant").length : 0;

export const isFirstFilmLocale = (value: unknown): value is FirstFilmLocale => value === "zh-CN" || value === "en";
