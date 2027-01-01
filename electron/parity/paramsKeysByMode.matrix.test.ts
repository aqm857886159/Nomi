import { expect, vi } from "vitest";
import { dreaminaStatus } from "../catalog/dreaminaLoginIpc";
import { testParamsKeysByMode } from "../../tests/parity/paramsKeysByMode.testkit";

// 参数矩阵使用已接入的账号，安装和账号回执来自离线夹具。
vi.mock("../catalog/dreaminaCli", async () => (await import("./parityElectronMock")).dreaminaCliStub());

// 进程渠道会先下载图片再调 CLI。只替换矩阵自己的图片，不能拿公网失败作快照。
vi.mock("../hardenedFetch", async (importOriginal) => {
  const original = await importOriginal<typeof import("../hardenedFetch")>();
  const { readFileSync } = await import("node:fs");
  const bytes = readFileSync(new URL("../providerAdapter/__fixtures__/certification-media/valid.png", import.meta.url));
  return {
    ...original,
    hardenedFetch: (...args: Parameters<typeof original.hardenedFetch>) =>
      args[0].startsWith("https://assets.example.com/ref/img-")
        ? Promise.resolve({ bytes, contentType: "image/png", status: 200, finalUrl: args[0], truncated: false })
        : original.hardenedFetch(...args),
  };
});

expect(await dreaminaStatus()).toMatchObject({ installed: true, loggedIn: true, notMaestroVip: false });
testParamsKeysByMode("other");
