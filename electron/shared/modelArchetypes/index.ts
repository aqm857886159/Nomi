export {
  archetypeBaseModelKey,
  archetypeVariantForModelId,
  canonicalArchetypeVariantId,
  resolveArchetypeVariant,
} from "./variantResolution";
export { installModelNameSourceLookup, isModelNameSource } from "./modelNameSource";

export type { ModelArchetype, ArchetypeMode, ArchetypeReferenceSlot, ArchetypeReferenceSlotKind, ArchetypeIntent, ArchetypeTransportTaskKind, ModelArchetypeVariant } from "./types";
export { modeTransportFor } from "../videoCapabilities";
export {
  normalizeCustomCapabilityContract,
  parseCustomCapabilityContract,
  replaceCustomCapabilityContractMeta,
} from "./customCapabilityContract";
export type { CustomCapabilityContractV1, CustomCapabilityModeV1 } from "./customCapabilityContract";
export {
  archetypeFamilyIdsFor,
  archetypeIdForModel,
  archetypeParameterControls,
  builtInHeadlessDefaults,
  builtInModeManifest,
  builtInModeTransports,
  builtInParameterKeys,
  builtInSizeIsRatioSemantic,
  everyBuiltInArchetype,
  EVERY_VARIANT,
  rescopeArchetypeVariant,
  resolveModelArchetype,
  specializeArchetypeForVendor,
  archetypeChoiceInMeta,
  variantRecordedInMeta,
} from "./entry";
export type { ArchetypeModelLike, ArchetypeVariantPick, ArchetypeVariantRequest } from "./entry";
export { highestResolution, mergeChannelDuration, projectChannelFacts } from "./channelFacts";
export type { ChannelDuration, ChannelFacts } from "./channelFacts";
