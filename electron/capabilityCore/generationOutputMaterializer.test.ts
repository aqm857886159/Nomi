import { describe, expect, it, vi } from "vitest";

import { createGenerationOutputMaterializer } from "./generationOutputMaterializer";

describe("generation output materializer", () => {
  it("stores a provider output with a content hash and deterministic receipt fields", async () => {
    const writeAsset = vi.fn(async () => ({ id: "asset-1", data: { relativePath: "assets/generated/video.mp4" } }));
    const materializer = createGenerationOutputMaterializer({
      fetchOutput: vi.fn(async () => ({ bytes: Buffer.from("video-bytes"), contentType: "video/mp4", status: 200, finalUrl: "https://cdn.example/video.mp4", truncated: false })),
      writeAsset,
    });

    await expect(materializer.materialize({
      projectId: "project-1",
      providerTaskId: "task-1",
      output: { kind: "video", url: "https://cdn.example/video.mp4" },
    })).resolves.toMatchObject({ artifactId: "asset-1", kind: "video", projectRelativePath: "assets/generated/video.mp4", contentHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(writeAsset).toHaveBeenCalledWith("project-1", Buffer.from("video-bytes"), "video.mp4", "video/mp4", expect.objectContaining({ kind: "generated", providerTaskId: "task-1" }), "video", "task-1:https://cdn.example/video.mp4");
  });

  it.each(["video", "audio"] as const)("%s：回执带着存下来那份量到的长度", async (kind) => {
    const materializer = createGenerationOutputMaterializer({
      fetchOutput: vi.fn(async () => ({ bytes: Buffer.from("bytes"), contentType: kind === "video" ? "video/mp4" : "audio/mpeg", status: 200, finalUrl: "https://cdn.example/a", truncated: false })),
      writeAsset: vi.fn(async () => ({ id: "asset-1", data: { relativePath: "assets/generated/a", durationSeconds: 8.04 } })),
    });
    await expect(materializer.materialize({ projectId: "project-1", providerTaskId: "task-1", output: { kind, url: "https://cdn.example/a" } }))
      .resolves.toMatchObject({ kind, durationSeconds: 8.04 });
  });

  it("accepts bounded data URLs without network access and rejects mismatched media types", async () => {
    const fetchOutput = vi.fn();
    const writeAsset = vi.fn(async () => ({ id: "asset-image", data: { relativePath: "assets/generated/image.png" } }));
    const materializer = createGenerationOutputMaterializer({ fetchOutput, writeAsset });
    await expect(materializer.materialize({ projectId: "project-1", providerTaskId: "task-2", output: { kind: "image", url: "data:image/png;base64,aW1hZ2U=" } })).resolves.toMatchObject({ artifactId: "asset-image", kind: "image" });
    expect(fetchOutput).not.toHaveBeenCalled();
    await expect(materializer.materialize({ projectId: "project-1", providerTaskId: "task-3", output: { kind: "video", url: "data:image/png;base64,aW1hZ2U=" } })).rejects.toThrow(/does not match video/);
  });

  // data: URL 没有文件名。以前这里把 `new URL(dataUrl).pathname` 的 basename 当文件名——那是 base64 正文里
  // 最后一个 `/` 之后的一截（或者整段 `png;base64,…`），又长又不带扩展名，落盘时被截断成 `.bin`。
  it.each([
    ["base64 containing a slash", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg/abc="],
    ["base64 without a slash", "data:image/png;base64,aW1hZ2U="],
  ])("names a data: URL output generation-output.<ext> (%s)", async (_label, url) => {
    const writeAsset = vi.fn(async () => ({ id: "asset-data", data: { relativePath: "assets/generated/generation-output.png" } }));
    const materializer = createGenerationOutputMaterializer({ fetchOutput: vi.fn(), writeAsset });
    await materializer.materialize({ projectId: "project-1", providerTaskId: "task-data", output: { kind: "image", url } });
    expect(writeAsset).toHaveBeenCalledWith("project-1", expect.any(Buffer), "generation-output.png", "image/png", expect.anything(), "image", expect.any(String));
  });

  it("downloads model3d as GLB and forwards it to the shared validated asset store", async () => {
    const bytes = Buffer.from("glTF-placeholder");
    const fetchOutput = vi.fn(async () => ({ bytes, contentType: "model/gltf-binary", status: 200, finalUrl: "https://cdn.example/model.glb", truncated: false }));
    const writeAsset = vi.fn(async () => ({ id: "asset-3d", data: { relativePath: "assets/generated/model.glb", contentType: "model/gltf-binary" } }));
    const materializer = createGenerationOutputMaterializer({ fetchOutput, writeAsset });

    await expect(materializer.materialize({
      projectId: "project-1",
      providerTaskId: "task-3d",
      output: { kind: "model3d", url: "https://cdn.example/model.glb" },
    })).resolves.toMatchObject({ artifactId: "asset-3d", kind: "model3d", projectRelativePath: "assets/generated/model.glb" });
    expect(fetchOutput).toHaveBeenCalledWith("https://cdn.example/model.glb", expect.objectContaining({
      allowContentTypes: expect.arrayContaining(["model/gltf-binary", "application/octet-stream"]),
    }));
    expect(writeAsset).toHaveBeenCalledWith(
      "project-1",
      bytes,
      "model.glb",
      "model/gltf-binary",
      expect.objectContaining({ kind: "generated", providerTaskId: "task-3d" }),
      "model3d",
      expect.any(String),
    );
  });
});
