import type { AssetSourceEvidence } from "../../connectors/connectorDefinition";

export type ProvenanceSource =
  | "user_input"
  | "project_asset"
  | "web_fetched"
  | "mcp_external"
  | "skill_content"
  | "host_derived";
type ProvenanceTrust = "trusted" | "user" | "untrusted";

/** A reference into the source-of-truth record; asset evidence is never copied into a second snapshot. */
export type ProvenanceMark = Readonly<{
  source: ProvenanceSource;
  sourceRef: string;
  trust: ProvenanceTrust;
  tainted: boolean;
  assetSourceEvidence?: AssetSourceEvidence;
}>;

export type ProvenanceProjection = Readonly<Omit<ProvenanceMark, "assetSourceEvidence"> & {
  assetEvidenceRef?: string;
}>;

