// 「我的库」持久化 —— Nomi 第一个用户级(跨项目)存储。
// 单文件 prompt-library-user.json 落 getSettingsRoot()(userData,非项目目录),原子写 + 惰性水合。
// 拷贝语义:送上画布是复制 prompt 进节点,这里只管「用户手写攒的提示词」这份清单的 CRUD。
import crypto from "node:crypto";
import path from "node:path";
import { readConfigFileOrDefault, writeConfigFileAtomic } from "../configFileStore";
import { desktopT } from "../i18n";
import { getSettingsRoot } from "../runtimePaths";
import type { LibraryPrompt, PromptMediaType, PromptReferenceImage } from "../shared/contracts/promptLibrary";

const FILE = "prompt-library-user.json"; // 落 userData(NOMI_SETTINGS_DIR 可覆盖,隔离 eval/测试)

type UserPromptInput = {
  title?: string;
  prompt: string;
  promptType: PromptMediaType;
  /** 可选:分类/来源标签(素材面收敛 2026-07-22:网页提取/自定义分类迁移落这)。 */
  tags?: string[];
  /** 可选:参考图(多张;封面 mediaUrl 缺省取首图)。 */
  referenceImages?: PromptReferenceImage[];
};

function sanitizeReferenceImages(raw: unknown): PromptReferenceImage[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is PromptReferenceImage => Boolean(item) && typeof item === "object" && typeof (item as PromptReferenceImage).url === "string" && (item as PromptReferenceImage).url.length > 0)
    .map((item) => ({
      url: item.url,
      ...(typeof item.title === "string" && item.title ? { title: item.title } : {}),
      ...(typeof item.sourceUrl === "string" && item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
    }));
}

function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 8);
}

let cache: LibraryPrompt[] | null = null;

function filePath(): string {
  return path.join(getSettingsRoot(), FILE);
}

/** 首次访问从盘水合;之后走内存。文件不存在/损坏 → 空清单。 */
function load(): LibraryPrompt[] {
  if (cache) return cache;
  const raw = readConfigFileOrDefault<unknown[]>(filePath(), () => []);
  cache = Array.isArray(raw) ? raw.filter(isUserPrompt) : [];
  return cache;
}

function isUserPrompt(raw: unknown): raw is LibraryPrompt {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  return typeof r.id === "string" && typeof r.prompt === "string" && r.origin === "user";
}

function persist(list: LibraryPrompt[]): void {
  cache = list;
  writeConfigFileAtomic(filePath(), list);
}

function makePromptType(value: unknown): PromptMediaType {
  return value === "video" ? "video" : "image";
}

export function listUserPrompts(): LibraryPrompt[] {
  // 最近更新在前(新建/编辑即冒泡到顶,贴「我刚存的」直觉)。
  return [...load()].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}

export function addUserPrompt(input: UserPromptInput): LibraryPrompt {
  const prompt = String(input.prompt ?? "").trim();
  if (!prompt) throw new Error("提示词不能为空");
  const now = new Date().toISOString();
  const promptType = makePromptType(input.promptType);
  const referenceImages = sanitizeReferenceImages(input.referenceImages);
  const tags = sanitizeTags(input.tags);
  const item: LibraryPrompt = {
    id: `user-${crypto.randomUUID()}`,
    // 空标题就**存空**,不存一句本地化过的「未命名提示词」——这条会落盘,存进去就把当时的界面语言
    // 焊死在数据里:英文用户建的条目永远带中文标题,之后换语言也回不来。空 = 未命名,由渲染层按当前
    // 语言显示 libraries.prompt.card.unnamed。老库里已存的那句中文由渲染层照旧当未命名处理。
    title: String(input.title ?? "").trim(),
    prompt,
    // 封面缺省取首张参考图(网页提取卡带截图/原图,进库即有封面)。
    mediaUrl: referenceImages[0]?.url ?? "",
    mediaType: promptType,
    promptType,
    origin: "user",
    // 同上:来源标签不落盘。`origin: 'user'` 已经说明它是「我的库」,渲染层据此显本地化名;
    // `source` 只留给站外精选条目的真实来源名(那是专名,不翻译)。
    source: "",
    sourceId: "user",
    sourceUrl: "",
    updatedAt: now,
    ...(tags.length ? { tags } : {}),
    ...(referenceImages.length ? { referenceImages } : {}),
  };
  persist([item, ...load()]);
  return item;
}

export function updateUserPrompt(id: string, patch: Partial<UserPromptInput>): LibraryPrompt[] {
  const next = load().map((item) => {
    if (item.id !== id) return item;
    const prompt = patch.prompt !== undefined ? String(patch.prompt).trim() || item.prompt : item.prompt;
    const promptType = patch.promptType !== undefined ? makePromptType(patch.promptType) : item.promptType;
    const title = patch.title !== undefined ? String(patch.title).trim() : item.title;
    return { ...item, title, prompt, promptType, mediaType: promptType, updatedAt: new Date().toISOString() };
  });
  persist(next);
  return listUserPrompts();
}

export type DeletedUserPrompt = {
  prompts: LibraryPrompt[];
  deleted?: LibraryPrompt;
};

/** 删除时把完整记录交给上层；撤销必须使用这份快照，不能在渲染层按字段重建。 */
export function deleteUserPrompt(id: string): DeletedUserPrompt {
  const current = load();
  const deleted = current.find((item) => item.id === id);
  if (!deleted) return { prompts: listUserPrompts() };
  persist(current.filter((item) => item.id !== id));
  return { prompts: listUserPrompts(), deleted };
}

/** 恢复删除快照，保留记录的 id 与所有未知/未来字段。相同 id 已存在时保持幂等。 */
export function restoreUserPrompt(snapshot: unknown): LibraryPrompt[] {
  if (!isUserPrompt(snapshot)) throw new Error(desktopT("promptLibrary.invalidRestoreSnapshot"));
  const current = load();
  if (current.some((item) => item.id === snapshot.id)) return listUserPrompts();
  persist([snapshot, ...current]);
  return listUserPrompts();
}

/** 测试用:清内存缓存,下次从盘重读。 @internal 只给测试用 */
export function resetUserPromptCache(): void {
  cache = null;
}
