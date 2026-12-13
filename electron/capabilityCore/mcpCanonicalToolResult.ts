import type { ZodType } from "zod";

const CAPABILITY_OUTPUT_INVALID = "capability_output_invalid";

/** Public MCP boundary error: never retain the Zod issue/cause because it can contain received secrets. */
class CapabilityOutputInvalidError extends Error {
  readonly code = CAPABILITY_OUTPUT_INVALID;

  constructor() {
    super(CAPABILITY_OUTPUT_INVALID);
    this.name = "CapabilityOutputInvalidError";
  }
}

export type CanonicalMcpToolResult<Output = unknown> = {
  content: [{ type: "text"; text: string }, ...Array<{ type: "text"; text: string } | { type: "image"; mimeType: string; data: string }>];
  structuredContent: Output;
};

/** Parse once before constructing either wire representation, so they cannot diverge or accept raw legacy data. */
export function buildCanonicalMcpToolResult<Output, Metadata = Output>(
  schema: ZodType<Output>,
  result: unknown,
  project?: (value: Output) => { metadata: Metadata; images?: Array<{ type: "image"; mimeType: string; data: string }> },
): CanonicalMcpToolResult<Metadata | Output> {
  const parsed = schema.safeParse(result);
  if (!parsed.success) throw new CapabilityOutputInvalidError();
  const { metadata: canonical, images = [] } = project ? project(parsed.data) : { metadata: parsed.data };
  return {
    content: [{ type: "text", text: JSON.stringify(canonical, null, 2) }, ...images],
    structuredContent: canonical,
  };
}
