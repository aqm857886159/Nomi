// 随包片子「冬禾护手霜」→ 他自己项目里的素材和对话（走和真生成产物同一条落盘路）。
//
// 写进项目的只有 `nomi-local://asset/<projectId>/…`：构建产物地址换环境、重新构建、换机器就失效，
// 不配写进用户数据（2026-07-30 根因修复，见 docs/plan/2026-07-30-demo-asset-persisted-bundle-url.md）。
// 片子有哪些文件、哪几句对话只有 electron/shared/firstFilm.ts 一份；画布和时间轴由渲染层照同一份摆。
import { createRequire } from "node:module";

import { attachStoredAssetPreview } from "../assets/assetPreview";
import { listProjectAssets, writeAsset } from "../assets/projectAssetStore";
import type { JsonRecord } from "../jsonUtils";
import { projectDirById } from "../projects/repository";
import type { SeedBundledConversation } from "../shared/agentLane/bundledConversationContract";
import { canvasPreviewFieldsFromReceipt } from "../shared/canvas/canvasMediaPreview";
import {
  FIRST_FILM_ASSET_KIND, FIRST_FILM_CONVERSATION, FIRST_FILM_MEDIA, FIRST_FILM_MEDIA_KEYS, FIRST_FILM_NAME,
  isFirstFilmLocale, type FirstFilmAsset, type FirstFilmAssets, type FirstFilmMediaKey,
} from "../shared/firstFilm";
import { readFirstFilmBytes } from "./demoAssetSource";

const seedConversationOnIsland: SeedBundledConversation = (options) =>
  (createRequire(__filename)("../agentLane/laneNativeLoader.cjs") as { seedBundledConversation: SeedBundledConversation })
    .seedBundledConversation(options);

function projectAsset(record: unknown, contentType: string): FirstFilmAsset {
  const data = (record as { data?: JsonRecord } | null)?.data;
  const url = typeof data?.url === "string" ? data.url.trim() : "";
  if (!url) throw new Error("first film asset has no project url");
  const { thumbnailUrl, previewState } = canvasPreviewFieldsFromReceipt(contentType.split("/")[0], data, url);
  return { url, ...(thumbnailUrl ? { thumbnailUrl } : {}), ...(previewState ? { previewState } : {}) };
}

/**
 * 把片子写进一个项目，返回每份素材在项目里的地址。写到一半断了再来一次：写过的素材认出来接着用，对话接着补。
 * 少一份素材就不是这条片子，所以任何一份写不进去都照实抛出，由入口报「没建成」。
 */
export async function seedFirstFilm(payload: unknown, seedConversation: SeedBundledConversation = seedConversationOnIsland): Promise<FirstFilmAssets> {
  const raw = payload as { projectId?: unknown; locale?: unknown } | undefined;
  const projectId = String(raw?.projectId || "").trim();
  if (!projectId) throw new Error("projectId is required");
  const locale = isFirstFilmLocale(raw?.locale) ? raw.locale : "en";
  const projectDir = projectDirById(projectId);
  if (!projectDir) throw new Error("project_identity_unavailable");

  const written = new Map(listProjectAssets({ projectId, kind: FIRST_FILM_ASSET_KIND, limit: 500 }).items
    .map((item) => [String((item as { data?: JsonRecord }).data?.originalName || ""), item as unknown]));
  const assets = {} as Record<FirstFilmMediaKey, FirstFilmAsset>;
  for (const key of FIRST_FILM_MEDIA_KEYS) {
    const media = FIRST_FILM_MEDIA[key];
    const name = media.name[locale];
    const record = written.get(name) ?? writeAsset(projectId, readFirstFilmBytes(media.file), name, media.contentType, {
      kind: FIRST_FILM_ASSET_KIND, originalName: name,
    });
    assets[key] = projectAsset(await attachStoredAssetPreview(record), media.contentType);
  }
  await seedConversation({
    projectDir, laneName: FIRST_FILM_NAME[locale],
    turns: FIRST_FILM_CONVERSATION.map(({ role, text }) => ({ role, text: text[locale] })),
  });
  return assets;
}
