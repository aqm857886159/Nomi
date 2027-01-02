import { ipcMain } from "electron";
import { assertTrustedUiSender } from "../../ipcSenderGuard";
import fs from "node:fs";
import path from "node:path";
import {
  clearConfigReadFailure,
  quarantineUnreadableConfigFile,
  recordConfigReadFailure,
  writeConfigFileAtomicAsync,
} from "../../configFileStore";
import { readJsonFileAsync } from "../../jsonFile";
import { projectDirById } from "../../projects/repository";
import { workspaceNomiDir } from "../../workspace/workspacePaths";
import { issueWindowProject } from "../../assets/windowProjectCapture";
import { getOwnerWindowForSender } from "../overlay/browserViewOverlay";

const SETTINGS_FILE_NAME = "browser-prompt-extraction.json";

async function browserPromptExtractionSettingsFile(projectId: string): Promise<string> {
  const id = String(projectId || "").trim();
  if (!id) throw new Error("projectId is required");
  const projectDir = projectDirById(id);
  const rootPath = projectDir ? path.resolve(projectDir) : "";
  if (!rootPath) throw new Error("Project folder is unavailable");
  const dir = workspaceNomiDir(rootPath);
  await fs.promises.mkdir(dir, { recursive: true });
  return path.join(dir, SETTINGS_FILE_NAME);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeSettingsPayload(value: unknown): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new Error("settings must be an object");
  }
  return value;
}

export function registerBrowserPromptExtractionSettingsIpc(): void {
  // 模板设置按项目存。项目只认发起窗口（浮层 = 父窗口）已提交的项目面，渲染层不报 projectId；
  // 没有打开项目时读 = 无设置（用默认），写 = 拒绝。
  ipcMain.handle("browser:prompt-extraction-settings:read", async (event) => {
    assertTrustedUiSender(event);
    const project = issueWindowProject(getOwnerWindowForSender(event.sender));
    if (!project) return { ok: true, settings: null };
    const filePath = await browserPromptExtractionSettingsFile(project.binding.projectId);
    try {
      const parsed = await readJsonFileAsync(filePath, { retrySharingViolation: true });
      if (!isPlainObject(parsed)) {
        // 合法 JSON 但形状不可用（如数组/null）：与语法损坏同口径，改名留底后当无设置，不锁死后续保存。
        recordConfigReadFailure(filePath, "corrupt", `config file has an unusable shape: ${filePath}`);
        quarantineUnreadableConfigFile(filePath);
        return { ok: true, settings: null };
      }
      clearConfigReadFailure(filePath);
      return { ok: true, settings: parsed };
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { ok: true, settings: null };
      const reason = error instanceof SyntaxError ? "corrupt" : "unreadable";
      recordConfigReadFailure(filePath, reason, error instanceof Error ? error.message : String(error));
      // 语法损坏的改名留底后放行后续写入；打不开的（权限/盘掉）原地不动、保留写禁令。
      if (reason === "corrupt") quarantineUnreadableConfigFile(filePath);
      return { ok: true, settings: null };
    }
  });

  ipcMain.handle("browser:prompt-extraction-settings:write", async (event, payload: { settings?: unknown }) => {
    assertTrustedUiSender(event);
    const project = issueWindowProject(getOwnerWindowForSender(event.sender));
    if (!project) throw Object.assign(new Error("project_identity_unavailable"), { code: "project_identity_unavailable" });
    const settings = normalizeSettingsPayload(payload?.settings);
    const filePath = await browserPromptExtractionSettingsFile(project.binding.projectId);
    project.assertCurrent();
    await writeConfigFileAtomicAsync(filePath, settings);
    return { ok: true, settings };
  });
}
