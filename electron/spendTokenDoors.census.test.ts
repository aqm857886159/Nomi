// 付费口普查（2026-10-27，docs/plan/2026-10-27-browser-extract-grant.md ★3）：少接一个口就红，旧的花钱令牌复活也红。
//
// 数门不写第二个扫描器：用 scripts/door-map.mjs 的 doorsForTargets 数出全部 runTask / runWorkbenchTaskByVendor 门，
// 删掉的旧路用同一个函数数 mintSpendGrant / confirmSpendAndMintGrant；登记表与判定住在 scripts/spend-token-doors.mjs。
// 本测试只做「数门 → 判定 → 期望零条」，反例往纯判定里注入门（不改真源码，不怕和别的测试抢文件）。
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { doorsForTargets } from "../scripts/door-map.mjs";
import {
  MINT_SYMBOLS,
  SPEND_TOKEN_DOORS,
  SPEND_TOKEN_DOOR_SYMBOLS,
  judgeSpendTokenDoors,
} from "../scripts/spend-token-doors.mjs";

type Door = { kind: string; path: string; symbol: string };

const doors = doorsForTargets([...SPEND_TOKEN_DOOR_SYMBOLS, ...MINT_SYMBOLS]) as Door[];
const judge = (input: { doors?: Door[]; table?: typeof SPEND_TOKEN_DOORS }) =>
  judgeSpendTokenDoors({ doors: input.doors ?? doors, table: input.table, exists: existsSync });
const kinds = (findings: ReadonlyArray<{ kind: string; door: string }>) => findings.map((finding) => `${finding.kind} ${finding.door}`);

const EXTRACTION_RUN = "write|electron/browser/prompt/browserPromptExtractionRun.ts|runTask";

describe("付费口普查", () => {
  it("每一扇付费门都登记了凭什么能发，没有一处铸令牌（多出来的红，表里过期的只提示）", () => {
    expect(doors.length).toBeGreaterThan(10);
    const findings = judge({});
    const stale = findings.filter((finding) => finding.kind === "stale");
    if (stale.length > 0) console.warn(`⚠ spendTokenDoors 陈旧行（可顺手删）：${stale.map((finding) => finding.door).join(", ")}`);
    expect(findings.filter((finding) => finding.kind !== "stale")).toEqual([]);
  });

  it("自己发得出付费调用的口都只认 Run，各点名一份测试；渲染层只剩一扇门", () => {
    const paid = [EXTRACTION_RUN, "write|electron/capabilityCore/modelOnboarding/tryModel.ts|runTask",
      "write|electron/integrationCertification/integrationSession.ts|runTask", "write|electron/video/deconstructSpend.ts|runTask",
      "write|electron/video/understanding.ts|runTask"];
    for (const id of paid) {
      expect(SPEND_TOKEN_DOORS.find((row) => row.door === id)).toMatchObject({ role: "run-approved", test: expect.any(String) });
    }
    expect(doors.filter((door) => door.symbol === "runWorkbenchTaskByVendor").map((door) => door.path)).toEqual([
      "src/workbench/generationCanvas/runner/catalogTaskActions.ts",
    ]);
  });

  describe("反例：少接一个口必须红", () => {
    it("(a) 新长出一个没登记的 runTask 调用方 → unregistered", () => {
      const stray = { kind: "write", path: "electron/someNewPaidDoor.ts", symbol: "runTask" };
      expect(kinds(judge({ doors: [...doors, stray] }))).toEqual(["unregistered write|electron/someNewPaidDoor.ts|runTask"]);
    });

    it.each(MINT_SYMBOLS)("(b) 哪个文件再出现 %s → revived-mint，藏进不直接发请求的共用文件也红", (symbol) => {
      for (const path of ["electron/video/deconstructSpend.ts", "electron/productionRun/submissionIntent.ts"]) {
        expect(kinds(judge({ doors: [...doors, { kind: "write", path, symbol }] }))).toEqual([`revived-mint write|${path}|${symbol}`]);
      }
    });

    it("(c) 表里留着一行代码里已经没有的门 → stale；登记表里删掉一扇门 → unregistered", () => {
      const gone = doors.filter((door) => !(door.path === "electron/tasks/comfyCandidateTest.ts" && door.symbol === "runTask"));
      expect(kinds(judge({ doors: gone }))).toEqual(["stale write|electron/tasks/comfyCandidateTest.ts|runTask"]);
      const missingRow = SPEND_TOKEN_DOORS.filter((row) => row.door !== EXTRACTION_RUN);
      expect(kinds(judge({ table: missingRow }))).toContain(`unregistered ${EXTRACTION_RUN}`);
    });

    it("(d) 修之前那扇渲染层门（runner 直接调 runWorkbenchTaskByVendor）：不登记就红，想登记成「自己铸令牌」也红，只有写明缺口才过", () => {
      const before = { kind: "write", path: "src/ui/browser/prompt/browserPromptExtractionRunner.ts", symbol: "runWorkbenchTaskByVendor" };
      const identity = "write|src/ui/browser/prompt/browserPromptExtractionRunner.ts|runWorkbenchTaskByVendor";
      expect(kinds(judge({ doors: [...doors, before] }))).toEqual([`unregistered ${identity}`]);
      const posingAsMints = [...SPEND_TOKEN_DOORS, { door: identity, role: "mints", test: "src/ui/browser/prompt/browserPromptExtractionRunner.test.ts", why: "假装自己铸了" }];
      expect(kinds(judge({ doors: [...doors, before], table: posingAsMints }))).toEqual([`invalid-row ${identity}`]);
      const honestGap = [...SPEND_TOKEN_DOORS, { door: identity, role: "known-gap", gap: "走 nomi:tasks:run 的令牌闸却无人铸令牌", owner: "协调另线", why: "修前现状" }];
      expect(judge({ doors: [...doors, before], table: honestGap })).toEqual([]);
    });

    it("(e) 渲染层的门没有「自带令牌」这个角色：想把 nomi:tasks:run 那一端登记成 renderer-one-shot → invalid-row（要么写清凭什么能发，要么写明缺口）", () => {
      const door = "write|electron/tasks/taskIpcHandlers.ts|runTask";
      expect(SPEND_TOKEN_DOORS.find((row) => row.door === door)?.role).toBe("free-local");
      const revived = SPEND_TOKEN_DOORS.map((row) => (row.door === door ? { ...row, role: "renderer-one-shot" } : row));
      expect(kinds(judge({ table: revived }))).toEqual([`invalid-row ${door}`]);
    });
  });
});
