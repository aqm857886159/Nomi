import { expect, it, vi } from "vitest";
import { RUNNINGHUB_QUERY_OP } from "../catalog/runninghub3d";
import { createCatalogGenerationProvider as createProvider } from "./apimartGenerationProvider";
import { acmeCatalog } from "./generationProvider.testFixtures";

// 沿用实际目录声明，地址、响应和连接只用离线夹具。
it("POST 查单按目录交付已受理任务号，只问一次", async () => {
  const state = acmeCatalog();
  state.mappings = state.mappings.map(mapping => mapping.vendorKey === "acme"
    ? { ...mapping, query: RUNNINGHUB_QUERY_OP }
    : mapping);
  const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    Response.json({ taskId: "job-9", status: "processing" }));
  const provider = createProvider({
    vendorKey: "acme", catalogReader: () => state, initialState: state,
    resolveConnection: () => ({ apiKey: "fixture-only" }), fetchImpl,
  });
  await expect(provider.query?.("job-9")).resolves.toMatchObject({ status: "processing" });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const [url, init] = fetchImpl.mock.calls[0]!;
  expect(String(url)).toBe("https://acme.example/query");
  expect(init?.method).toBe("POST");
  expect(new Headers(init?.headers).has("Idempotency-Key")).toBe(false);
  expect(JSON.parse(String(init?.body ?? "null"))).toEqual({ taskId: "job-9" });
});
