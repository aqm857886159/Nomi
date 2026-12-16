import { createHash } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APIMART_VENDOR_SEED } from "../../catalog/apimartVendor";
import { deriveCredentialBinding } from "../../catalog/credentialBinding";
import type { CatalogState } from "../../catalog/types";
import { userVendorBaseUrl } from "../../catalog/userVendorBase";
import { setProductionRunE2eFixturePackagedState } from "../../shared/productionRunE2eFixtureGate";
import { guardTestNetworkUrl } from "../../testNetworkGuard";
import { codeDeclaredFallbackOrigins, resetVendorBaseFallbackForTests } from "../../vendor/vendorBaseFallback";
import { checkVendorAccountBalance, parseVendorAccountBalance, readVendorAccountBalance } from "./vendorAccountBalance";


const NOW = 1_763_800_000_000;
const TOP_UP = APIMART_VENDOR_SEED.accountBalance.topUpUrl;

function makeCatalog(baseUrlHint: string = APIMART_VENDOR_SEED.baseUrl, enabled = true): CatalogState {
  return {
    version: 1,
    vendors: [
      {
        key: "apimart",
        name: "APIMart",
        baseUrlHint,
        authType: "bearer",
        enabled,
        createdAt: "2026-11-22T00:00:00.000Z",
        updatedAt: "2026-11-22T00:00:00.000Z",
      },
    ],
    models: [],
    mappings: [],
    apiKeysByVendor: {
      apimart: {
        vendorKey: "apimart",
        apiKey: "encrypted",
        enc: "safeStorage",
        enabled: true,
        createdAt: "2026-11-22T00:00:00.000Z",
        updatedAt: "2026-11-22T00:00:00.000Z",
      },
    },
  } as unknown as CatalogState;
}

describe("parseVendorAccountBalance", () => {
  it("parses APIMart remain_credits and remain_balance", () => {
    expect(parseVendorAccountBalance({ success: true, remain_balance: 1.2, remain_credits: 12 }, TOP_UP, NOW)).toEqual({
      remainCredits: 12,
      remainUsd: 1.2,
      unlimited: false,
      topUpUrl: TOP_UP,
      fetchedAt: NOW,
    });
  });

  it("derives remainCredits from remain_balance × 10 when remain_credits is absent", () => {
    expect(parseVendorAccountBalance({ data: { remain_balance: 0.75 } }, TOP_UP, NOW)).toEqual({
      remainCredits: 7.5,
      remainUsd: 0.75,
      unlimited: false,
      topUpUrl: TOP_UP,
      fetchedAt: NOW,
    });
  });

  it("treats APIMart -1 sentinel as unlimited so sending is never blocked", () => {
    expect(parseVendorAccountBalance({ remain_balance: -1 }, TOP_UP, NOW)).toEqual({
      remainCredits: null,
      remainUsd: null,
      unlimited: true,
      topUpUrl: TOP_UP,
      fetchedAt: NOW,
    });
  });

  it("rejects a logical HTTP-200 failure even when its payload carries a balance", () => {
    expect(parseVendorAccountBalance({ code: 401, data: { remain_credits: 12 } }, TOP_UP, NOW)).toBeNull();
    expect(parseVendorAccountBalance({ code: 200, data: { remain_credits: 12 } }, TOP_UP, NOW)?.remainCredits).toBe(12);
  });

  it("returns null on malformed or missing balance payloads", () => {
    expect(parseVendorAccountBalance(null, TOP_UP, NOW)).toBeNull();
    expect(parseVendorAccountBalance({}, TOP_UP, NOW)).toBeNull();
    expect(parseVendorAccountBalance({ remain_balance: -5 }, TOP_UP, NOW)).toBeNull();
  });
});

describe("readVendorAccountBalance", () => {
  it("reads GET /v1/user/balance with Bearer key for official APIMart origin", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ success: true, remain_balance: 0.25, remain_credits: 2.5 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const out = await readVendorAccountBalance(
      { vendorKey: "apimart" },
      { catalog: makeCatalog(), resolveApiKey: () => "sk-test-balance", fetchImpl, now: () => NOW },
    );
    expect(out).toEqual({ remainCredits: 2.5, remainUsd: 0.25, unlimited: false, topUpUrl: TOP_UP, fetchedAt: NOW });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe("https://api.apimart.ai/v1/user/balance");
    expect(init?.method).toBe("GET");
    expect((init?.headers as Record<string, string>)?.Authorization).toBe("Bearer sk-test-balance");
  });

  it("returns only the account snapshot to send-side readers", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) => String(url).endsWith("/v1/user/balance")
      ? Response.json({ remain_balance: 3 }) : Response.json({ remain_balance: -1 }));
    const balance = await readVendorAccountBalance({ vendorKey: "apimart" }, {
      catalog: makeCatalog(), resolveApiKey: () => "sk-fixture", fetchImpl,
    });
    expect(balance).toMatchObject({ remainCredits: 30, remainUsd: 3, unlimited: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("refuses custom relay origins and missing keys with 0 outbound calls", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await readVendorAccountBalance(
      { vendorKey: "apimart" },
      { catalog: makeCatalog("https://relay.example.test"), resolveApiKey: () => "sk-test", fetchImpl },
    )).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();

    expect(await readVendorAccountBalance(
      { vendorKey: "apimart" },
      { catalog: makeCatalog(), resolveApiKey: () => "", fetchImpl },
    )).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns null on HTTP 401/500 or network error so sending falls back cleanly", async () => {
    const errFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response("unauthorized", { status: 401 }));
    expect(await readVendorAccountBalance(
      { vendorKey: "apimart" },
      { catalog: makeCatalog(), resolveApiKey: () => "sk-test", fetchImpl: errFetch },
    )).toBeNull();

    const failFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error("ECONNREFUSED"));
    expect(await readVendorAccountBalance(
      { vendorKey: "apimart" },
      { catalog: makeCatalog(), resolveApiKey: () => "sk-test", fetchImpl: failFetch },
    )).toBeNull();
  });
});

describe("onboarding balance diagnostics", () => {
  const options = { catalog: makeCatalog(undefined, false), candidateKey: "sk-fixture" };
  const request = { vendorKey: "apimart" };
  const fixtureKeyId = createHash("sha256").update(options.candidateKey).digest("hex");
  function endpoints(account: () => Response, key: () => Response) {
    return vi.fn<typeof fetch>(async (input, init) => {
      expect(init).toMatchObject({ method: "GET", redirect: "error", headers: { Authorization: "Bearer sk-fixture" } });
      const url = new URL(String(input));
      expect(url.origin).toBe(APIMART_VENDOR_SEED.baseUrl);
      if (url.pathname === "/v1/user/balance") return account();
      expect(url.pathname).toBe("/v1/balance");
      return key();
    });
  }
  it("identifies the checked Key used for both requests on candidate and saved-key checks", async () => {
    const catalog = makeCatalog();
    let savedKey = "sk-original-1234";
    const resolveApiKey = vi.fn(() => savedKey);
    const check = async (candidateKey?: string) => {
      const expectedKey = (candidateKey ?? savedKey).trim();
      const fetchImpl = vi.fn<typeof fetch>(async (url) => String(url).endsWith("/v1/user/balance")
        ? Response.json({ remain_credits: 52.3 }) : new Response(null, { status: 503 }));
      const result = await checkVendorAccountBalance(request, { catalog, candidateKey, resolveApiKey, fetchImpl });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      for (const [, init] of fetchImpl.mock.calls) {
        expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${expectedKey}`);
      }
      expect(result).toEqual({
        status: "received", checkedKeyId: createHash("sha256").update(expectedKey).digest("hex"),
        accountBalance: { remainCredits: 52.3, reportedBalance: null, unlimited: false }, keyQuota: null,
      });
    };
    await check("sk-candidate-1234");
    expect(resolveApiKey).not.toHaveBeenCalled();
    await check();
    savedKey = "  sk-candidate-1234  ";
    await check();
    expect(resolveApiKey).toHaveBeenCalledTimes(2);
  });
  it.each([
    { funds: 0, quota: { unlimited_quota: true }, limit: null, unlimited: true },
    { funds: 52.3, quota: { remain_balance: 0 }, limit: 0, unlimited: false },
    { funds: 0, quota: { remain_credits: 0, unlimited_quota: true }, limit: null, unlimited: true },
    { funds: 52.3, quota: { remain_balance: -1 }, limit: null, unlimited: true },
    { funds: 7, quota: { remain_credits: 11 }, limit: 11, unlimited: false },
  ])("keeps account $funds independent of key $quota", async ({ funds, quota, limit, unlimited }) => {
    const fetchImpl = endpoints(() => Response.json({ remain_credits: funds }), () => Response.json(quota));
    expect(await checkVendorAccountBalance(request, { ...options, fetchImpl })).toMatchObject({
      status: "received", accountBalance: { remainCredits: funds }, keyQuota: { remainCredits: limit, unlimited },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  const offline = () => { throw new TypeError("offline"); };
  it.each([
    ...[401, 403, 404, 500].map((status) => () => new Response(null, { status })),
    () => Response.json({}), () => Response.json({ remain_balance: -1 }), () => Response.json({ success: false, remain_balance: 0 }), () => new Response("html"), offline,
  ])("keeps unreadable account funds unknown even with an empty key", async (account) => {
    const fetchImpl = endpoints(account, () => Response.json({ remain_credits: 0 }));
    expect(await checkVendorAccountBalance(request, { ...options, fetchImpl })).toMatchObject({
      status: "received", accountBalance: null, keyQuota: { remainCredits: 0 },
    });
  });
  it("keeps an unlabeled amount separate from reported credits", async () => {
    const fetchImpl = endpoints(() => Response.json({ remain_balance: 0.75 }), () => Response.json({ remain_credits: 7 }));
    const result = await checkVendorAccountBalance(request, { ...options, fetchImpl });
    expect(result).toMatchObject({
      status: "received", accountBalance: { remainCredits: null, reportedBalance: 0.75 },
      keyQuota: { remainCredits: 7, reportedBalance: null },
    });
  });
  it.each([401, 403])("reports an explicit key refusal (HTTP %s)", async (status) => {
    const fetchImpl = endpoints(() => Response.json({ remain_credits: 12 }), () => new Response(null, { status }));
    expect(await checkVendorAccountBalance(request, { ...options, fetchImpl })).toEqual({ status: "invalid", checkedKeyId: fixtureKeyId });
  });
  it("reports offline only if neither endpoint responds", async () => {
    const read = (account: () => Response) => checkVendorAccountBalance(request, { ...options, fetchImpl: endpoints(account, offline) });
    expect(await read(offline)).toEqual({ status: "offline", checkedKeyId: fixtureKeyId });
    expect(await read(() => Response.json({ remain_balance: 1 }))).toMatchObject({
      status: "received", accountBalance: { reportedBalance: 1 }, keyQuota: null,
    });
  });

  describe("single-target authorization and isolated test transport under E2E switches", () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      setProductionRunE2eFixturePackagedState(undefined);
      resetVendorBaseFallbackForTests();
    });

    function stubAllFixtureSwitches(opts: {
      e2e: string;
      productionFixture: string;
      packagedFixture: string;
      fixtureBaseUrl: string;
      networkGuard?: string;
      redirects?: string;
    }) {
      vi.stubEnv("NOMI_E2E", opts.e2e);
      vi.stubEnv("NOMI_E2E_PRODUCTION_FIXTURE", opts.productionFixture);
      vi.stubEnv("NOMI_E2E_PACKAGED_FIXTURE", opts.packagedFixture);
      vi.stubEnv("NOMI_E2E_FIXTURE_BASE_URL", opts.fixtureBaseUrl);
      vi.stubEnv("NOMI_E2E_FIXTURE_VENDOR", "apimart");
      vi.stubEnv("NOMI_TEST_NETWORK_GUARD", opts.networkGuard ?? "0");
      vi.stubEnv("NOMI_TEST_NETWORK_REDIRECTS", opts.redirects ?? "");
      vi.stubEnv("NOMI_TEST_NETWORK_FIXTURE_ORIGINS", "");
      vi.stubEnv("NOMI_WALK_ALLOW_ORIGINS", "");
    }

    it("authorizes and fetches only the official target URL via appFetch redirects while rejecting loopback or relay baseUrlHints in both dev and packaged modes", async () => {
      const seenAuth: Array<{ path: string; auth: string }> = [];
      const server = http.createServer((req, res) => {
        const path = req.url ?? "/";
        seenAuth.push({ path, auth: String(req.headers.authorization ?? "") });
        if (path === "/v1/user/balance") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ success: true, remain_credits: 52.3 }));
          return;
        }
        if (path === "/v1/balance") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ success: true, remain_balance: -1 }));
          return;
        }
        res.writeHead(404).end();
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const loopbackOrigin = `http://127.0.0.1:${port}`;
      const redirects = JSON.stringify(
        codeDeclaredFallbackOrigins("apimart").map((from) => ({ from, to: loopbackOrigin })),
      );
      const { appFetch: realAppFetch } = await vi.importActual<typeof import("../../appFetch")>("../../appFetch");

      try {
        // 1. Even when all three E2E fixture switches are enabled (unpackaged and packaged),
        //    userVendorBaseUrl switches to loopbackOrigin, yet balanceReader keeps a single official target URL
        //    and routes to loopback strictly through appFetch's isolated test network redirect.
        for (const [isPackaged, packagedFlag] of [[false, "0"], [true, "1"]] as const) {
          setProductionRunE2eFixturePackagedState(isPackaged);
          stubAllFixtureSwitches({
            e2e: "1",
            productionFixture: "1",
            packagedFixture: packagedFlag,
            fixtureBaseUrl: loopbackOrigin,
            networkGuard: "1",
            redirects,
          });
          const catalog = makeCatalog();
          expect(userVendorBaseUrl(catalog.vendors[0])).toBe(loopbackOrigin);

          const inspectedTargets: string[] = [];
          const transportFetch: typeof fetch = (input, init) => {
            inspectedTargets.push(String(input));
            return realAppFetch(input, init);
          };

          const checkResult = await checkVendorAccountBalance(request, {
            catalog: makeCatalog(undefined, false),
            candidateKey: "sk-e2e-candidate",
            fetchImpl: transportFetch,
          });
          expect(checkResult).toEqual({
            status: "received",
            checkedKeyId: createHash("sha256").update("sk-e2e-candidate").digest("hex"),
            accountBalance: { remainCredits: 52.3, reportedBalance: null, unlimited: false },
            keyQuota: { remainCredits: null, reportedBalance: null, unlimited: true },
          });
          expect(inspectedTargets.sort()).toEqual([
            "https://api.apimart.ai/v1/balance",
            "https://api.apimart.ai/v1/user/balance",
          ]);

          catalog.vendors[0]!.credentialBinding = deriveCredentialBinding(catalog.vendors[0]!, "2026-12-05T00:00:00.000Z");
          const snapshot = await readVendorAccountBalance(request, {
            catalog,
            resolveApiKey: () => "sk-e2e-saved",
            fetchImpl: transportFetch,
            now: () => NOW,
          });
          expect(snapshot).toEqual({
            remainCredits: 52.3,
            remainUsd: null,
            unlimited: false,
            topUpUrl: TOP_UP,
            fetchedAt: NOW,
          });
        }
        expect(seenAuth).toHaveLength(6);
        expect(seenAuth.every((row) => row.auth.startsWith("Bearer sk-e2e-"))).toBe(true);

        // 2a. Turning off ONLY NOMI_E2E_PACKAGED_FIXTURE="0" on isPackaged=true (while keeping
        //     NOMI_TEST_NETWORK_GUARD="1" and NOMI_TEST_NETWORK_REDIRECTS active):
        //     productionRunE2eFixtureGate refuses loopback for userVendorBaseUrl (stays official),
        //     while appFetch/guardTestNetworkUrl still redirects official balance GETs to loopbackOrigin.
        setProductionRunE2eFixturePackagedState(true);
        stubAllFixtureSwitches({
          e2e: "1",
          productionFixture: "1",
          packagedFixture: "0",
          fixtureBaseUrl: loopbackOrigin,
          networkGuard: "1",
          redirects,
        });
        const packagedGuardedCatalog = makeCatalog();
        packagedGuardedCatalog.vendors[0]!.credentialBinding = deriveCredentialBinding(packagedGuardedCatalog.vendors[0]!, "2026-12-05T00:00:00.000Z");
        expect(userVendorBaseUrl(packagedGuardedCatalog.vendors[0])).toBe("https://api.apimart.ai");
        const packagedGuardedSnapshot = await readVendorAccountBalance(request, {
          catalog: packagedGuardedCatalog,
          resolveApiKey: () => "sk-e2e-packaged-redirect",
          fetchImpl: (input, init) => realAppFetch(input, init),
          now: () => NOW,
        });
        expect(packagedGuardedSnapshot?.remainCredits).toBe(52.3);
        expect(seenAuth).toHaveLength(7);
        expect(seenAuth.at(-1)?.auth).toBe("Bearer sk-e2e-packaged-redirect");

        // 2b. Turning off ONLY NOMI_TEST_NETWORK_GUARD="0" (even with redirects and all 3 E2E flags "1"):
        //     guardTestNetworkUrl leaves the official target unredirected, so loopback server receives 0 new hits.
        stubAllFixtureSwitches({
          e2e: "1",
          productionFixture: "1",
          packagedFixture: "1",
          fixtureBaseUrl: loopbackOrigin,
          networkGuard: "0",
          redirects,
        });
        expect(guardTestNetworkUrl("https://api.apimart.ai/v1/user/balance")).toBe("https://api.apimart.ai/v1/user/balance");
        expect(seenAuth).toHaveLength(7);

        // 3. Direct loopback baseUrlHint, custom relay baseUrlHint, and credentialBinding tampering
        //    must ALWAYS fail closed with 0 outbound calls even when all three E2E switches are "1".
        stubAllFixtureSwitches({
          e2e: "1",
          productionFixture: "1",
          packagedFixture: "1",
          fixtureBaseUrl: loopbackOrigin,
          networkGuard: "1",
          redirects,
        });
        const blockedFetch = vi.fn<typeof fetch>();
        expect(await checkVendorAccountBalance(request, {
          catalog: makeCatalog(loopbackOrigin, false),
          candidateKey: "sk-loopback-hint",
          fetchImpl: blockedFetch,
        })).toEqual({ status: "unavailable" });
        expect(await readVendorAccountBalance(request, {
          catalog: makeCatalog("https://relay.example.test"),
          resolveApiKey: () => "sk-relay",
          fetchImpl: blockedFetch,
        })).toBeNull();

        const tamperedOriginCatalog = makeCatalog("https://relay.example.test");
        tamperedOriginCatalog.vendors[0]!.credentialBinding = deriveCredentialBinding(makeCatalog().vendors[0]!, "2026-12-05T00:00:00.000Z");
        expect(await readVendorAccountBalance(request, {
          catalog: tamperedOriginCatalog,
          resolveApiKey: () => "sk-tampered-origin",
          fetchImpl: blockedFetch,
        })).toBeNull();

        const tamperedAuthCatalog = makeCatalog();
        tamperedAuthCatalog.vendors[0]!.credentialBinding = deriveCredentialBinding(tamperedAuthCatalog.vendors[0]!, "2026-12-05T00:00:00.000Z");
        tamperedAuthCatalog.vendors[0]!.authType = "x-api-key";
        tamperedAuthCatalog.vendors[0]!.authHeader = "X-Key";
        expect(await readVendorAccountBalance(request, {
          catalog: tamperedAuthCatalog,
          resolveApiKey: () => "sk-tampered-auth",
          fetchImpl: blockedFetch,
        })).toBeNull();
        expect(blockedFetch).not.toHaveBeenCalled();
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
});

describe("balances reported directly in credits", () => {
  it("preserves zero and separate lecture credits without converting to USD", () => {
    expect(parseVendorAccountBalance({ balance: 0, lecture_balance: 3 }, TOP_UP, NOW))
      .toMatchObject({ remainCredits: 0, remainUsd: null, lectureBalance: 3, unlimited: false });
    for (const balance of [-1, NaN, Infinity]) expect(parseVendorAccountBalance({ balance }, TOP_UP)).toBeNull();
  });
});

describe("single-endpoint accounts", () => {
  function fixture() {
    const catalog = makeCatalog("https://metaso.cn");
    const vendorKey = "metaso";
    catalog.vendors[0].key = vendorKey;
    const resolveApiKey = () => "metaso-loopback-test-key";
    return { catalog, resolveApiKey, payload: { vendorKey } };
  }

  it("coalesces checks and send reads, serializes 429 retries and skips key quota", async () => {
    const { catalog, payload, resolveApiKey } = fixture();
    const waits: number[] = [];
    let active = 0;
    let peak = 0;
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return waits.length < 3 ? new Response(null, { status: 429 }) : Response.json({ balance: 0, lecture_balance: 2 });
    });
    const options = { catalog, fetchImpl, resolveApiKey, waitMs: async (ms: number) => { waits.push(ms); } };
    const [check, account] = await Promise.all([
      checkVendorAccountBalance(payload, options), readVendorAccountBalance(payload, options),
      checkVendorAccountBalance(payload, { ...options, candidateKey: resolveApiKey() }),
    ]);
    expect(peak).toBe(1);
    expect(waits).toEqual([2000, 4000, 8000]);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    for (const [url] of fetchImpl.mock.calls) expect(url).toBe("https://metaso.cn/api/minimax/v2/credits/balance");
    expect(check).toMatchObject({ status: "received", accountBalance: { remainCredits: 0, lectureBalance: 2 }, keyQuota: null });
    expect(account).toMatchObject({ remainCredits: 0, lectureBalance: 2, remainUsd: null });
  });

  it("stops after four attempts and isolates credential changes", async () => {
    const { catalog, payload, resolveApiKey } = fixture();
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 429 }));
    const options = { catalog, fetchImpl, resolveApiKey, waitMs: async () => {} };
    expect(await readVendorAccountBalance(payload, options)).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    fetchImpl.mockResolvedValueOnce(Response.json({ balance: 7 })).mockResolvedValueOnce(new Response(null, { status: 401 }));
    const [valid, invalid] = await Promise.all([checkVendorAccountBalance(payload, options),
      checkVendorAccountBalance(payload, { ...options, candidateKey: "other-test-key" })]);
    expect(valid).toMatchObject({ accountBalance: { remainCredits: 7 } });
    expect(invalid.status).toBe("invalid");
  });
});
