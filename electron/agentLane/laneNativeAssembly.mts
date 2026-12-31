// Assemble upstream tools; SessionManager custom entries own durable coding-access state.
import { CODING_ACCESS_REQUIRED, createLaneCodingPaths } from './laneCodingPaths.mjs';
import { createLaneModelRead, laneModelReadSpec } from './laneModelRead.mjs';
import { NO_CATALOG_MODEL_AVAILABILITY } from './laneRuntimePort.js';
import type { AgentModelEntry } from '../shared/agentCapabilities/availableModels.js';
import type { ModelAvailabilityFacts } from '../shared/agentCapabilities/modelSpecProjection.js';
import type { JsonValue } from '@earendil-works/pi-ai';
import type { LaneBranchQuery, LaneEntry } from '../shared/agentLane/laneSnapshotTypes.js';
import { LaneDomainFailure, type LaneToolEffect } from '../shared/agentLane/laneToolContract.js';
import { throwLaneToolFailure, type LaneExecutableTool } from './laneTools.mjs';
import {
  createLaneCodingTools,
  LANE_CODING_TOOL_EFFECTS,
  laneCodingToolNames,
  loadPiCodingToolFactories,
  type LaneCodingToolsInput,
} from './laneCodingTools.mjs';
import { createLaneNativeApprovalResolver } from './laneNativeApproval.js';
import {
  laneToolMenu,
  laneRequestToolDefinition,
  LANE_TOOL_REQUEST_TOOL_NAME,
  LANE_CODING_TOOL_GROUP,
} from './laneToolGroups.mjs';

export interface LaneDeferredGroup {
  readonly name: string;
  readonly toolNames: readonly string[];
}

export interface LaneActiveToolsController {
  findBranchEntries(query?: LaneBranchQuery): LaneEntry[];
  appendCustomEntry(customType: string, data?: JsonValue): Promise<string>;
}

const LANE_CODING_ACCESS_NOTE = 'nomi.coding-access';

export async function createLaneNativeAssembly(input: Omit<LaneCodingToolsInput, 'factories'> & {
  factories?: LaneCodingToolsInput['factories'];
  deferredGroups?: readonly LaneDeferredGroup[];
  availableModels?: () => readonly AgentModelEntry[];
  modelAvailability?: (entry: AgentModelEntry) => ModelAvailabilityFacts | undefined;
  includeExamples?: boolean;
}) {
  let activeTools: LaneActiveToolsController | undefined;
  const codingNames = laneCodingToolNames(input.platform);
  const canReadProject = async () => {
    if (!activeTools) return false;
    return activeTools.findBranchEntries({ type: 'custom', customType: LANE_CODING_ACCESS_NOTE, limit: 1 }).length > 0;
  };
  const toolAccessDenial = async (toolName: string): Promise<string | undefined> => {
    if (toolName !== 'read' && codingNames.some((name) => name === toolName) && !(await canReadProject())) {
      return CODING_ACCESS_REQUIRED;
    }
    return undefined;
  };
  const paths = await createLaneCodingPaths(input.projectDir, input.trustedSkillRoots, input.trustedSkillLocations);
  const coding = (await createLaneCodingTools({
    ...input,
    factories: input.factories ?? await loadPiCodingToolFactories(),
    canReadProject,
  }, paths)).map((tool) => ({
    ...tool,
    execute: async (...args: Parameters<typeof tool.execute>) => {
      const denial = await toolAccessDenial(tool.name);
      if (denial) throw new Error(denial);
      try { return await tool.execute(...args); } catch (error) {
        if (error instanceof LaneDomainFailure) throwLaneToolFailure(args[0], error.failure);
        throw error;
      }
    },
  }));

  const modelReadSpec = laneModelReadSpec();
  const groups: readonly LaneDeferredGroup[] = [
    { name: LANE_CODING_TOOL_GROUP, toolNames: codingNames.filter((name) => name !== 'read') },
    ...(input.deferredGroups ?? []),
    { name: modelReadSpec.internalGroup!, toolNames: [modelReadSpec.name] },
  ];
  const alwaysOn = laneToolMenu().activeToolNames;
  const names = new Set(alwaysOn);
  const byGroup = new Set<string>();
  for (const group of groups) {
    if (!/^[a-z][a-z0-9-]*$/.test(group.name) || byGroup.has(group.name) || !group.toolNames.length) {
      throw new Error(`Invalid or duplicate deferred tool group: ${group.name}`);
    }
    for (const name of group.toolNames) {
      if (!name || names.has(name)) throw new Error(`Duplicate deferred tool name: ${name}`);
      names.add(name);
    }
    byGroup.add(group.name);
  }
  const unlockCoding = async (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    if (!activeTools) throw new Error('Lane tool controller is not bound.');
    if (!activeTools.findBranchEntries({ type: 'custom', customType: LANE_CODING_ACCESS_NOTE, limit: 1 }).length) {
      await activeTools.appendCustomEntry(LANE_CODING_ACCESS_NOTE, { version: 1 });
    }
  };
  const request: LaneExecutableTool = {
    ...laneRequestToolDefinition(groups),
    execute: async (_id, args, signal) => {
      const requested = args && typeof args === 'object' && 'group' in args ? args.group : undefined;
      if (requested !== LANE_CODING_TOOL_GROUP) {
        throw new Error(`Request exactly one registered group: ${LANE_CODING_TOOL_GROUP}.`);
      }
      await unlockCoding(signal);
      return {
        content: [{ type: 'text', text: `Selected ${requested}. All tool groups remain available; existing approval and file permissions still apply.` }],
        details: { groups: [requested] },
      };
    },
  };
  const effects: Readonly<Record<string, LaneToolEffect>> = Object.freeze({
    ...LANE_CODING_TOOL_EFFECTS,
    [modelReadSpec.name]: modelReadSpec.effect,
    [LANE_TOOL_REQUEST_TOOL_NAME]: request.effect,
  });
  const modelRead = createLaneModelRead(
    () => input.availableModels?.() ?? [],
    input.modelAvailability ?? NO_CATALOG_MODEL_AVAILABILITY,
    { includeExamples: input.includeExamples },
  );
  const tools: LaneExecutableTool[] = [...coding, modelRead, request];
  return {
    tools,
    groups,
    effects,
    activeToolNames: () => laneToolMenu({ groups }).activeToolNames,
    unlockCoding,
    toolAccessDenial,
    bindActiveTools: (controller: LaneActiveToolsController) => { activeTools = controller; },
    resolveApprovalSubject: createLaneNativeApprovalResolver({
      projectDir: paths.projectDir,
      sandboxActive: input.sandbox.active,
      effects,
    }),
  };
}
