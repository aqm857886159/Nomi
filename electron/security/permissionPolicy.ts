import type { Session } from "electron";
import { logInfo } from "../logging/logger";

type SessionRole = "default" | "comfyui-convert" | "browser-profile";
type PermissionPolicyEntry = {
  sessionRole: SessionRole;
  permission: string;
  mode: "allow" | "deny" | "report-only";
  originRule: "app-only" | "same-origin" | "none";
  positiveWalk: string;
};

// #7880563405：先观察一周，复查实际权限和夜跑覆盖后再收紧，不能按客户端时钟自动切断创作。
const PERMISSION_POLICY = [
  { sessionRole: "default", permission: "*", mode: "report-only", originRule: "none", positiveWalk: "" },
  { sessionRole: "comfyui-convert", permission: "*", mode: "report-only", originRule: "none", positiveWalk: "" },
  { sessionRole: "browser-profile", permission: "*", mode: "deny", originRule: "none", positiveWalk: "" },
] as const satisfies readonly PermissionPolicyEntry[];

function permissionOrigin(raw: string): string {
  try {
    const url = new URL(raw);
    return url.protocol === "file:" ? "file://" : url.origin;
  } catch {
    return "null";
  }
}

export function installSessionPermissionPolicy(ses: Session, sessionRole: SessionRole): void {
  const rules = PERMISSION_POLICY.filter((entry) => entry.sessionRole === sessionRole);
  function decide(permission: string, source: string): boolean {
    const rule = rules.find((entry) => entry.permission === permission) ?? rules.find((entry) => entry.permission === "*");
    if (!rule || rule.mode === "deny") return false;
    // 新增 allow 时需先实现对应的来源校验，不能把观察期的无条件放行沿用到正式策略。
    const mode: "report-only" = rule.mode;
    try {
      logInfo("main", `permission-${mode}`, { sessionRole, permission, origin: permissionOrigin(source) });
    } catch {
      // 诊断失败也必须完成 Electron 的权限回调。
    }
    return true;
  }

  ses.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(decide(permission, details.requestingUrl));
  });
  ses.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) => {
    return decide(permission, requestingOrigin || details?.securityOrigin || details?.embeddingOrigin || "");
  });
}
