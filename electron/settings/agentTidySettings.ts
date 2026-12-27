import path from "node:path";

import { readConfigFileOrDefault, writeConfigFileAtomic } from "../configFileStore";
import { laneTidyAtOf, type LaneTidyAt } from "../shared/agentLane/laneContracts";
import { getSettingsRoot } from "./settingsRoot";

/** 「装到多少自动整理」：创作者在对话面板的圈里选的，所有项目、所有对话共用一份。 */
const tidySettingsPath = () => path.join(getSettingsRoot(), "agent-tidy.json");

/** 没选过、或盘上的值认不得，都是 80%。 */
export function readAgentTidyAt(): LaneTidyAt {
  const stored = readConfigFileOrDefault<unknown>(tidySettingsPath(), () => ({}));
  return laneTidyAtOf(stored && typeof stored === "object" ? (stored as { at?: unknown }).at : undefined);
}

export function writeAgentTidyAt(at: LaneTidyAt): void {
  if (readAgentTidyAt() !== at) writeConfigFileAtomic(tidySettingsPath(), { schemaVersion: 1, at });
}
