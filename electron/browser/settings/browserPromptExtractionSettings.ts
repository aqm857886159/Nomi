import { ipcMain } from "electron";
import { assertTrustedUiSender } from "../../ipcSenderGuard";
import fs from "node:fs";
import path from "node:path";
import { clearConfigReadFailure, recordConfigReadFailure, writeConfigFileAtomicAsync } from "../../configFileStore";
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

function normalizeSettingsPayload(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("settings must be an object");
  }
  return value as Record<string, unknown>;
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
      const normalized = normalizeSettingsPayload(parsed);
      clearConfigReadFailure(filePath);
      return { ok: true, settings: normalized };
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { ok: true, settings: null };
      recordConfigReadFailure(
        filePath,
        error instanceof SyntaxError ? "corrupt" : "unreadable",
        error instanceof Error ? error.message : String(error),
      );
      throw error;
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
