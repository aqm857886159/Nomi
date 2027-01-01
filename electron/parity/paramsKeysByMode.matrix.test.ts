import { expect, vi } from "vitest";
import { dreaminaStatus } from "../catalog/dreaminaLoginIpc";
import { testParamsKeysByMode } from "../../tests/parity/paramsKeysByMode.testkit";

// 参数矩阵使用已接入的账号，安装和账号回执来自离线夹具。
vi.mock("../catalog/dreaminaCli", async () => (await import("./parityElectronMock")).dreaminaCliStub());

vi.mock("../hardenedFetch", async () => (await import("./parityElectronMock")).parityImageFetchStub("https://assets.example.com/ref/img-"));

expect(await dreaminaStatus()).toMatchObject({ installed: true, loggedIn: true, notMaestroVip: false });
testParamsKeysByMode("other");
