import type { CallToolResult } from "@modelcontextprotocol/server";
import type { ZodType } from "zod";
import { validateMcpSchema } from "./mcpInputValidationDetails";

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
  content: [{ type: "text"; text: string }, ...Array<{ type: "image"; mimeType: string; data: string }>];
  structuredContent: Output;
};

/** The low-level SDK Server projects wire formats only. Validate the actual
 * public success payload after presentation, keeping SDK diagnostics private. */
export async function validateToolOutput(result: CallToolResult, schema: Record<string, unknown>): Promise<void> {
  if (result.isError === true) return;
  if (result.structuredContent === undefined) throw new CapabilityOutputInvalidError();
  const verdict = await validateMcpSchema(schema, result.structuredContent);
  if (verdict.issues) throw new CapabilityOutputInvalidError();
}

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
