// Model-list text and counts project the canonical usability rows.
import type { ResultLocale, ToolOutcome } from "./mcpToolResults";

type Ctx = { locale: ResultLocale };
const L = (ctx: Ctx, zh: string, en: string): string => (ctx.locale === "en" ? en : zh);
const str = (value: unknown): string => (typeof value === "string" ? value : "");
const rec = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const KEY_STATUS_LABEL: Record<string, { zh: string; en: string }> = {
  ok: { zh: "可用", en: "usable" },
  missing: { zh: "未配 Key", en: "no API key" },
  locked: { zh: "Key 解不开", en: "key locked" },
};

/** 一个模型的参考能力压成一句短标签（只在真能带参考时出，纯文生模型不占字）。 */
/** 薄名单那一行的能力位 → 一小截人话（这个模型吃不吃图/视频/音频参考）。 */
function acceptsTag(ctx: Ctx, accepts: Record<string, unknown>): string {
  const kinds: string[] = [];
  if (accepts.image)
    kinds.push(L(ctx, accepts.multiImage ? "多图" : "图", accepts.multiImage ? "multi-image" : "image"));
  if (accepts.video) kinds.push(L(ctx, "视频", "video"));
  if (accepts.audio) kinds.push(L(ctx, "音频", "audio"));
  return kinds.length ? `${L(ctx, "参考", "refs")}:${kinds.join("+")}` : "";
}

/** Model-list presentation consumes the canonical usable flag without re-deriving it from credentials. */
export function buildListModelsOutcome(ctx: Ctx, value: Record<string, unknown>): ToolOutcome {
  const models = Array.isArray(value.models) ? (value.models as Array<Record<string, unknown>>) : [];
  // A connection can still hold a saved key after its last model has been removed.
  const fingerprint = typeof value.fingerprint === "string" ? { fingerprint: value.fingerprint } : {};
  if (models.length === 0) {
    return {
      text: L(
        ctx,
        "没有已启用的模型。请先在 Nomi 应用的模型接入里添加并配置 API Key。",
        "No enabled models. Add and configure one in Nomi settings first.",
      ),
      outcome: { kind: "model_list", ...fingerprint, total: 0, usable: 0, models: [] },
    };
  }
  const line = (m: Record<string, unknown>): string => {
    const status = str(m.keyStatus) || "missing";
    const label =
      m.usable === true
        ? KEY_STATUS_LABEL.ok
        : status === "ok"
          ? { zh: "不可用", en: "unavailable" }
          : KEY_STATUS_LABEL[status] || KEY_STATUS_LABEL.missing;
    const modes = Array.isArray(m.modeIds) && m.modeIds.length ? `@${(m.modeIds as string[]).join("/")}` : "";
    const refTag = acceptsTag(ctx, rec(m.accepts)) + modes;
    const variants =
      Array.isArray(m.variantIds) && m.variantIds.length
        ? ` · ${L(ctx, "变体", "variants")}:${(m.variantIds as string[]).join("/")}`
        : "";
    const head = `${str(m.vendor)} · ${str(m.modelId)}（${str(m.label)}, ${str(m.kind)}）${variants}`;
    const tail =
      m.usable === true
        ? `✓ ${L(ctx, label.zh, label.en)}${refTag ? " · " + refTag : ""}`
        : `✗ ${L(ctx, label.zh, label.en)}——${str(m.statusReason)}`;
    return `  ${head} ${tail}`;
  };
  const usable = models.filter((m) => m.usable === true);
  const blocked = models.filter((m) => m.usable !== true);
  const needsCredentials = blocked.some((m) => str(m.keyStatus) !== "ok");
  const text = [
    L(
      ctx,
      `可用模型 ${usable.length} 个（usable=true，选型只挑这些）。要参数/取值/参考槽，用 nomi_read{target:"model", modelId} 查那一个：`,
      `${usable.length} usable model(s) (usable=true — pick from these). For parameters, values and reference slots call nomi_read{target:"model", modelId}:`,
    ),
    ...(usable.length ? [L(ctx, "按用途比较画幅、时长、速度和画质，以各模式可选值为准。", "Compare speed, quality, aspect ratio and duration using each mode’s actual options.")] : []),
    ...(usable.length
      ? usable.map(line)
      : [
          needsCredentials
            ? L(ctx, "  （无——请先配置 API Key）", "  (none — configure an API key first)")
            : L(
                ctx,
                "  （无——请用 nomi_read target=model 检查模型接入状态）",
                "  (none — inspect model setup with nomi_read target=model)",
              ),
        ]),
    ...(blocked.length
      ? [
          L(
            ctx,
            `另有 ${blocked.length} 个已列出但暂不可用（原因见各模型）：`,
            `${blocked.length} listed but not usable (see each model's reason):`,
          ),
          ...blocked.map(line),
        ]
      : []),
  ].join("\n");
  return {
    text,
    outcome: {
      kind: "model_list",
      ...fingerprint,
      total: models.length,
      usable: usable.length,
      // 结构化原样透传逐模型真话字段（模型精确读，不必从文本抠）。
      // 薄名单**原样透传**：这一层不再自己挑字段重投一遍（那是第三份手写投影，
      // 2026-09-22 之前它还在用已经不存在的 modelKey/references 两个字段）。
      models,
      nextActions: usable.length ? ["pick_model"] : needsCredentials ? ["configure_api_key"] : ["inspect_model"],
    },
  };
}

function controlChoices(value: unknown): string {
  const field = rec(value);
  const choices = Array.isArray(field.options) ? field.options.map(option => {
    const row = rec(option);
    return [row.value ?? option, row.outputResolution, row.priceLabel].filter(part => part != null).join(" ");
  }) : [];
  const auto = typeof field.autoValue === "number" ? ` / ${field.autoValue} = auto` : "";
  const range = field.min != null && field.max != null ? `${field.min}–${field.max}${auto}` : "";
  const options = choices.join(" / ") || range || str(field.type);
  return `${field.key} · ${options}${field.defaultValue != null ? " (" + field.defaultValue + " ★)" : ""}`;
}

export function buildModelDetailOutcome(ctx: Ctx, value: Record<string, unknown>): ToolOutcome {
  const modes = Array.isArray(value.modes) ? value.modes.map(rec) : [];
  const variants = Array.isArray(value.variants) ? value.variants.map(rec) : [];
  const lines = [
    [value.label || value.modelId, value.vendor, value.statusReason].filter(Boolean).join(" · "),
    L(ctx, "★ 默认值。变体差异见下方，按所选模式检查参数限制。", "★ default. Check mode constraints and variant changes below."),
  ];
  for (const mode of modes) {
    lines.push([mode.modeId, mode.vendorTerm, mode.hint].filter(Boolean).join(" · "));
    if (Array.isArray(mode.params)) lines.push(...mode.params.map(controlChoices));
    if (Array.isArray(mode.slots)) lines.push(...mode.slots.map(rec).map(slot =>
      [slot.label, slot.kind, slot.max != null ? "× " + slot.max : ""].filter(Boolean).join(" · ")));
  }
  for (const variant of variants) {
    lines.push([variant.id, variant.label, variant.id === value.defaultVariantId ? "★" : ""].filter(Boolean).join(" · "));
    for (const [mode, changes] of Object.entries(rec(variant.parameterOverridesByMode))) {
      for (const [key, control] of Object.entries(rec(changes))) {
        lines.push(mode + " · " + (control ? controlChoices(control) : key + L(ctx, " 不可用", " unavailable")));
      }
    }
  }
  return { text: lines.filter(Boolean).join("\n"), outcome: { ...value, nextActions: [value.usable === false ? "inspect_model" : "offer_options"] } };
}
