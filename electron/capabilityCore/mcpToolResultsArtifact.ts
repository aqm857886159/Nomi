import { desktopT } from "../desktopStrings";
import { isSecretFieldName, redactKernel } from '../shared/redaction/redactKernel';
import type { ResultLocale, ToolOutcome } from "./mcpToolResults";
type Ctx = { locale: ResultLocale };

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function rec(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Artifact bodies are already sanitized by the production projection, but this final MCP boundary
 * still drops credential/path-shaped fields if a legacy run contains one. Never expose a local path,
 * provider URL, token, or API key merely because an old snapshot carried it. */
function safeArtifactValue(value: unknown, key = ""): unknown {
  if (Array.isArray(value)) return value.map((item) => safeArtifactValue(item));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
      if (isSecretFieldName(childKey) || /provider.?url|private.?url/i.test(childKey)) continue;
      out[childKey] = safeArtifactValue(childValue, childKey);
    }
    return out;
  }
  if (typeof value !== "string") return value;
  if (/path|file/i.test(key) && (/^(?:\/|[A-Za-z]:[\\/])/.test(value) || value.includes("\\"))) return "[redacted]";
  if (/^https?:\/\//i.test(value) && /provider|vendor|source/i.test(key)) return "[redacted]";
  return redactKernel(value, { urls: 'local', mask: '[redacted]' });
}

/** Final redaction seam shared by tool results and the versioned artifact resource reader. */
export function sanitizeArtifactResource(value: unknown): unknown {
  return safeArtifactValue(value);
}

export function safeNomiDeepLink(value: string): string {
  if (
    /^nomi:\/\/project\/[A-Za-z0-9._-]{1,160}(?:\/run\/[A-Za-z0-9._-]{1,160}(?:\?artifact=[A-Za-z0-9._-]{1,160})?|\/node\/[A-Za-z0-9._-]{1,160})?$/.test(
      value,
    )
  )
    return value;
  return "";
}

export function artifactVersionValue(value: Record<string, unknown>): number | null {
  return Number.isInteger(value.version) && Number(value.version) > 0 ? Number(value.version) : null;
}

export function buildArtifactBodyOutcome(
  ctx: Ctx,
  toolName: string,
  args: Record<string, unknown>,
  value: Record<string, unknown>,
  openInNomi: string,
  runId: string,
  projectId: string,
): ToolOutcome {
  const artifactId = str(value.artifactId) || str(args.artifactId);
  const kind = str(value.kind) || str(args.kind) || "artifact";
  const status = str(value.status) || "unknown";
  const version = artifactVersionValue(value);
  const contentHash = str(value.contentHash);
  const content = value.content === undefined ? undefined : safeArtifactValue(value.content);
  const bodyText = content === undefined ? null : JSON.stringify(content, null, 2);
  const preview = rec(value.preview);
  const previewUrl = str(preview.url);
  // 面收敛：修订/审阅并入 nomi_artifact_review（action=revise / approve|request_changes|reject）；读全文=nomi_read target=artifact_content。
  const isRevision = toolName === "nomi_artifact_review" && str(args.action) === "revise";
  const isReview =
    toolName === "nomi_artifact_review" &&
    (str(args.action) === "approve" || str(args.action) === "request_changes" || str(args.action) === "reject");
  const head = isRevision
    ? desktopT("artifact.revision", {}, ctx.locale)
    : isReview
      ? status === "adopted" || str(args.action) === "approve"
        ? desktopT("artifact.approved", {}, ctx.locale)
        : desktopT("artifact.recorded", {}, ctx.locale)
      : `[Nomi] ${kind} · ${status}`;
  const text =
    [
      `${head} · ${artifactId}`,
      `${desktopT("artifact.status", {}, ctx.locale)} ${status}`,
      version !== null ? `${desktopT("artifact.version", {}, ctx.locale)} ${version}` : null,
      contentHash ? `${desktopT("artifact.hash", {}, ctx.locale)} ${contentHash}` : null,
      previewUrl ? `${desktopT("artifact.preview", {}, ctx.locale)} ${previewUrl}` : null,
      isRevision && str(value.parentArtifactId)
        ? `${desktopT("artifact.basedOn", {}, ctx.locale)} ${str(value.parentArtifactId)}${value.sourceVersion ? ` @${String(value.sourceVersion)}` : ""}`
        : null,
      bodyText ? `${desktopT("artifact.content", {}, ctx.locale)}\n${bodyText}` : null,
    ]
      .filter(Boolean)
      .join("\n") + (openInNomi ? `\n${desktopT("mcp.open", {}, ctx.locale)} ${openInNomi}` : "");
  return {
    text,
    outcome: {
      kind: isRevision ? "artifact_revision" : isReview ? "artifact_review" : "artifact",
      operation: isRevision ? "revise" : isReview ? "review" : "read",
      runId,
      projectId,
      artifactId,
      artifactKind: kind,
      status,
      ...(version !== null ? { version } : {}),
      ...(contentHash ? { contentHash } : {}),
      ...(previewUrl ? { previewUrl } : {}),
      ...(str(value.parentArtifactId) ? { parentArtifactId: str(value.parentArtifactId) } : {}),
      ...(value.sourceVersion !== undefined ? { sourceVersion: value.sourceVersion } : {}),
      ...(content !== undefined ? { content } : {}),
      ...(openInNomi ? { openInNomi } : {}),
      nextActions: isRevision ? ["review_artifact"] : ["open_in_nomi"],
    },
  };
}

