import { APIMART_CONNECT_VENDOR_KEY } from "../shared/vendorDomains";
import { connectionPreviewForCatalog, readGenerationRecommendationInputs, recommendationsForCatalog, replaceGenerationRecommendationHealth } from "./generationRecommendations";
import { buildRendererCatalogSnapshot, type RendererCatalogSnapshotPayload } from "./catalogSnapshotProjection";
import type { CatalogState, Mapping } from "./types";

type CatalogSnapshotSource = Omit<Parameters<typeof buildRendererCatalogSnapshot>[0], "revision" | "generationRecommendations" | "connectionPreview" | "mappings"> & {
  token: CatalogState;
  mappings: Mapping[];
};

/** One publisher for initial reads and catalog/input revisions. The catalog owner provides its read and invalidation boundaries. */
export function createCatalogSnapshotPublisher(read: () => CatalogSnapshotSource, invalidateCatalog: () => void) {
  let broadcaster: ((channel: string, snapshot?: RendererCatalogSnapshotPayload) => void) | undefined;
  let revision = 1;
  let lastToken: object | null = null;
  let lastRecommendationSignature: string | null = null;

  function registerCatalogBroadcaster(broadcast: (channel: string, snapshot?: RendererCatalogSnapshotPayload) => void): void {
    broadcaster = broadcast;
  }

  function getModelCatalogSnapshot(): RendererCatalogSnapshotPayload {
    const { token, ...source } = read();
    const inputs = readGenerationRecommendationInputs();
    if ((lastToken !== null && lastToken !== token) || (lastRecommendationSignature !== null && lastRecommendationSignature !== inputs.signature)) revision += 1;
    lastToken = token;
    lastRecommendationSignature = inputs.signature;
    const generationRecommendations = recommendationsForCatalog(token, inputs, source.models);
    const connectionPreview = connectionPreviewForCatalog(token, inputs, source.models, APIMART_CONNECT_VENDOR_KEY, generationRecommendations);
    return buildRendererCatalogSnapshot({ ...source, revision, generationRecommendations, connectionPreview });
  }

  function republishGenerationRecommendations(): void {
    revision += 1;
    lastRecommendationSignature = null;
    if (broadcaster) broadcaster("nomi:model-catalog:changed", getModelCatalogSnapshot());
  }

  /** 盘上没变、可用性变了（停用名单换了一份）也算新的一版。 */
  function republishCatalog(): void {
    invalidateCatalog();
    lastToken = null;
    republishGenerationRecommendations();
  }

  function setGenerationRecommendationHealth(value: unknown): void {
    replaceGenerationRecommendationHealth(value, republishGenerationRecommendations);
  }

  return { registerCatalogBroadcaster, getModelCatalogSnapshot, republishCatalog, republishGenerationRecommendations, setGenerationRecommendationHealth };
}
