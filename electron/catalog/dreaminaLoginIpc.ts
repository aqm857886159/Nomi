// 即梦 dreamina CLI 的登录/账户/安装 IPC 处理器（主进程侧）。
// 设备码 OAuth：login-start 拿设备码材料（前端显二维码/验证码）→ 用户扫码 → login-poll 续查到登录态。
// 解析全走 dreaminaCodec 纯函数（可单测）；spawn 走 dreaminaCli（统一 PATH 兜底 + 超时）。
import { spawn } from "node:child_process";
import { resolveDreaminaBin, isDreaminaInstalled, runDreaminaCli } from "./dreaminaCli";
import { parseDeviceFlow, parseAccountStatus, isLoginExpired, isNotMaestroVip, isReusingLogin, type DreaminaDeviceFlow } from "./dreaminaCodec";
import { desktopT } from "../desktopStrings";

import { dreaminaConnectionUsable, type CatalogConnectionStatus, type DreaminaStatus } from "../shared/contracts/modelAccessCapabilities";

// 仅保留上次确认的安装、登录和会员权限，不缓存积分或会员名称。
let confirmed: DreaminaStatus | undefined;
let onChange: (() => void) | undefined;
let pending: { result: Promise<DreaminaStatus>; read: Promise<DreaminaStatus>; controller: AbortController } | undefined;
let loggingOut: Promise<DreaminaStatus> | undefined;
let generation = 0;
let activePoll: { code: string; controller: AbortController; result: Promise<DreaminaLoginPoll> } | undefined;

export function onDreaminaConnectionChange(listener: () => void): void {
  onChange = listener;
}

export function isDreaminaConnected(): boolean | undefined {
  // 未装时在列目录的当下就能确定，首屏不必等焦点事件。
  if (!confirmed && !isDreaminaInstalled()) confirmed = disconnected(false);
  return dreaminaConnectionUsable(confirmed);
}

export function readDreaminaConnection(): CatalogConnectionStatus {
  const ready = dreaminaConnectionUsable(confirmed);
  if (ready !== undefined) return ready ? "ready" : "unreachable";
  return pending && !confirmed ? "checking" : "unknown";
}

function rememberStatus(status: DreaminaStatus, notify = false): void {
  const changed = dreaminaConnectionUsable(confirmed) !== dreaminaConnectionUsable(status);
  confirmed = { ...status, totalCredit: null, vipLevel: "" };
  if (changed || notify) onChange?.();
}

export function getDreaminaConnectionGeneration(): number {
  return generation;
}

function replaceConnection(status: DreaminaStatus, notify = false): void {
  generation += 1;
  const previous = pending;
  pending = undefined;
  previous?.controller.abort();
  rememberStatus(status, notify);
}

/** 只有派发时仍在使用的账号可以被该派发的拒绝回执作废。 */
export function invalidateDreaminaConnection(expectedGeneration: number, installed = true): void {
  if (expectedGeneration !== generation || loggingOut) return;
  replaceConnection(disconnected(installed));
}

/** 设置和窗口回前台共用一次检查。登录切换后，之前发出的查询不得恢复旧连接。 */
export function dreaminaStatus(): Promise<DreaminaStatus> {
  if (loggingOut) return loggingOut;
  if (pending) return pending.result;
  const controller = new AbortController();
  const read = readDreaminaStatus(controller.signal);
  const check: Promise<DreaminaStatus> = read.then(status => {
    if (pending?.result !== check) return loggingOut ?? pending?.result ?? confirmed ?? unverifiedStatus();
    const wasChecking = !confirmed;
    pending = undefined;
    if (dreaminaConnectionUsable(confirmed) === true && dreaminaConnectionUsable(status) !== true) generation += 1;
    rememberStatus(status, wasChecking);
    return status;
  }).finally(() => {
    if (pending?.result === check) pending = undefined;
  });
  pending = { result: check, read, controller };
  if (!confirmed) onChange?.();
  return check;
}

function disconnected(installed: boolean): DreaminaStatus {
  return { installed, loggedIn: false, totalCredit: null, vipLevel: "", notMaestroVip: false };
}

function unverifiedStatus(): DreaminaStatus {
  return { ...disconnected(true), loggedIn: null };
}

/** 检测安装 + 登录态 + 积分。user_credit 不耗积分。 */
async function readDreaminaStatus(signal: AbortSignal): Promise<DreaminaStatus> {
  if (!isDreaminaInstalled()) return disconnected(false);
  const ran = await runDreaminaCli(["user_credit"], { timeoutMs: 20_000, retries: 0, signal }).catch(() => null);
  if (!ran) return unverifiedStatus();
  const status = parseAccountStatus(ran.stdout, ran.stderr);
  const diagnostic = status.loggedIn && ran.code === 0 ? ran.stderr : [ran.stdout, ran.stderr].join("\n");
  if (isLoginExpired(diagnostic)) return disconnected(true);
  const notMaestroVip = isNotMaestroVip(diagnostic);
  if (!notMaestroVip && (!status.loggedIn || ran.code !== 0)) return unverifiedStatus();
  return {
    installed: true,
    loggedIn: status.loggedIn,
    totalCredit: status.totalCredit,
    vipLevel: status.vipLevel,
    notMaestroVip,
  };
}

/** 发起设备码登录，返回 verification_uri/user_code/device_code 供前端显二维码。 */
export async function dreaminaLoginStart(): Promise<DreaminaDeviceFlow> {
  const ran = await runDreaminaCli(["login", "--headless"], { timeoutMs: 30_000 });
  const text = `${ran.stdout}\n${ran.stderr}`;
  if (isReusingLogin(text)) {
    throw new Error(desktopT("dreamina.reusedLogin"));
  }
  const flow = parseDeviceFlow(text);
  if (!flow) throw new Error(desktopT("dreamina.loginStartFailed", { message: (ran.stderr || ran.stdout || "").slice(0, 300) }));
  return flow;
}

export type DreaminaLoginPoll = { status: "success" | "pending" | "error"; message: string };

/**
 * 轮询设备码授权结果。注意：dreamina 登录成功但账号非 maestro vip 时会以非 0 退出码 + 「not maestro vip」
 * 收尾——所以**登录成功**靠 stdout 文本判定（含「登录成功」/「OAuth 登录成功」），不靠退出码。
 */
export async function dreaminaLoginPoll(deviceCode: string): Promise<DreaminaLoginPoll> {
  const code = String(deviceCode || "").trim();
  if (!code) return { status: "error", message: desktopT("dreamina.missingDeviceCode") };
  if (loggingOut) return cancelledPoll();
  const previous = activePoll;
  if (previous?.code === code) return previous.result;
  const controller = new AbortController();
  const result = (async () => {
    if (previous) {
      previous.controller.abort();
      await previous.result;
    }
    if (controller.signal.aborted) return cancelledPoll();
    return pollDreaminaLogin(code, controller.signal);
  })().finally(() => {
    if (activePoll?.controller === controller) activePoll = undefined;
  });
  activePoll = { code, controller, result };
  return result;
}

function cancelledPoll(): DreaminaLoginPoll {
  return { status: "error", message: desktopT("dreamina.loginFailed") };
}

async function pollDreaminaLogin(code: string, signal: AbortSignal): Promise<DreaminaLoginPoll> {
  const ran = await runDreaminaCli(["login", "checklogin", `--device_code=${code}`, "--poll=60"], { timeoutMs: 75_000, retries: 0, signal }).catch(
    (e: unknown) => ({ code: -1, stdout: "", stderr: e instanceof Error ? e.message : String(e) }),
  );
  if (signal.aborted) return cancelledPoll();
  const text = `${ran.stdout}\n${ran.stderr}`;
  if (/登录成功|oauth\s*登录成功|login\s*success/i.test(text)) {
    replaceConnection(unverifiedStatus(), true);
    return { status: "success", message: desktopT("dreamina.loginSuccess") };
  }
  if (/超时|timeout|等待登录/i.test(text)) return { status: "pending", message: desktopT("dreamina.waiting") };
  return { status: "error", message: (ran.stderr || ran.stdout || desktopT("dreamina.loginFailed")).slice(0, 300) };
}

/** 退出登录（仅清本地 OAuth 态，不删任务记录）。 */
export async function dreaminaLogout(): Promise<{ ok: boolean }> {
  if (loggingOut) {
    await loggingOut;
    return { ok: true };
  }
  const previous = activePoll;
  const status = disconnected(true);
  const logout = Promise.all([previous?.result, pending?.read])
    .then(() => runDreaminaCli(["logout"], { timeoutMs: 15_000 }))
    .catch(() => null).then(() => status);
  loggingOut = logout;
  replaceConnection(status);
  previous?.controller.abort();
  await logout;
  if (loggingOut === logout) loggingOut = undefined;
  return { ok: true };
}

export type DreaminaInstallResult = { ok: boolean; message: string };

/**
 * 一键安装官方 dreamina CLI（用户在卡里点按钮触发）。跑官方 curl 安装脚本。
 * 官方源 jimeng.jianying.com，用户主动发起；不 bundle（跟官方更新走）。
 */
export function dreaminaInstall(): Promise<DreaminaInstallResult> {
  if (isDreaminaInstalled()) return Promise.resolve({ ok: true, message: desktopT("dreamina.installed") });
  if (process.platform === "win32") {
    return Promise.resolve({ ok: false, message: desktopT("dreamina.windowsInstall") });
  }
  return new Promise<DreaminaInstallResult>((resolve) => {
    // 即梦是国内服务：curl 强制 --noproxy '*' 直连，别让梯子把安装源分流到海外（与 dreaminaCli.buildDreaminaEnv 同理）。
    const child = spawn("/bin/bash", ["-lc", "curl --noproxy '*' -fsSL https://jimeng.jianying.com/cli | bash"], { windowsHide: true });
    let out = "";
    const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* gone */ } resolve({ ok: false, message: desktopT("dreamina.installTimeout") }); }, 120_000);
    child.stdout?.on("data", (c) => { out += String(c); });
    child.stderr?.on("data", (c) => { out += String(c); });
    child.on("error", (e) => { clearTimeout(timer); resolve({ ok: false, message: desktopT("dreamina.installFailed", { message: e instanceof Error ? e.message : String(e) }) }); });
    child.on("close", () => {
      clearTimeout(timer);
      // 安装脚本可能改 PATH——直接探文件存在性判定成功，比退出码可靠。
      resolve(resolveDreaminaBin()
        ? { ok: true, message: desktopT("dreamina.installComplete") }
        : { ok: false, message: desktopT("dreamina.installIncomplete", { message: out.slice(-300) }) });
    });
  });
}
