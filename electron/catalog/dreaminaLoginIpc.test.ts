import { beforeEach, describe, expect, it, vi } from "vitest";

const runDreaminaCli = vi.fn();
const isDreaminaInstalled = vi.fn(() => true);
const resolveDreaminaBin = vi.fn(() => "/tmp/dreamina");

vi.mock("./dreaminaCli", () => ({
  runDreaminaCli: (...args: unknown[]) => runDreaminaCli(...args),
  isDreaminaInstalled: () => isDreaminaInstalled(),
  resolveDreaminaBin: () => resolveDreaminaBin(),
}));

import { dreaminaLoginPoll, dreaminaLoginStart, dreaminaLogout, dreaminaStatus, getDreaminaConnectionGeneration, invalidateDreaminaConnection, isDreaminaConnected, onDreaminaConnectionChange } from "./dreaminaLoginIpc";
import { assertModelConnection, createCatalogAvailability } from "./catalogModelAvailability";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { derivePublishedExecution, rowServesMode } from "../shared/modelPublication";

const dreaminaVendor = { key: "dreamina", name: "Dreamina", enabled: true, createdAt: "2026-06-24", updatedAt: "2026-06-24" };

describe("dreaminaLoginIpc", () => {
  beforeEach(() => {
    runDreaminaCli.mockReset();
    isDreaminaInstalled.mockReturnValue(true);
    resolveDreaminaBin.mockReturnValue("/tmp/dreamina");
    onDreaminaConnectionChange(vi.fn());
    invalidateDreaminaConnection(getDreaminaConnectionGeneration());
  });

  it("刚接入还没确认过账号，失败或不完整的检查不能要求重登", async () => {
    runDreaminaCli.mockResolvedValueOnce({ code: 0, stdout: "OAuth 登录成功", stderr: "" });
    await dreaminaLoginPoll("test-device");
    runDreaminaCli.mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce({ code: 0, stdout: "{}", stderr: "" });
    for (let i = 0; i < 2; i++) {
      expect(await dreaminaStatus()).toMatchObject({ installed: true, loggedIn: null });
      expect(isDreaminaConnected()).toBeUndefined();
    }
  });

  it("刚装好工具后查询超时，保留不可发的结论，详情进入重试而非安装", async () => {
    isDreaminaInstalled.mockReturnValueOnce(false);
    expect(await dreaminaStatus()).toMatchObject({ installed: false, loggedIn: false });
    runDreaminaCli.mockRejectedValueOnce(new Error("timeout"));
    expect(await dreaminaStatus()).toMatchObject({ installed: true, loggedIn: null });
    expect(isDreaminaConnected()).toBeUndefined();
  });

  it("旧目录中开着的即梦，未登录时图片和视频都不能入选", async () => {
    const { state } = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-06-24T00:00:00.000Z");
    const legacy = { ...state, vendors: state.vendors.map(v => v.key === "dreamina" ? { ...v, enabled: true } : v) };
    const visible = () => {
      const catalog = createCatalogAvailability(legacy);
      return legacy.models.filter(m => m.vendorKey === "dreamina" && rowServesMode({
        ...derivePublishedExecution(m, { mappings: legacy.mappings }), availability: catalog.of(m),
      }, m.kind === "video" ? "text_to_video" : "text_to_image")).map(m => m.modelKey);
    };
    runDreaminaCli.mockResolvedValue({ code: 1, stdout: "", stderr: "please login" });
    expect((await dreaminaStatus()).loggedIn).toBe(false);
    expect(visible()).toEqual([]);
    runDreaminaCli.mockResolvedValue({ code: 0, stdout: JSON.stringify({ total_credit: 80, user_id: 7 }), stderr: "" });
    expect((await dreaminaStatus()).loggedIn).toBe(true);
    expect(visible()).toEqual(expect.arrayContaining(["dreamina-image", "dreamina-seedance-2.0"]));
    const changed = vi.fn();
    onDreaminaConnectionChange(changed);
    runDreaminaCli.mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce({ code: 0, stdout: "", stderr: "authsdk: refresh failed: protocol transport: do request" });
    for (let i = 0; i < 2; i++) {
      expect(await dreaminaStatus()).toMatchObject({ installed: true, loggedIn: null });
      expect(isDreaminaConnected()).toBeUndefined();
    }
    expect(visible()).toEqual([]);
    expect(() => assertModelConnection(dreaminaVendor)).toThrow();
    expect(changed).toHaveBeenCalledTimes(1);
    // CLI v1.4.17 实测原文。不能只认英文的 please login。
    runDreaminaCli.mockResolvedValueOnce({ code: 1, stdout: "未检测到有效登录态，请先执行 dreamina login", stderr: "" });
    expect((await dreaminaStatus()).loggedIn).toBe(false);
    expect(visible()).toEqual([]);
    expect(() => assertModelConnection(dreaminaVendor)).toThrow();
    expect(changed).toHaveBeenCalledTimes(2);
    await dreaminaLogout();
    expect(visible()).toEqual([]);
  });

  it("扫码成功立即撤掉旧确认，迟到的旧查询跟随正在校验的新账号", async () => {
    const ready = { code: 0, stdout: '{"user_id":7}', stderr: "" };
    runDreaminaCli.mockResolvedValueOnce(ready);
    await dreaminaStatus();
    const changed = vi.fn();
    onDreaminaConnectionChange(changed);
    let oldReply!: (value: unknown) => void;
    let newReply!: (value: unknown) => void;
    runDreaminaCli.mockImplementationOnce(() => new Promise(resolve => { oldReply = resolve; }))
      .mockResolvedValueOnce({ code: 0, stdout: "OAuth 登录成功", stderr: "" })
      .mockImplementationOnce(() => new Promise(resolve => { newReply = resolve; }));
    const oldCheck = dreaminaStatus();
    expect((await dreaminaLoginPoll("fixture-device")).status).toBe("success");
    expect(isDreaminaConnected()).toBeUndefined();
    expect(changed).toHaveBeenCalledTimes(1);
    const newCheck = dreaminaStatus();
    oldReply({ code: 1, stdout: "", stderr: "please login" });
    newReply(ready);
    expect(await oldCheck).toMatchObject({ loggedIn: true });
    expect(await newCheck).toMatchObject({ loggedIn: true });
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("登录检查合并执行，退出后才到的成功回执不能恢复旧渠道", async () => {
    const changed = vi.fn();
    onDreaminaConnectionChange(changed);
    const result = { code: 0, stdout: JSON.stringify({ total_credit: 80, user_id: 7 }), stderr: "" };
    runDreaminaCli.mockResolvedValue(result);
    await dreaminaStatus();
    expect(changed).toHaveBeenCalledTimes(1);
    let finish!: () => void;
    let checkSignal!: AbortSignal;
    runDreaminaCli.mockImplementationOnce((_args, options) => new Promise(resolve => {
      finish = () => resolve(result);
      checkSignal = options.signal;
    }));
    const stale = dreaminaStatus();
    expect(dreaminaStatus()).toBe(stale);
    expect(runDreaminaCli).toHaveBeenCalledTimes(2);
    const logout = dreaminaLogout();
    expect(checkSignal.aborted).toBe(true);
    expect(runDreaminaCli).toHaveBeenCalledTimes(2);
    finish();
    await logout;
    expect((await stale).loggedIn).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(() => assertModelConnection(dreaminaVendor)).toThrow(expect.objectContaining({ refusalCode: "model-config" }));
    expect(() => assertModelConnection({ ...dreaminaVendor, key: "other" })).not.toThrow();
  });

  it("退出先撤销扫码进程，旧进程结束后才清本地状态", async () => {
    let reply!: (value: unknown) => void;
    let pollSignal!: AbortSignal;
    runDreaminaCli.mockImplementationOnce((_args, options) => new Promise(resolve => {
      reply = resolve;
      pollSignal = options.signal;
    })).mockResolvedValueOnce({ code: 0, stdout: "", stderr: "" });
    const poll = dreaminaLoginPoll("old-device");
    const logout = dreaminaLogout();
    expect(pollSignal.aborted).toBe(true);
    expect(isDreaminaConnected()).toBe(false);
    expect(runDreaminaCli).toHaveBeenCalledTimes(1);
    const check = dreaminaStatus();
    expect((await dreaminaLoginPoll("late-device")).status).toBe("error");
    reply({ code: 0, stdout: "OAuth 登录成功", stderr: "" });
    expect((await poll).status).toBe("error");
    await logout;
    expect(await check).toMatchObject({ loggedIn: false });
    expect(runDreaminaCli).toHaveBeenLastCalledWith(["logout"], expect.anything());
  });

  it("正常会员名不等于未获权限，明确拒绝与未安装都不让发", async () => {
    const stdout = JSON.stringify({ user_id: 7, total_credit: 0, vip_level: "maestro vip" });
    runDreaminaCli.mockResolvedValue({ code: 0, stdout, stderr: "" });
    expect(await dreaminaStatus()).toMatchObject({ loggedIn: true, notMaestroVip: false });
    expect(isDreaminaConnected()).toBe(true);
    runDreaminaCli.mockResolvedValue({ code: 1, stdout, stderr: "current account is not maestro vip" });
    expect(await dreaminaStatus()).toMatchObject({ loggedIn: true, notMaestroVip: true });
    expect(isDreaminaConnected()).toBe(false);
    isDreaminaInstalled.mockReturnValue(false);
    expect(await dreaminaStatus()).toMatchObject({ installed: false, loggedIn: false });
    expect(runDreaminaCli).toHaveBeenCalledTimes(2);
  });

  it("loginStart 返回设备码登录材料", async () => {
    runDreaminaCli.mockResolvedValue({
      code: 0,
      stdout: [
        "verification_uri: https://jimeng.jianying.com/ai-tool/cli-auth",
        "user_code: abc123",
        "device_code: dev456",
        "expires_at: 2026-07-05T12:00:00+08:00",
      ].join("\n"),
      stderr: "",
    });

    await expect(dreaminaLoginStart()).resolves.toMatchObject({
      verificationUri: "https://jimeng.jianying.com/ai-tool/cli-auth",
      userCode: "abc123",
      deviceCode: "dev456",
    });
  });

  it("loginStart 遇到已复用登录态时给可理解提示", async () => {
    runDreaminaCli.mockResolvedValue({
      code: 0,
      stdout: "已复用当前本地 OAuth 登录态",
      stderr: "",
    });

    await expect(dreaminaLoginStart()).rejects.toThrow(/复用.*登录态|无需重新扫码/);
  });
});
