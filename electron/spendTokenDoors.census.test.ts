// 令牌路付费口普查（2026-10-27，docs/plan/2026-10-27-browser-extract-grant.md ★3）：少接一个口就红。
//
// 数门不写第二个扫描器：用 scripts/door-map.mjs 的 doorsForTargets 数出全部 runTask / runWorkbenchTaskByVendor 门，
// 铸令牌的门用同一个函数数 mintSpendGrant / confirmSpendAndMintGrant；登记表与判定住在 scripts/spend-token-doors.mjs。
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

const all = doorsForTargets([...SPEND_TOKEN_DOOR_SYMBOLS, ...MINT_SYMBOLS]) as Door[];
const doors = all.filter((door) => SPEND_TOKEN_DOOR_SYMBOLS.includes(door.symbol));
const mintDoors = all.filter((door) => MINT_SYMBOLS.includes(door.symbol));
const judge = (input: { doors?: Door[]; mintDoors?: Door[]; table?: typeof SPEND_TOKEN_DOORS }) =>
  judgeSpendTokenDoors({ doors: input.doors ?? doors, mintDoors: input.mintDoors ?? mintDoors, table: input.table, exists: existsSync });
const kinds = (findings: ReadonlyArray<{ kind: string; door: string }>) => findings.map((finding) => `${finding.kind} ${finding.door}`);

const EXTRACTION_RUN = "write|electron/browser/prompt/browserPromptExtractionRun.ts|runTask";

describe("令牌路付费口普查", () => {
  it("每一扇付费门都登记了令牌从哪来，表里没有过期的行，铸令牌的配对全在（零条）", () => {
    expect(doors.length).toBeGreaterThan(10);
    expect(judge({})).toEqual([]);
  });

  it("三口只认 Run，视频两口共用唯一剩余的铸令牌入口", () => {
    const migrated = [EXTRACTION_RUN, "write|electron/capabilityCore/modelOnboarding/tryModel.ts|runTask",
      "write|electron/integrationCertification/integrationSession.ts|runTask"];
    for (const id of migrated) {
      expect(SPEND_TOKEN_DOORS.find((row) => row.door === id)).toMatchObject({ role: "run-approved", test: expect.any(String) });
      expect(mintDoors.some((door) => door.path === id.split("|")[1])).toBe(false);
    }
    expect(SPEND_TOKEN_DOORS.filter((row) => row.role === "mints").map((row) => row.door)).toEqual([
      "write|electron/video/deconstructVideo.ts|runTask", "write|electron/video/understanding.ts|runTask",
    ]);
    expect(doors.filter((door) => door.symbol === "runWorkbenchTaskByVendor").map((door) => door.path)).toEqual([
      "src/workbench/generationCanvas/runner/catalogTaskActions.ts",
    ]);
  });

  describe("反例：少接一个口必须红", () => {
    it("(a) 新长出一个没登记的 runTask 调用方 → unregistered", () => {
      const stray = { kind: "write", path: "electron/someNewPaidDoor.ts", symbol: "runTask" };
      expect(kinds(judge({ doors: [...doors, stray] }))).toEqual(["unregistered write|electron/someNewPaidDoor.ts|runTask"]);
    });

    it("(b) 拿掉视频批量铸令牌，拆解和转写一起红", () => {
      const withoutMint = mintDoors.filter((door) => door.path !== "electron/video/deconstructSpend.ts");
      expect(kinds(judge({ mintDoors: withoutMint }))).toEqual([
        "mints-without-mint write|electron/video/deconstructVideo.ts|runTask",
        "mints-without-mint write|electron/video/understanding.ts|runTask",
      ]);
    });

    it("(c) 表里留着一行代码里已经没有的门 → stale；登记表里删掉一扇门 → unregistered", () => {
      const gone = doors.filter((door) => !(door.path === "electron/tasks/comfyCandidateTest.ts" && door.symbol === "runTask"));
      expect(kinds(judge({ doors: gone }))).toEqual(["stale write|electron/tasks/comfyCandidateTest.ts|runTask"]);
      const missingRow = SPEND_TOKEN_DOORS.filter((row) => row.door !== EXTRACTION_RUN);
      expect(kinds(judge({ table: missingRow }))).toContain(`unregistered ${EXTRACTION_RUN}`);
    });

    it("(d) 修之前那扇渲染层门（runner 直接调 runWorkbenchTaskByVendor）：不登记就红，冒充 mints 也红，只有写明缺口才过", () => {
      const before = { kind: "write", path: "src/ui/browser/prompt/browserPromptExtractionRunner.ts", symbol: "runWorkbenchTaskByVendor" };
      const identity = "write|src/ui/browser/prompt/browserPromptExtractionRunner.ts|runWorkbenchTaskByVendor";
      expect(kinds(judge({ doors: [...doors, before] }))).toEqual([`unregistered ${identity}`]);
      const posingAsMints = [...SPEND_TOKEN_DOORS, { door: identity, role: "mints", test: "src/ui/browser/prompt/browserPromptExtractionRunner.test.ts", why: "假装自己铸了" }];
      expect(kinds(judge({ doors: [...doors, before], table: posingAsMints }))).toEqual([`mints-without-mint ${identity}`]);
      const honestGap = [...SPEND_TOKEN_DOORS, { door: identity, role: "known-gap", gap: "走 nomi:tasks:run 的令牌闸却无人铸令牌", owner: "协调另线", why: "修前现状" }];
      expect(judge({ doors: [...doors, before], table: honestGap })).toEqual([]);
    });

    it("(e) 渲染层的门没有「自带令牌」这个角色：想把 nomi:tasks:run 那一端登记成 renderer-one-shot → invalid-row（要么写 mints，要么写明缺口）", () => {
      const door = "write|electron/tasks/taskIpcHandlers.ts|runTask";
      expect(SPEND_TOKEN_DOORS.find((row) => row.door === door)?.role).toBe("free-local");
      const revived = SPEND_TOKEN_DOORS.map((row) => (row.door === door ? { ...row, role: "renderer-one-shot" } : row));
      expect(kinds(judge({ table: revived }))).toEqual([`invalid-row ${door}`]);
    });

    it("把旧路藏进不直接调用 runTask 的共享提交内核仍会报错", () => {
      const hidden = { kind: "write", path: "electron/productionRun/submissionIntent.ts", symbol: "mintSpendGrant" };
      expect(kinds(judge({ mintDoors: [...mintDoors, hidden] }))).toEqual([`unregistered-mint ${hidden.path}`]);
    });

    it.each(MINT_SYMBOLS)("Run 口重新出现 %s 即拒绝双轨", (symbol) => {
      const minted = { kind: "write", path: EXTRACTION_RUN.split("|")[1], symbol };
      expect(kinds(judge({ mintDoors: [...mintDoors, minted] }))).toContain(`dual-admission ${EXTRACTION_RUN}`);
    });
  });
});
