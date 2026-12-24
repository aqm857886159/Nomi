// 渲染层交来的清单 → 能喂给 FFmpeg 的清单。导出和看成片读的是同一份：同一条片子，两边看到同一批素材、同一批字幕图。
import path from "node:path";
import { locateLocalAssets } from "../assets/localAssetFile";
import { assertValidManifest, type NomiRenderManifestV1 } from "./exportManifest";

type RawManifest = NomiRenderManifestV1 & {
  assets: Record<string, { kind: NomiRenderManifestV1["assets"][string]["kind"]; url?: string; name?: string }>;
  textOverlays?: { startFrame: number; endFrame: number; pngBase64: string }[];
};

/** 一条字幕图。`path` 是相对工作目录的名字，用到时才把 `png` 写进去。 */
type TextImage = { path: string; startFrame: number; endFrame: number; png: Buffer };

export function profileWithAudio(profile: NomiRenderManifestV1["profile"], anyHasAudio: boolean): NomiRenderManifestV1["profile"] {
  return { ...profile, ...(anyHasAudio ? { audioCodec: "aac", audioMode: "mixdown", audioBitrateKbps: 192 } : { audioCodec: "none", audioMode: "mute" }) };
}

/** 清单不合法就抛。不在本机的素材只留文件名，谁去读它谁就会发现没有这个文件；其中还是网页链接的列在 `webLinks`。 */
export async function readRenderManifest(raw: unknown, projectId: string): Promise<{ manifest: NomiRenderManifestV1; textImages: TextImage[]; webLinks: ReadonlySet<string> }> {
  const { createdAt, timeline, profile, assets, textOverlays = [] } = raw as RawManifest;
  const webLinks = new Set<string>();
  // 信 URL 自带 projectId(C4)：跨项目拖进来的素材也能用。
  const files = await locateLocalAssets(Object.values(assets).map(({ url }) => url));
  const manifest: NomiRenderManifestV1 = {
    version: 1,
    projectId,
    createdAt,
    timeline,
    profile: profileWithAudio(profile, false),
    assets: Object.fromEntries(Object.entries(assets).map(([id, { kind, name, url = "" }], index) => {
      const file = files[index];
      const absolutePath = file?.state === "present" ? file.absolutePath : path.resolve(path.sep, "nomi-not-on-this-computer", path.basename(url.replace(/[?#].*$/, "")));
      if (url && !url.startsWith("nomi-local:")) webLinks.add(id);
      return [id, { id, kind, name, absolutePath }];
    })),
  };
  assertValidManifest(manifest);
  const textImages = textOverlays.map(({ startFrame, endFrame, pngBase64 }, index) => (
    { path: `text-overlay-${index}.png`, startFrame, endFrame, png: Buffer.from(pngBase64, "base64") }
  ));
  return { manifest, textImages, webLinks };
}
