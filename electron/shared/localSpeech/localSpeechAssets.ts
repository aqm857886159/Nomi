/**
 * 本地转写（离线）—— sidecar 引擎与权重清单（白名单，唯一 owner）。
 *
 * 用户硬约束（2026-09-17）：
 *  ① 权重**必须多语言**——`ggml-*.en` 一条都不许进这份清单。不是「先不列」，是列进来就会有人顺手选，
 *     而英语权重对中文输入只会输出英文翻译或垃圾，那是静默错误（P1：不留逃生口）。
 *  ② 语言由**音频自动检测**（`language=auto`），UI 语言只作提示不作判据。
 *  ③ 引擎二进制**不进安装包**，首次使用才下载；来源钉死版本 + sha256。
 *  ④ **没人说话的地方不喂给引擎**：whisper 碰到没人说话的音频会编话（英文 "Thank you."、中文「请不吝点赞 订阅」）。
 *     哪里有人说话，问引擎自带的人声检测；但听写时不开它：它把没人说话的地方掐掉再认，词的时间不换算回来
 *     （34 秒合成音最多偏 9.83 秒）。所以先单问一次，我们自己切好再送（`localSpeechSegments.ts`）。
 *     45 段没人说话的声音（音乐 26、音效 10、底噪 9）实测：只量静音时 40 多段出假字幕，问过之后剩 2 段。
 *
 * ── URL 为什么钉死、为什么不跟 latest ─────────────────────────────────────────
 * 上游 whisper.cpp 每天出 `bNNNN` 构建，**升一版就可能静默改变转写输出**（解码器阈值、
 * 分段规则都在动），而我们这边 diff 是空的——「同一条视频，昨天和今天出的字不一样」这种回归
 * 没人查得出来。OpenWhispr 的 `scripts/download-whisper-cpp.js` 顶注踩的正是这条，原话：
 * "Pinned to a tested build. Tracking the latest release let an upstream whisper.cpp bump change
 *  transcription output between app releases with no diff to review."
 * 所以：**引擎钉 release tag，权重钉 HuggingFace commit sha**（不用 `resolve/main`，分支会前进）。
 * 升版走 `docs/engineering/supply-chain-pins.json` 的巡检项，是一次带真素材复测的动作，不是顺手改个数字。
 *
 * ── 引擎二进制为什么取 OpenWhispr 的 fork 而不是上游 ───────────────────────────
 * 2026-09-17 实查两边的 release 资产：
 *  · 上游 `ggml-org/whisper.cpp` 的 `bNNNN` 构建**只出 Windows 与 Linux**，macOS 侧只有
 *    `whisper-*-xcframework.zip`（Apple 框架，不是可执行的 server）——mac arm64 无官方二进制可取。
 *  · 上游 Windows 包 `whisper-bin-x64.zip` 是 40 个文件的 `Release/` 目录，且**不带 MSVC 运行时**
 *    （实测无 msvcp140/vcruntime140）——在没装 VC++ 运行时的机器上是 0xC0000135 闪退（OpenWhispr CUS-113）。
 *  · `OpenWhispr/whisper.cpp` 0.0.10 两边都正好补上：mac 是单文件静态二进制（ad-hoc 签名，可直接跑），
 *    Windows 是单个 exe **外加 msvcp140 / vcruntime140 / vcruntime140_1 / vcomp140 四个运行时 DLL**。
 * 代价是「二进制由第三方组织托管」。这条用两道办法压住：**每个成员文件逐个 sha256 钉死**
 * （托管方换一个字节我们立刻红），加上 `docs/engineering/supply-chain-pins.json` 里那条带到期日的
 * 「改成我们自己构建/托管」欠账——登记不是防线（R17），所以它带到期日、到期即红。
 *
 * ── 为什么清单里只有一档（实测，不是拍脑袋）─────────────────────────────────────
 * 2026-09-17 用真素材（`NOMI_REAL_MEDIA_DIR` 登记的中英混口播 120 秒，M5 / Metal）逐档实测 CER，
 * 又拿另外三段真素材（技术口播 90s、产品演示 40s、纯中文口播 90s）复核，结论是**只有一档挣得到位置**：
 *
 *   档位                 体积     CER    速度      裁决
 *   large-v3-turbo-q5_0  574 MB   6.5%   11.5×实时  ← 唯一入选
 *   large-v3-q5_0       1081 MB   6.8%    7.1×实时  砍。贵 507 MB、慢 1.6 倍，质量在噪声里持平；
 *                                                  更要命的是产品演示那 40 秒它整段幻听成
 *                                                  「请不吝点赞 订阅 转发…」（Whisper 中文字幕语料的
 *                                                  经典幻觉），而 turbo 把同一段正确转了出来。
 *                                                  把它挂成「更稳」是在卖降级。
 *   medium-q5_0          539 MB   8.2%   13.3×实时  砍。只小 35 MB 却更差，没有存在理由。
 *   small-q5_1           190 MB  36.8%   30× 实时   砍。对普通话输出**繁体**、把 "web coding" 听成
 *                                                  「外部 coding」——省下的 384 MB 换来一份要逐句改的稿子，
 *                                                  不满足「中英都能用」。
 *
 * 所以这里**不摆一个只有一项的下拉**（R2：没有行动价值的信息就删）。档位这套结构留着，是因为
 * 「弱机器 / 纯 CPU 的 Windows 要一个更快的轻量档」是一条真实需求——但它得先有自己的实测数字，
 * 而不是先摆个选项再说。加第二档 = 补一段同样规格的实测（同素材、同表格），不是改个常量。
 */

import type { VerifiedAsset } from "../../downloads/verifiedAssetCache";

/** 缓存家族名：`userData/model-cache/local-speech/`。 */
export const LOCAL_SPEECH_CACHE_FAMILY = "local-speech";

/** 引擎 release 的钉死版本。改这个数字 = 换引擎，必须连带重测真素材（见文件头）。 */
export const LOCAL_SPEECH_ENGINE_RELEASE = "0.0.10";

/** 压缩包里的一个成员文件：解包后逐个按 sha256 复验，压缩包本身校验过不等于里面的东西没被换。 */
export type LocalSpeechEngineMember = Readonly<{ fileName: string; sizeBytes: number; sha256: string }>;

export type LocalSpeechEnginePlatform = Readonly<{
  /** `${process.platform}-${process.arch}`。没有这一条 = 这个平台不支持本地转写（显式 unsupported，不是 undefined，R17）。 */
  platformKey: string;
  /** 下载的压缩包本身（zip）。 */
  archive: VerifiedAsset;
  /** 解包后要落到磁盘的全部文件——少一个都算没装好。 */
  members: readonly LocalSpeechEngineMember[];
  /** 这些成员里哪一个是 whisper-server 可执行文件。 */
  executableFileName: string;
  /**
   * 这个构建有没有 GPU 加速。**它决定用户等多久，所以必须是实测出来的事实，不是猜的**：
   * mac 两条是 Metal 构建（2026-09-17 实测 120 秒音频 10.4 秒出结果，11.5× 实时）；
   * Windows 那条是 `-cpu` 构建，同一段音频在真机 20 核 CPU 上跑了 115.1 秒——**约 1× 实时**。
   * 差了一个数量级：十分钟的视频在 mac 上一分钟出稿，在 Windows 上要等十分钟。
   * 不把这件事说在前面，用户只会以为卡死了。
   */
  gpuAccelerated: boolean;
}>;

const ENGINE_BASE = `https://github.com/OpenWhispr/whisper.cpp/releases/download/${LOCAL_SPEECH_ENGINE_RELEASE}`;
const ENGINE_SOURCE_PAGE = "https://github.com/OpenWhispr/whisper.cpp/releases/tag/0.0.10";

/**
 * 每条的 `sha256` / `sizeBytes` 都是 2026-09-17 **实下载一次算出来的**（压缩包与解包后的每个成员各算一遍），
 * 不是抄 release 页面的。许可证：whisper.cpp 本体 MIT；Windows 那三个 vcruntime/msvcp/vcomp DLL 是
 * 微软 VC++ 可再发行运行时，按 Visual Studio 的 Redistributable 条款随应用分发。
 */
export const LOCAL_SPEECH_ENGINE_PLATFORMS: readonly LocalSpeechEnginePlatform[] = [
  {
    platformKey: "darwin-arm64",
    archive: {
      id: "whisper-server-darwin-arm64",
      fileName: "whisper-server-darwin-arm64.zip",
      downloadUrl: `${ENGINE_BASE}/whisper-server-darwin-arm64.zip`,
      sizeBytes: 1_326_241,
      sha256: "6a5f794e42549d61e7b46e1c1f296f05ec6569bfcb81b7e39c14860021f477de",
      license: "MIT",
      sourcePage: ENGINE_SOURCE_PAGE,
    },
    members: [
      {
        fileName: "whisper-server-darwin-arm64",
        sizeBytes: 3_651_584,
        sha256: "c990bc17e15a4e72d0a633b1a8d7538dc923a1539c6499e7308ad2cc204e60f0",
      },
    ],
    executableFileName: "whisper-server-darwin-arm64",
    gpuAccelerated: true,
  },
  {
    platformKey: "darwin-x64",
    archive: {
      id: "whisper-server-darwin-x64",
      fileName: "whisper-server-darwin-x64.zip",
      downloadUrl: `${ENGINE_BASE}/whisper-server-darwin-x64.zip`,
      sizeBytes: 1_368_068,
      sha256: "000395055f5cf058562e4fb8a882b679657beb02d6cbd890cb336fa789365e14",
      license: "MIT",
      sourcePage: ENGINE_SOURCE_PAGE,
    },
    members: [
      {
        fileName: "whisper-server-darwin-x64",
        sizeBytes: 3_460_376,
        sha256: "dd4a00a3cff4086c1533a7ee130e9cadb4dfe3bd5b421106e2a45595444f4f6c",
      },
    ],
    executableFileName: "whisper-server-darwin-x64",
    gpuAccelerated: true,
  },
  {
    platformKey: "win32-x64",
    archive: {
      id: "whisper-server-win32-x64-cpu",
      fileName: "whisper-server-win32-x64-cpu.zip",
      downloadUrl: `${ENGINE_BASE}/whisper-server-win32-x64-cpu.zip`,
      sizeBytes: 1_288_803,
      sha256: "360c35ae259c75d8846de97fd0db499448ed019c04fb96dc3807ededd8b41f3f",
      license: "MIT (whisper.cpp) + Microsoft VC++ Redistributable terms (vcruntime/msvcp/vcomp DLLs)",
      sourcePage: ENGINE_SOURCE_PAGE,
    },
    // 四个 DLL 少一个就是 0xC0000135 闪退（OpenWhispr CUS-113）——所以它们和 exe 一样是成员，不是「可选依赖」。
    members: [
      {
        fileName: "whisper-server-win32-x64-cpu.exe",
        sizeBytes: 2_081_792,
        sha256: "45b7bb48b87793b0bb7c8d0b278904c53b72598d17a6e23edfb9d15a41a23a51",
      },
      { fileName: "msvcp140.dll", sizeBytes: 557_728, sha256: "0f885b509a685d2bbfa652fed26b5fb31d88fbdab0a978c641d1c7b8aa460aa9" },
      { fileName: "vcruntime140.dll", sizeBytes: 124_544, sha256: "d5e4d9a3e835fa679450145d6a7d94e36573a509317111904d9b3712c30d9066" },
      { fileName: "vcruntime140_1.dll", sizeBytes: 49_792, sha256: "1f2d41c4aa5db0bc33ebf7b66d72943a817d7ce6cbe880502a9403823633093f" },
      { fileName: "vcomp140.dll", sizeBytes: 193_152, sha256: "55aba23cdcd6484fbb06f4155b8ca75adfce7a881f10afd0c49457165e677164" },
    ],
    executableFileName: "whisper-server-win32-x64-cpu.exe",
    // `-cpu` 构建，没有 GPU 加速。上游同版本有 cuda / vulkan 变体（773 MB / 24 MB），
    // 但那要按显卡分发、还要判有没有驱动——先用一定跑得起来的这条，等有真机数字再谈加档。
    gpuAccelerated: false,
  },
];

/** 权重档位。`id` 进用户设置、进 modelKey，改名等于换模型身份。 */
export type LocalSpeechTierId = "balanced";

export type LocalSpeechTier = Readonly<{
  id: LocalSpeechTierId;
  model: VerifiedAsset;
  /** 引擎用它听出哪里有人说话（Silero，引擎官方配的那份）。 */
  voiceModel: VerifiedAsset;
  /** 引擎 `-dtw` 的对齐预设名（跟着权重走）：词的起止时间靠它。 */
  alignmentPreset: string;
  /** 实测 CER（见文件头的算式）——UI 用它诚实标注差距，不写「接近云端」这种没有数字支撑的话。 */
  measuredCer: number;
  /** 实测相对实时倍率（M5 / Metal，有 GPU 加速时）。 */
  measuredRealtimeFactor: number;
  /** 实测相对实时倍率（真 Windows 11 / 20 核 CPU，无 GPU 加速时）。开跑前的耗时提示按它算。 */
  measuredCpuRealtimeFactor: number;
}>;

/** HuggingFace `ggerganov/whisper.cpp` 的钉死 commit（2026-09-17 实查；仓库自 2024-10-29 起未动）。 */
const WEIGHTS_COMMIT = "5359861c739e955e79d9a303bcbc70fb988958b1";
const WEIGHTS_BASE = `https://huggingface.co/ggerganov/whisper.cpp/resolve/${WEIGHTS_COMMIT}`;
const WEIGHTS_SOURCE_PAGE = "https://huggingface.co/ggerganov/whisper.cpp";
/** HuggingFace `ggml-org/whisper-vad` 的钉死 commit（2026-12-27 实查；仓库自 2025-11-17 起未动）。 */
const VOICE_COMMIT = "9ffd54a1e1ee413ddf265af9913beaf518d1639b";

export const LOCAL_SPEECH_TIERS: readonly LocalSpeechTier[] = [
  {
    id: "balanced",
    model: {
      id: "ggml-large-v3-turbo-q5_0",
      fileName: "ggml-large-v3-turbo-q5_0.bin",
      downloadUrl: `${WEIGHTS_BASE}/ggml-large-v3-turbo-q5_0.bin`,
      sizeBytes: 574_041_195,
      // 实下载后 shasum -a 256 得到，与 HF LFS 元数据逐字相同（两个独立来源对上）。
      sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
      license: "MIT",
      sourcePage: WEIGHTS_SOURCE_PAGE,
    },
    voiceModel: {
      id: "ggml-silero-v6.2.0",
      fileName: "ggml-silero-v6.2.0.bin",
      downloadUrl: `https://huggingface.co/ggml-org/whisper-vad/resolve/${VOICE_COMMIT}/ggml-silero-v6.2.0.bin`,
      sizeBytes: 885_098,
      sha256: "2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987",
      license: "MIT",
      sourcePage: "https://huggingface.co/ggml-org/whisper-vad",
    },
    alignmentPreset: "large.v3.turbo",
    measuredCer: 0.065,
    measuredRealtimeFactor: 11.5,
    // 2026-09-17 在真 Windows 11（10.0.26200，20 核）上实测：120 秒音频 115.1 秒。
    measuredCpuRealtimeFactor: 1.04,
  },
];

export const LOCAL_SPEECH_DEFAULT_TIER: LocalSpeechTierId = "balanced";

export function localSpeechTier(id: string): LocalSpeechTier | undefined {
  return LOCAL_SPEECH_TIERS.find((tier) => tier.id === id);
}

/**
 * 当前平台的引擎。**没有就是没有**——返回 undefined，由调用方翻成一句「这台机器不支持本地转写，
 * 改用云端」的显式错误，而不是让下载那一步以空路径失败（R17：能力可能不存在时用显式 unsupported）。
 */
export function localSpeechEngineForPlatform(
  platform: string = process.platform,
  arch: string = process.arch,
): LocalSpeechEnginePlatform | undefined {
  const key = `${platform}-${arch}`;
  return LOCAL_SPEECH_ENGINE_PLATFORMS.find((entry) => entry.platformKey === key);
}

/** 清单里所有下载源的 origin——出站白名单与 `check:outbound-policy` 共用。 @internal 只给测试用 */
export function localSpeechAssetOrigins(): readonly string[] {
  const urls = [
    ...LOCAL_SPEECH_ENGINE_PLATFORMS.map((entry) => entry.archive.downloadUrl),
    ...LOCAL_SPEECH_TIERS.flatMap((tier) => [tier.model.downloadUrl, tier.voiceModel.downloadUrl]),
  ];
  return [...new Set(urls.map((url) => new URL(url).origin))];
}
