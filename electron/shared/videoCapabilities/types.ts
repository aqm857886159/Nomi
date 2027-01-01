/**
 * Pure, serializable capability facts shared by renderer and Electron.
 *
 * This module intentionally has no Electron, React, filesystem, i18n or
 * provider imports. Provider wire names stay in the facts; the common layer
 * only describes the shape and constraints needed by planning.
 */

export type ModelParameterControlType = "select" | "number" | "text" | "boolean" | "image-url";

export type ModelParameterControlOption = {
  value: string | number | boolean;
  label: string;
  priceLabel?: string;
  /** Resolution produced by a quality tier whose wire value names a mode. */
  outputResolution?: string;
};

export type ModelParameterControl = {
  key: string;
  label: string;
  type: ModelParameterControlType;
  /** Media-reference controls retain the declared asset kind; older controls default to image. */
  mediaKind?: "image" | "video" | "audio";
  options: ModelParameterControlOption[];
  /**
   * Intersect options when another parameter has the declared value, or when a reference slot of this mode is empty
   * (`slotEmpty`: e.g. Kling 4.0 Flash `origin` requires a reference video). Judged by crossFieldConstraints only.
   */
  optionConstraints?: {
    when: { key: string; value: string | number | boolean } | { slotEmpty: ArchetypeReferenceSlotKind };
    values: (string | number | boolean)[];
  }[];
  /** A numeric selection and the number of inputs in this slot must fit in one provider budget. */
  sharedSlotBudget?: { slot: ArchetypeReferenceSlotKind; max: number };
  /** Keep the saved selection visible for the user to resolve. Send-time validation still applies. */
  retainUnavailableValue?: true;
  /** Retired select values and their replacements when reading existing node settings. */
  storedValueAliases?: Readonly<Record<string, string>>;
  defaultValue?: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  /**
   * 常用值，只给值域开放的 number / text 用：面板里摊开成可点项，末尾一格打开数字框 / 输入框自己填（数字范围仍是 min–max）。
   * 和 `options` 的差别：不在这里的值照样合法。没有 = 照旧按区间画滑杆 / 数字框 / 输入框。
   */
  presets?: ModelParameterControlOption[];
  /**
   * 数字控件的「自动」档：文档里「交给模型自选」的报文值（Seedance 2.5 / 2.6、Wan 3.0 时长的 `-1`）。有它，面板在同一个
   * 控件里多一档「自动」，选中就发这个值；它在 min–max 之外也是合法值。估价按 max 当上限（「≤」）。只给 number 用，
   * 只有能力表引了文档原文、记了 `auto:` 的型号才声明（capabilityTables.contract.test.ts 双向对账）。
   */
  autoValue?: number;
  /** 面板里这一项下面的一行小字（说明这个值的后果，如「是上限，可能拆得更少」）；界面按 modelDisplayText 翻译。 */
  note?: string;
  /**
   * 报文写法，只由声明门（paramValue.ts 的 normalizeDeclaredControls）写：供应商文档要字符串数字（`"5"`）的下拉，门里用数字档，
   * 出口（taskParams 的 encodeParamsForWire）按它编回字符串。没有 = 报文就是内部类型本身。档案里不手写。
   */
  wireEncoding?: "numeric-string";
};

export type ArchetypeReferenceSlotKind =
  | "first_frame"
  | "last_frame"
  | "image_ref"
  | "video_ref"
  | "audio_ref"
  | "source_video";

export type ArchetypeReferenceSlot = {
  kind: ArchetypeReferenceSlotKind;
  label: string;
  min: number;
  /** Absent when the provider has not published a reference count limit. */
  max?: number;
  /** A provider may accept fewer inputs than the model itself. */
  vendorMax?: Readonly<Record<string, number>>;
  /** Playback seconds of the actual media, independent of requested output length. */
  durationLimits?: { minSeconds?: number; maxSeconds?: number; maxTotalSeconds?: number };
  inputKey?: string;
  asArray?: boolean;
  characterIndexed?: boolean;
  /** A visible task-ID control can supply this slot instead of the media itself. */
  sourceTaskIdParam?: string;
  requiresAnyOf?: ArchetypeReferenceSlotKind[];
  /** Filled together with any of these slots, the request is refused before it is sent. */
  excludes?: ArchetypeReferenceSlotKind[];
  roleName?: string;
  /** 这一格是按位置读的图片列表：供应商把第 1 张当首帧、第 2 张当尾帧。明说首帧 / 尾帧的线按这两个位置放。 */
  framesByPosition?: boolean;
};

export type ArchetypeExpressionChannel = {
  signal: string;
  via: "prompt" | "reference_slot" | "structured_parameter";
  status: "documented" | "unsupported" | "unknown";
  slotKind?: ArchetypeReferenceSlotKind;
  parameterKey?: string;
  parameterPath?: string;
  evidence?: ArchetypeSource;
};

export type ArchetypeIntent = "text" | "single" | "firstlast" | "character" | "edit";

export type ArchetypeTransportTaskKind =
  | "text_to_video"
  | "image_to_video"
  | "text_to_image"
  | "image_edit"
  | "text_to_audio"
  | "transcribe"
  | "text_to_3d"
  | "image_to_3d";

export type AnchorConsumption = "character" | "scene" | "firstFrame" | "none";

export type ArchetypeMode = {
  /** Derived from the reference slots by anchorsConsumedBy. */
  readonly consumesAnchors?: readonly AnchorConsumption[];
  id: string;
  intent: ArchetypeIntent;
  vendorTerm: string;
  hint: string;
  /** Vendor-specialized hint copy when a provider's slot ceiling or mode behavior differs from the base archetype. */
  vendorHints?: Record<string, string>;
  /** 共享档案的方式只有部分渠道支持。false 表示这家没有这个方式，既不展示也不建议。 */
  vendorMode?: Record<string, false | Partial<Pick<ArchetypeMode,
    "intent" | "vendorTerm" | "slots" | "maxTotalReferences" | "minReferences" | "maxPromptCharacters" | "validateParameters"
  >>>;
  slots: ArchetypeReferenceSlot[];
  /** Combined file count across this mode's reference slots. */
  maxTotalReferences?: number;
  /** Limits shared by the planner and the request builder. A task can supply a source instead of an uploaded clip. */
  attachmentLimits?: {
    maxBytes: number;
    maxImages?: number;
    files: readonly { slot: ArchetypeReferenceSlotKind; key: string; maxBytes: number }[];
    documents?: { key: string; max: number; maxBytes: number };
    sourceTask?: { key: string; alias: string; prefix: string; slot: ArchetypeReferenceSlotKind; enabled: boolean };
  };
  expressionChannels?: ArchetypeExpressionChannel[];
  params: ModelParameterControl[];
  vendorParams?: Record<string, ModelParameterControl[]>;
  promptRequired: boolean;
  maxPromptCharacters?: number;
  /** Enforce declared control ranges and choices for direct calls as well as the composer. */
  validateParameters?: boolean;
  /**
   * 这个方式至少要几份参考（各槽合计；供应商任务当来源、PDF 也各算一份）。
   * 0 = 明说了只给提示词也能发（「自动」方式，空手时可退回它或文生）；不写 = 没有这条要求。
   */
  minReferences?: number;
  modelEnum?: string;
  transportTaskKind?: ArchetypeTransportTaskKind;
  /**
   * Vendor-specialized transport bucket (second vendor specialization axis, sibling of
   * `vendorParams`). One model identity can be routed to different mapping buckets per vendor:
   * kie funnels every minimax-h3 / happyhorse scenario through one createTask endpoint, while
   * Runway posts the same models' image modes to `/v1/image_to_video`.
   *
   * Precedence: `vendorTransportTaskKind[vendor]` > mode `transportTaskKind` > archetype
   * `transportTaskKind`. Read it **only** through `modeTransportFor()` (./modeTransport) —
   * a hand-written `mode.transportTaskKind ?? archetype.transportTaskKind` re-creates the
   * second source of truth this field exists to remove.
   */
  vendorTransportTaskKind?: Record<string, ArchetypeTransportTaskKind>;
  /**
   * 角色数组合并（`referenceChannels.ts` 唯一读点）。`kinds`：只把这几种槽并进去，其余槽留在自己的扁平键上
   * （Wan 2.7 角色参考：图进 image_with_roles，参考视频官方走 video_urls 裸数组）。缺省 = 有角色词的槽全并。
   */
  combineSlotsInto?: { key: string; flat?: boolean; kinds?: ArchetypeReferenceSlotKind[] };
  fixedParams?: Record<string, string>;
  /**
   * 图层分离方式（一张图 → 底图 + 透明图层，结果落成画板里的一组层）。`maxLayers` 含底图。
   * 有它的方式是**人选的任务**、不是图的摆法：按输入挑方式时绝不自动落到它，人手选了也不因多放一张图就被换走
   * （modeForInputs）。名字与判据也在 modelArchetypes/modeForInputs.ts 的图层分离段。
   */
  layerSplit?: { maxLayers: number };
  /**
   * Yields automatic mode selection when another non-fallback mode accepts just as many inputs;
   * still selected automatically when inputs exceed other modes or when explicitly chosen.
   */
  fallbackAutoSelect?: boolean;
};

export interface ModelArchetypeVariant {
  id: string;
  label: string;
  modelKey: string;
  identifierPatterns?: string[];
  /** Modes permitted for this variant; omitted means all archetype modes. */
  allowedModeIds?: readonly string[];
  paramOverrides?: Record<string, (params: ModelParameterControl[]) => ModelParameterControl[]>;
}

export type ArchetypeSource = {
  url: string;
  checkedAt: string;
  vendorKey?: string;
  covers?: string;
};

/** Documented output properties of a channel that have no user-adjustable parameter. */
export type FixedVideoOutput = { resolution?: string; durationSeconds?: number; audioTrack?: true };

export type ModelArchetype = {
  fixedOutputByVendor?: Readonly<Record<string, FixedVideoOutput>>;
  /** Extra option constraints on exact connection names sharing a vendor profile. */
  connectionOptionConstraints?: readonly {
    vendorKey: string;
    modelKeys: readonly string[];
    byKey: Readonly<Record<string, NonNullable<ModelParameterControl["optionConstraints"]>>>;
  }[];
  /** Older shared profile IDs accepted only when model identity matches this profile. */
  legacyIds?: string[];
  id: string;
  family: string;
  label: string;
  kind: "video" | "image" | "audio" | "model3d";
  sources?: ArchetypeSource[];
  modes: ArchetypeMode[];
  defaultModeId: string;
  variants?: ModelArchetypeVariant[];
  defaultVariantId?: string;
  catalogModelKey?: string;
  variantIdAliases?: Record<string, string>;
  transportTaskKind: ArchetypeTransportTaskKind;
  identifierPatterns: string[];
  /** Shared model names for handle suggestions across profiles with distinct wire contracts. */
  familyIdentifierPatterns?: readonly string[];
  /** Provider request-body reference inputs with no composer control (headless callers only); see modelArchetypes/referenceKeys. */
  headlessReferenceKeys?: string[];
  /** The edit request can carry one picture that says which part of the first image to change (see ArchetypeRegionEdit). */
  regionEdit?: ArchetypeRegionEdit;
  /** This model offers the draft → final two-step flow (see ArchetypeSampleSpec). Only on the parent profile. */
  sampleMode?: ArchetypeSampleSpec;
  /** Set only on a sample profile derived from its parent by `deriveSampleArchetype` (./sampleMode). */
  sampleOf?: ArchetypeSampleOf;
};

/**
 * 「改一块」：改图请求里有一个键收「要改哪里」的那张图，和第一张输入图同尺寸。只声明这个模型收哪个键、那张图怎么画；
 * 这家渠道的请求体到底读不读这个键，由调用方现查线缆（不在这里按供应商写名单）。
 * `outline` = 透明底、红框圈住（标注叠加层）；`erase` = 不透明底、要改处全透明；`white` = 要改处白、其余黑。
 */
export type ArchetypeRegionEdit = {
  key: "markup_url" | "mask_url";
  paint: "outline" | "erase" | "white";
  /** 官方写明的第一张图像素上下限；出界的图这一家改不了一块。 */
  minSourcePixels?: number;
  maxSourcePixels?: number;
  /** 成图固定和第一张同尺寸，请求里不收比例和清晰度（那两个控件不给，价按原图的大小算）。 */
  keepsSourceSize?: true;
};

/**
 * 样片两步流程的规格：先出一条低清样片，满意再拿样片号出成片（供应商无关的说法；APIMart 叫 draft / draft_task_id）。
 * 父档案声明它；样片档案由代码从父档案推出（只收窄清晰度、加出高清方式），不另抄一份。
 */
export type ArchetypeSampleSpec = {
  /** 样片多久失效（小时，从样片任务创建算）。文档没写就不带，界面不显示剩余时间。 */
  ttlHours?: number;
  /** 出样片时唯一允许的清晰度。 */
  draftResolution: string;
  /** 成片可选的清晰度，第一个是默认。 */
  finalResolutions: readonly string[];
};

export type ArchetypeSampleOf = {
  /** 父档案 id。 */
  parentId: string;
  spec: ArchetypeSampleSpec;
  /** 出高清这一步的方式（不在 `modes` 里：方式菜单不列它，只由「出高清」按钮发）。 */
  final: ArchetypeMode;
  /** 样片和出高清按哪一行约价：同一家里父模型的目录行（文档：样片按普通 480p 计费，成片按所请求清晰度计费）。 */
  billedAs: { modelKey: string };
};
