/**
 * Neutral IPC contract for resolved `nomi://` deep-link targets (main, preload, renderer).
 * Discriminated union makes mixed project+content payloads impossible by construction:
 * - Project target: `nomi://project/{p}[/node/{n}|/run/{r}[?artifact={a}]]`
 * - Content target: `nomi://{skill|prompt|case}/{slug}`
 */
export type ContentDeepLinkKind = "skill" | "prompt" | "case";

export type ContentDeepLinkTarget = { kind: ContentDeepLinkKind; slug: string; projectId?: never };

export type ProjectDeepLinkTarget = {
  kind?: undefined;
  projectId: string;
  runId?: string;
  nodeId?: string;
  artifactId?: string;
  slug?: never;
};

export type ProductionDeepLinkTarget = ProjectDeepLinkTarget | ContentDeepLinkTarget;
