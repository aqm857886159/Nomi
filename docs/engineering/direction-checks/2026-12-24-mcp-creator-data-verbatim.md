# External MCP creator data fidelity

Full path: operation planning and Run projections in capabilityCore, versioned artifact reads in productionRun; this is an external read projection outside the visual handoff map.

## 0. Root cause

Creators and their agents need to read a draft, change one intended word and persist it without corrupting the rest. The read boundary applied a diagnostic text policy to data owned by the creator.

**Privacy:** external MCP agents are explicitly connected by the creator to read and edit their own project data. Creator-authored phones, emails, references and object keys are part of that data. Diagnostic errors, vendor status, private supplier URLs and local filesystem fields remain protected.

## 1. Classification

| Failure | Direct cause | Class |
|---|---|---|
| Draft prompt changed on read | projectData scans author strings | Author ownership lost |
| Artifact keys and text disappear | safeArtifactValue recursively scans bodies | Author ownership lost |
| Gate title/summary hidden | safeExternalText hides URL-shaped prose | Author ownership lost |
| Hash becomes redaction marker | Diagnostic opaque-token scan on protocol identity | Protocol identity lost |

## 2. Why this recurs

The earliest missed acceptance step was the MCP read projection oracle. nomiMcpGenerationPlanning.test.ts explicitly asserted that a valid contract hash became a redaction marker. nomiMcpProductionArtifacts.test.ts expected arbitrary author-body keys to disappear. Neither asserted a read-edit-write round trip. Invariant ⑩ applies: the agent's authored content and the content presented on read must match. Read-only production progress preserves author fields; event messages are authored by the system and must still pass through the diagnostic owner.

## 3. Predictions and measurement

| Prediction | Verification |
|---|---|
| Changing an unrelated word after a read retains the original phone, email, reference query, token phrase and adjacent prose in both languages | nomiMcpGenerationPlanning.test.ts and nomiMcpProductionArtifacts.test.ts, persisted draft and versioned artifact revision tests |
| A gate/shot title retains the exact author text; long Run summaries end in a truncation marker | mcpSelfHealing.test.ts, Run author summary tests |
| Receipt URLs, paths and API keys in messages remain protected while author keys survive | mcpSelfHealing.test.ts and nomiMcpProductionArtifacts.test.ts |

Review on 2027-01-24. Reopen if any of these class regressions fail or another editable read route rewrites author content.

## 4. Acceptance

Before the production fix, four cases failed across the planning, artifact and self-healing tests. The acceptance target requires both author equality and diagnostic suppression. Dropping the body or returning every receipt unchanged fails. The paid provider route is outside these deterministic tests.

## 5. Ownership

这一整块：creator project data fidelity on external MCP read projections.
归谁：electron/capabilityCore/mcpOperationResult.ts:105, with bounded Run copy in electron/productionRun/productionRunProjectionSanitizer.ts:4 and diagnostics in electron/shared/agentCapabilities/capabilityErrorProjection.ts:121.
我们哪里绕开了它：the previous projectData, safeArtifactValue and safeExternalText scanned or hid the author body independently.

Mature implementation comparison: the installed MCP SDK supplies structured tool results and resource envelopes. In the actual protocol implementation (mcpProtocol.ts and mcpProtocolResources.ts), the body and transport metadata already have distinct slots. Nomi's domain contracts identify which slots are author-owned; the SDK cannot infer that from a string. The existing capabilityErrorProjection owns diagnostic text. Reuse these boundaries directly; no new redaction library is required.

## 6. Options

| Approach | Cost and risk | Recommendation |
|---|---|---|
| Add exceptions to diagnostic regexes | Every new author spelling or field can still lose data | |
| Select author and receipt slots by their producer and envelope | One shared projection; explicit summary length marker | Yes |
| Remove the diagnostic projection everywhere | Supplier receipts and diagnostic secrets can leak | |

## 7. Tradeoff

An explicitly connected project agent can read the creator's authored material. Preserve faithful editing while admitting result media by field and sanitizing system messages through the sole diagnostic owner. Existing persisted author bodies need no migration; prior destructive edits cannot be recovered from the read projection.

## Regression evidence

- electron/capabilityCore/nomiMcpGenerationPlanning.test.ts
- electron/capabilityCore/nomiMcpProductionArtifacts.test.ts
- electron/capabilityCore/mcpSelfHealing.test.ts
