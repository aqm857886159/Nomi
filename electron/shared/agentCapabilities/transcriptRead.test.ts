import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, type World } from "../../../tests/world";
import { TOKEN_ADMISSION } from "../../tasks/taskSpend";

vi.mock("electron", () => ({
  app: {
    getPath: () => process.env.NOMI_PROJECTS_DIR || "",
    isPackaged: false,
  },
}));

vi.mock("../../i18n", () => ({
  getDesktopLocale: () => "en",
  desktopT: (key: string) => key,
}));

vi.mock("../../logging/logger", () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
}));

vi.mock("../../video/extractAudioTrack", () => ({
  extractAudioTrack: vi.fn(async () => ({
    url: "nomi-local://cache/a.mp3",
    hasAudio: true,
    durationSeconds: 10,
  })),
}));

vi.mock("../../video/extractVideoFrame", () => ({
  resolveVideoLocalPath: vi.fn((videoUrl: string, projectId: string) => {
    const projectsRoot = process.env.NOMI_PROJECTS_DIR || "";
    const clean = videoUrl.replace(/^nomi-local:\/\/projects\/[^/]+\//, "");
    return path.join(projectsRoot, projectId, clean.startsWith("assets/") ? clean : path.join("assets", path.basename(clean)));
  }),
}));

vi.mock("../../localSpeech/localSpeechProgressBus", () => ({
  registerLocalSpeechProgressSink: vi.fn(() => () => {}),
}));

vi.mock("../../spendGrant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../spendGrant")>();
  return {
    ...actual,
    assertAndConsumeQuotedSpend: vi.fn(),
  };
});

vi.mock("../../audioTaskRunner", () => ({
  runAudioTask: vi.fn(async () => ({
    vendor: "local-speech",
    taskId: "task-cap-1",
    raw: {
      language: "en",
      segments: [
        { start: 0, end: 2, text: "First hook sentence" },
        { start: 2, end: 4, text: "Discount price offer" },
      ],
    },
  })),
}));

import { writeAsset } from "../../assets/projectAssetStore";
import { MCP_CAPABILITY_RESOLVER } from "../../capabilityCore/mcpCapabilityProjection";
import { dispatch } from "../../capabilityCore/dispatcher";
import { createPiTranscriptReadTransportAdapter, executeTranscriptReadCapability } from "../../capabilityCore/transcriptReadTransportAdapters";
import { readProject, saveProject } from "../../projects/repository";
import { resetTranscriptCacheForTests, transcribeVideo } from "../../video/understanding";
import { mcpProfileToolFor } from "./modelFacingToolRegistry";
import {
  TRANSCRIPT_READ_ALIASES,
  TRANSCRIPT_READ_CAPABILITY,
  findTranscriptPiInputSchema,
  projectTranscriptReadResult,
  readTranscriptPiInputSchema,
  transcriptReadInputForAlias,
  transcriptReadSemanticInputSchema,
} from "./transcriptRead";

let world: World | null = null;
let deactivateWorld: (() => void) | null = null;

beforeEach(() => {
  resetTranscriptCacheForTests();
  world = buildWorld({
    builtinSeeds: true,
    projects: [{ name: "Transcript Adapter Project" }],
  });
  deactivateWorld = world.activate();
});

afterEach(() => {
  deactivateWorld?.();
  deactivateWorld = null;
  world?.cleanup();
  world = null;
});

describe("transcript.read capability & MCP/Lane projection", () => {
  it("enforces strict schemas and rejects invalid ranges or empty search queries", () => {
    expect(readTranscriptPiInputSchema.safeParse({ fromFrame: 0, toFrame: 90, maxSegments: 50 }).success).toBe(true);
    expect(readTranscriptPiInputSchema.safeParse({ fromFrame: 90, toFrame: 90 }).success).toBe(false);
    expect(readTranscriptPiInputSchema.safeParse({ fromFrame: 120, toFrame: 60 }).success).toBe(false);
    expect(readTranscriptPiInputSchema.safeParse({ extraField: true }).success).toBe(false);

    expect(findTranscriptPiInputSchema.safeParse({ query: "price" }).success).toBe(true);
    expect(findTranscriptPiInputSchema.safeParse({ query: "   " }).success).toBe(false);
    expect(findTranscriptPiInputSchema.safeParse({ query: "price", maxMatches: 0 }).success).toBe(false);

    expect(transcriptReadInputForAlias("unknown", {})).toBeUndefined();
    // 点头下载不是「读哪一段」：应用内收得下，外部的语义入参里没有它。
    expect(transcriptReadInputForAlias(TRANSCRIPT_READ_ALIASES.read, { allowDownload: true })).toEqual({ operation: "read_transcript" });
    expect(transcriptReadSemanticInputSchema.safeParse({ operation: "read_transcript", allowDownload: true }).success).toBe(false);
    expect(transcriptReadInputForAlias(TRANSCRIPT_READ_ALIASES.read, { fromFrame: 0 })).toEqual({
      operation: "read_transcript",
      fromFrame: 0,
    });
    expect(() =>
      projectTranscriptReadResult("read_transcript", {
        operation: "find_transcript",
        query: "x",
        fps: 30,
        status: "complete",
        complete: true,
        hasAudio: true,
        searchedAssets: 1,
        untranscribedAssets: 0,
        totalMatches: 0,
        truncated: false,
        matches: [],
      }),
    ).toThrow(/mismatch/);
  });

  it("projects single-source MCP tool nomi_transcript_read with read-only annotations and lease transport", () => {
    expect(TRANSCRIPT_READ_CAPABILITY.exposure).toBe("mcp_safe");
    expect(TRANSCRIPT_READ_CAPABILITY.effect).toBe("read");
    const mcpSpec = mcpProfileToolFor(TRANSCRIPT_READ_CAPABILITY.id);
    expect(mcpSpec?.name).toBe("nomi_transcript_read");
    expect([...(mcpSpec?.discriminators.operation ?? [])].sort()).toEqual(["find_transcript", "read_transcript"]);

    const resolved = MCP_CAPABILITY_RESOLVER.resolve("nomi_transcript_read");
    expect(resolved).toBeDefined();
    expect(resolved?.method).toBe("transcript.read");
    expect(resolved?.annotations?.readOnlyHint).toBe(true);
    expect(resolved?.build({ leaseHandle: "lease-1", operation: "find_transcript", query: "price" })).toEqual({
      leaseHandle: "lease-1",
      operation: "find_transcript",
      query: "price",
    });
  });

  it("executes both read_transcript and find_transcript through the shared Lane/MCP adapter", async () => {
    const project = world!.projects[0] as { id: string };
    await saveProject(project.id, {
      payload: {
        ...((readProject(project.id)?.payload ?? {}) as Record<string, unknown>),
        timeline: { fps: 30, tracks: [] },
      },
    });
    const video = writeAsset(
      project.id,
      Buffer.from("clip-bytes"),
      "clip.mp4",
      "video/mp4",
      { kind: "video", durationSeconds: 5 },
    ) as { id: string; data: { url: string } };

    await transcribeVideo({
      projectId: project.id,
      videoUrl: video.data.url,
      sourceAssetId: video.id,
      leg: { vendorKey: "local-speech", modelKey: "whisper-cpp-local", grantId: "g1", nodeId: "n1" },
      admission: TOKEN_ADMISSION,
      signal: new AbortController().signal,
    });

    const adapter = createPiTranscriptReadTransportAdapter(project.id);
    const readDecision = await adapter.tryExecute(
      { toolCallId: "tc-1", toolName: "read_transcript", args: { sourceAssetId: video.id } },
      new AbortController().signal,
    );
    expect(readDecision).toMatchObject({
      ok: true,
      silent: true,
      result: {
        operation: "read_transcript",
        status: "complete",
        complete: true,
        returnedSegments: 2,
      },
    });

    const findDecision = await adapter.tryExecute(
      { toolCallId: "tc-2", toolName: "find_transcript", args: { query: "price", sourceAssetId: video.id } },
      new AbortController().signal,
    );
    expect(findDecision).toMatchObject({
      ok: true,
      silent: true,
      result: {
        operation: "find_transcript",
        totalMatches: 1,
        matches: [{ startFrame: 60, endFrame: 120, text: "Discount price offer" }],
      },
    });

    const abortedController = new AbortController();
    abortedController.abort();
    expect(
      await adapter.tryExecute({ toolCallId: "tc-3", toolName: "read_transcript", args: {} }, abortedController.signal),
    ).toEqual({ ok: false, code: "capability_cancelled", message: "capability_cancelled" });

    await expect(
      executeTranscriptReadCapability(project.id, { operation: "find_transcript", query: "hook" }, { canAskUser: true }),
    ).resolves.toMatchObject({ operation: "find_transcript", totalMatches: 1 });

    adapter.dispose();
    expect(
      await adapter.tryExecute({ toolCallId: "tc-4", toolName: "read_transcript", args: {} }, new AbortController().signal),
    ).toEqual({ ok: false, code: "capability_surface_unavailable", message: "capability_surface_unavailable" });

    // MCP dispatcher round-trip: requires projectSession lease (403 without leaseHandle) and succeeds with lease.
    await expect(
      dispatch(
        "transcript.read",
        { operation: "find_transcript", query: "price" },
        { runTask: vi.fn() } as never,
      ),
    ).rejects.toMatchObject({ httpStatus: 403, code: "lease_required" });

    const mcpRes = await dispatch(
      "transcript.read",
      { leaseHandle: "lease-1", operation: "find_transcript", query: "price", sourceAssetId: video.id },
      {
        runTask: vi.fn(),
        projectSession: {
          authority: {
            verifyLease: async () => ({ projectId: project.id, scopeSet: ["asset:read"] }),
          },
          connection: { kind: "stdio", client: "test" },
        },
      } as never,
    );
    expect(mcpRes).toMatchObject({
      operation: "find_transcript",
      totalMatches: 1,
      matches: [{ startFrame: 60, endFrame: 120, text: "Discount price offer" }],
    });
  });
});
