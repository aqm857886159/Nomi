import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { draftInputFromMessage, isLaneInputMessage } from "../shared/agentLane/laneInputMessage";
import { findSkillRecord } from "../shared/skillKey";
import { prepareLaneSkillContext } from "./laneInputPreparation";
import { replayLaneInput } from "./laneOriginalInput.mjs";
import { laneSessionCwd, laneSessionDirectory, openLaneSession } from "./laneSession.mjs";
import { RETIRED_CURATED_SKILL_TO_EFFECT } from "../skills/retiredCuratedSkillMigration";
import { discoverSkillRecords } from "./laneSkillCatalog.mjs";
import { renderSelectedSkillPrompt } from "./laneSkillPrompt.mjs";

describe("retired curated-* session draft and message one-time migration", () => {
  it("maps every deleted duplicate curated-* package to an installed effect-* package, with zero runtime alias table in findSkillRecord", async () => {
    const skillsRoot = path.resolve(process.cwd(), "skills");
    const { records } = await discoverSkillRecords([{ path: skillsRoot, origin: "builtin" }]);

    for (const [retiredKey, effectKey] of Object.entries(RETIRED_CURATED_SKILL_TO_EFFECT)) {
      // findSkillRecord 本身不留任何兼容别名或兜底分支
      expect(findSkillRecord(retiredKey, retiredKey, records)).toBeNull();
      const target = findSkillRecord(effectKey, effectKey, records);
      expect(target?.directoryName, `${retiredKey} -> ${effectKey}`).toBe(effectKey);
      expect(target?.curation?.kind).toBe("effect");
    }
  });

  it("rewrites persisted old drafts/messages carrying retired curated-* keys once on disk so retry succeeds", async () => {
    const projectDir = await mkdtemp(path.join(tmpdir(), "nomi-retired-curated-draft-"));
    try {
      const skillsRoot = path.resolve(process.cwd(), "skills");
      const { records } = await discoverSkillRecords([{ path: skillsRoot, origin: "builtin" }]);
      const sessionDir = laneSessionDirectory(projectDir, "main");
      await mkdir(sessionDir, { recursive: true });
      const sessionFile = path.join(sessionDir, "2026-09-15T10-00-00-000Z_legacy-curated.jsonl");

      // 真实 v3 会话落盘形状：老用户发过/存过挂着已删 `curated-film-storyboard`（及旧 contentHash）的草稿消息
      const oldHash = "f".repeat(64);
      const header = {
        type: "session",
        version: 3,
        id: "legacy-curated-session",
        timestamp: "2026-09-15T10:00:00.000Z",
        cwd: laneSessionCwd("main"),
      };
      const oldEntry = {
        type: "message",
        id: "entry-old-draft-1",
        parentId: null,
        timestamp: "2026-09-15T10:00:05.000Z",
        message: {
          role: "nomi.input",
          timestamp: 1_757_930_405_000,
          content: "把雨夜码头这段拆成宽屏电影分镜",
          context: {
            approvalPolicy: { mode: "request" },
            skillKey: "curated-film-storyboard",
            skillSnapshot: {
              name: "curated-film-storyboard",
              contentHash: oldHash,
            },
          },
        },
      };
      await writeFile(sessionFile, `${JSON.stringify(header)}\n${JSON.stringify(oldEntry)}\n`, { mode: 0o600 });

      // 打开会话（与生产 openDesktopLaneWorkspace 同一入口 openLaneSession）→ 一次性改写成 effect-storyboard-panels 并落盘
      const opened = await openLaneSession({ projectDir, laneName: "main" });
      let migratedEntry;
      try {
        const entries = opened.session.findBranchEntries({ order: "oldestFirst" });
        expect(entries).toHaveLength(1);
        migratedEntry = entries[0]!;
      } finally {
        await opened.release();
      }

      const persistedRaw = await readFile(sessionFile, "utf8");
      expect(persistedRaw).not.toContain("curated-film-storyboard");
      expect(persistedRaw).toContain("effect-storyboard-panels");

      if (migratedEntry.type !== "message" || !isLaneInputMessage(migratedEntry.message)) {
        throw new Error("expected migrated nomi.input entry");
      }
      const expectedTarget = findSkillRecord("effect-storyboard-panels", "effect-storyboard-panels", records)!;
      expect(migratedEntry.message.context.skillKey).toBe("effect-storyboard-panels");
      expect(migratedEntry.message.context.skillSnapshot).toEqual({
        name: "effect-storyboard-panels",
        contentHash: expectedTarget.contentHash,
      });

      // 草稿恢复（draftInputFromMessage）与重试（replayLaneInput -> prepareLaneSkillContext）均能正常通过并注入新配方正文
      const recoveredDraft = draftInputFromMessage(migratedEntry.message);
      expect(recoveredDraft.skillKey).toBe("effect-storyboard-panels");
      expect(recoveredDraft.skillSnapshot?.contentHash).toBe(expectedTarget.contentHash);

      const replayed = replayLaneInput(
        migratedEntry,
        { approvalPolicy: { mode: "request" }, retryFromEntryId: migratedEntry.id },
        "",
      );
      const prepared = await prepareLaneSkillContext(replayed.context, {
        resolve: async (key) => findSkillRecord(key, key, records),
        render: async (skill) => renderSelectedSkillPrompt(skill),
      });
      expect(prepared.skillSnapshot).toEqual({
        name: "effect-storyboard-panels",
        contentHash: expectedTarget.contentHash,
      });
      expect(prepared.skillPrompt).toContain('<skill name="effect-storyboard-panels"');
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });
});
