// Model-list text and counts project the canonical usability rows.
import { desktopT, type DesktopTranslationKey } from "../desktopStrings";
import type { ResultLocale, ToolOutcome } from "./mcpToolResults";

type Ctx = { locale: ResultLocale };
const str = (value: unknown): string => (typeof value === "string" ? value : "");
const rec = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const KEY_STATUS_LABEL: Record<string, DesktopTranslationKey> = {
  ok: "models.ok",
  missing: "models.missing",
  locked: "models.locked",
};

/** 一个模型的参考能力压成一句短标签（只在真能带参考时出，纯文生模型不占字）。 */
/** 薄名单那一行的能力位 → 一小截人话（这个模型吃不吃图/视频/音频参考）。 */
function acceptsTag(ctx: Ctx, accepts: Record<string, unknown>): string {
  const kinds: string[] = [];
  if (accepts.image)
    kinds.push(desktopT(accepts.multiImage ? "models.imageMulti" : "models.image", {}, ctx.locale));
  if (accepts.video) kinds.push(desktopT("models.video", {}, ctx.locale));
  if (accepts.audio) kinds.push(desktopT("models.audio", {}, ctx.locale));
  return kinds.length ? `${desktopT("models.refs", {}, ctx.locale)}:${kinds.join("+")}` : "";
}

/** Model-list presentation consumes the canonical usable flag without re-deriving it from credentials. */
export function buildListModelsOutcome(ctx: Ctx, value: Record<string, unknown>): ToolOutcome {
  const models = Array.isArray(value.models) ? (value.models as Array<Record<string, unknown>>) : [];
  // A connection can still hold a saved key after its last model has been removed.
  const fingerprint = typeof value.fingerprint === "string" ? { fingerprint: value.fingerprint } : {};
  if (models.length === 0) {
    return {
      text: desktopT("models.empty", {}, ctx.locale),
      outcome: { kind: "model_list", ...fingerprint, total: 0, usable: 0, models: [] },
    };
  }
  const line = (m: Record<string, unknown>): string => {
    const status = str(m.keyStatus) || "missing";
    const label =
      m.usable === true
        ? KEY_STATUS_LABEL.ok
        : status === "ok"
          ? "models.unavailable"
          : KEY_STATUS_LABEL[status] || KEY_STATUS_LABEL.missing;
    const modes = Array.isArray(m.modeIds) && m.modeIds.length ? `@${(m.modeIds as string[]).join("/")}` : "";
    const refTag = acceptsTag(ctx, rec(m.accepts)) + modes;
    const variants =
      Array.isArray(m.variantIds) && m.variantIds.length
        ? ` · ${desktopT("models.variants", {}, ctx.locale)}:${(m.variantIds as string[]).join("/")}`
        : "";
    const head = `${str(m.model)}（${str(m.label)}, ${str(m.kind)}）${variants}`;
    const tail =
      m.usable === true
        ? `✓ ${desktopT(label, {}, ctx.locale)}${refTag ? " · " + refTag : ""}`
        : `✗ ${desktopT(label, {}, ctx.locale)}——${str(m.statusReason)}`;
    return `  ${head} ${tail}`;
  };
  const usable = models.filter((m) => m.usable === true);
  const blocked = models.filter((m) => m.usable !== true);
  const needsCredentials = blocked.some((m) => str(m.keyStatus) !== "ok");
  const text = [
    desktopT("models.usable", { count: usable.length }, ctx.locale),
    ...(usable.length ? [desktopT("models.compare", {}, ctx.locale)] : []),
    ...(usable.length
      ? usable.map(line)
      : [
          needsCredentials
            ? desktopT("models.noKey", {}, ctx.locale)
            : desktopT("models.inspect", {}, ctx.locale),
        ]),
    ...(blocked.length
      ? [
          desktopT("models.blocked", { count: blocked.length }, ctx.locale),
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
  // 值域开放、另有几个叫得出名字的常用值（音色）：值和名字都给，助手照值填，对人说名字。
  const named = Array.isArray(field.presets) ? field.presets.map(rec).filter(row => row.label !== String(row.value)).map(row => `${row.value} = ${row.label}`) : [];
  const options = choices.join(" / ") || [range || str(field.type), ...named].join(" / ");
  return `${field.key} · ${options}${field.defaultValue != null ? " (" + field.defaultValue + " ★)" : ""}`;
}

export function buildModelDetailOutcome(ctx: Ctx, value: Record<string, unknown>): ToolOutcome {
  const modes = Array.isArray(value.modes) ? value.modes.map(rec) : [];
  const variants = Array.isArray(value.variants) ? value.variants.map(rec) : [];
  const lines = [
    [value.label, value.model, value.statusReason].filter(Boolean).join(" · "),
    desktopT("models.default", {}, ctx.locale),
  ];
  for (const mode of modes) {
    lines.push([mode.modeId, mode.vendorTerm, mode.hint].filter(Boolean).join(" · "));
    if (Array.isArray(mode.params)) lines.push(...mode.params.map(controlChoices));
    if (Array.isArray(mode.slots)) lines.push(...mode.slots.map(rec).map(slot =>
      [slot.label, slot.kind, slot.max != null ? "× " + slot.max : ""].filter(Boolean).join(" · ")));
  }
  for (const variant of variants) {
    const modeSuffix = Array.isArray(variant.modeIds) && variant.modeIds.length ? `@${(variant.modeIds as string[]).join("/")}` : "";
    lines.push([variant.id, variant.label, variant.id === value.defaultVariantId ? "★" : "", modeSuffix].filter(Boolean).join(" · "));
    for (const [mode, limits] of Object.entries(rec(variant.referenceLimitsByMode))) {
      const { slots, maxTotalReferences } = rec(limits);
      if (!Array.isArray(slots)) continue;
      const counts = slots.map(rec).map(({ kind, max, requiresAnyOf }) =>
        [kind, max != null && "× " + max, Array.isArray(requiresAnyOf) && "→ " + requiresAnyOf.join(" / ")].filter(Boolean).join(" "));
      lines.push([mode, ...counts, maxTotalReferences != null && "Σ ≤ " + maxTotalReferences].filter(Boolean).join(" · "));
    }
    for (const [mode, changes] of Object.entries(rec(variant.parameterOverridesByMode))) {
      for (const [key, control] of Object.entries(rec(changes))) {
        lines.push(mode + " · " + (control ? controlChoices(control) : key + desktopT("models.unavailableSuffix", {}, ctx.locale)));
      }
    }
  }
  return { text: lines.filter(Boolean).join("\n"), outcome: { ...value, nextActions: [value.usable === false ? "inspect_model" : "offer_options"] } };
}
