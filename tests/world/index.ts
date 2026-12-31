import { assertRemovableTestRoot, cleanupTestTemp, makeTempDir } from "../../scripts/_test-temp.mjs";
// 测试世界的三扇合法门（D-test-world-owner-only 批 1）：
//   buildWorld(spec)                        声明「和默认世界哪里不同」，存盘文件由主人函数产出
//   seedOldUserData(id)                     只读 tests/fixtures/old-user-data，旧版真函数生成的数据
//   damageWorldFile(world, file, kind)      只动 buildWorld 已产出的文件，坏法从具名清单挑，不收内容
// 写盘锁（tests/setup/world/fsLock.ts）按调用帧认这个目录：这里的写放行，别处手写主人文件的在写的那一刻报错。
// 走查（plain node）用 tsx 加载本文件，调同一份实现；不存在第二份。
import fs from "node:fs";
import path from "node:path";
import { ensureBuiltinModelSeeds, mutateCatalog, readCatalog } from "../../electron/catalog/catalogStore";
import { DEFAULT_SLOT_INPUT_KEY } from "../../electron/catalog/referenceReachability";
import { createProject } from "../../electron/projects/repository";
import { getArchetypeById } from "../../electron/shared/modelArchetypes/builtInCatalog";
import { enqueueIntake } from "../../electron/telemetry/intakeQueue";
import { OWNER_FILE_NAMES } from "./ownerFiles";
import { copyOldUserData, resolveOldUserData } from "./oldUserData.mjs";
import { isIssuedWorld as isIssued, markWorldIssued } from "./issued.mjs";

type Payload = Record<string, unknown>;

export type WorldSpec = {
  /** 内置种子（默认 true）：false 时目录是空的，由 catalog 自己声明。 */
  builtinSeeds?: boolean;
  /**
   * 在默认世界之上多出来的目录条目，原样交给主人的 upsert。
   * 模型条目可带 `selectable: true`：为它的每个发布方式补一条能执行的映射（#1560 起，模型要有启用的映射才算「已发布」、选得到），
   * 映射是个不会真发请求的占位形状，由主人的 upsertMapping 落盘。
   */
  catalog?: { vendors?: Payload[]; models?: Array<Payload & { selectable?: boolean }>; mappings?: Payload[] };
  /** 项目：原样交给主人的 createProject；不写就是一个空项目。 */
  projects?: Payload[];
  /** 待发反馈队列条目：原样交给主人的 enqueueIntake 落盘。 */
  feedbackQueue?: Payload[];
  /**
   * 钥匙串里已经加密好的 key 记录（走查在 Electron 外加密，见 tests/ux 的 encryptSyntheticKey）：按厂商放进目录，
   * 由主人的 mutateCatalog 一起落盘；这里不收明文 key，也不碰加密。
   */
  encryptedApiKeys?: Record<string, Record<string, unknown>>;
  /** 世界落在哪个目录下；默认在系统临时目录里新建一个。给了就归世界删（cleanup），所以不能是临时目录、家目录、仓库或它们的上级。 */
  rootDir?: string;
  /** 走查要自己指定设置根 / 项目根时用（默认 <rootDir>/settings、<rootDir>/projects）；世界只往里写，在根外面的不归它删。 */
  settingsDir?: string;
  projectsDir?: string;
};

export type World = Readonly<{
  rootDir: string;
  settingsDir: string;
  projectsDir: string;
  userDataDir: string;
  /** buildWorld 产出的项目记录（主人返回的原样）。 */
  projects: ReadonlyArray<unknown>;
  /** 主人在设置根里产出的存盘文件名（damageWorldFile 只收这里面的）。 */
  producedFiles: ReadonlyArray<string>;
  /** 把 NOMI_SETTINGS_DIR / NOMI_PROJECTS_DIR 和主目录指向这个世界（同进程里测产品代码用）；返回还原函数。 */
  activate: () => () => void;
  /** 删掉整个世界目录（rootDir）。 */
  cleanup: () => void;
}>;

export function isIssuedWorld(value: unknown): value is World {
  return isIssued(value) as boolean;
}

type WorldDirs = { settingsDir: string; projectsDir: string; homeDir: string };

/** 设置、项目和主目录一起切换，产品找不到开发者装好、登录好的命令行工具（即梦 / Codex）。 */
function activateEnv({ settingsDir, projectsDir, homeDir }: WorldDirs): () => void {
  const next = { NOMI_SETTINGS_DIR: settingsDir, NOMI_PROJECTS_DIR: projectsDir, HOME: homeDir, USERPROFILE: homeDir };
  const previous = Object.keys(next).map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, next);
  return () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

function listOwnerFiles(settingsDir: string): string[] {
  return fs.readdirSync(settingsDir).filter((name) => OWNER_FILE_NAMES.has(name)).sort();
}

function makeWorld(rootDir: string, projects: unknown[], dirs: WorldDirs): World {
  const { settingsDir, projectsDir } = dirs;
  const world: World = {
    rootDir,
    settingsDir,
    projectsDir,
    userDataDir: path.join(rootDir, "user-data"),
    projects,
    producedFiles: listOwnerFiles(settingsDir),
    activate: () => activateEnv(dirs),
    cleanup: () => {
      cleanupTestTemp(rootDir);
      cleanupTestTemp(dirs.homeDir);
    },
  };
  return markWorldIssued(world) as World;
}

/** 世界的根只有两种来路：调用方明说的（往里写之前先过删除主人的判断），或这里新发的一个。不从别的目录反推。 */
function worldRoot(given: string | undefined, prefix: string): string {
  if (given === undefined) return makeTempDir(prefix);
  assertRemovableTestRoot(given);
  return given;
}

function prepareDirs(rootDir: string, dirs?: Pick<WorldSpec, "settingsDir" | "projectsDir">): WorldDirs {
  const settingsDir = dirs?.settingsDir ?? path.join(rootDir, "settings");
  const projectsDir = dirs?.projectsDir ?? path.join(rootDir, "projects");
  for (const dir of [settingsDir, projectsDir, path.join(rootDir, "user-data")]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  // 家目录另发一个、不放进根里：正用着的世界可以往同一个根重建，根里有当前家目录会被删除保护拦下。
  const homeDir = makeTempDir("nomi-world-home-");
  return { settingsDir, projectsDir, homeDir };
}

/** 档案写明的参考格（首帧、参考图……）各自的请求键。模板里不写它们，产品会照实认定「这家收不下参考」，把这几种方式藏掉。 */
function referenceParams(archetypeId: unknown): Payload {
  const modes = getArchetypeById(typeof archetypeId === "string" ? archetypeId : undefined)?.modes ?? [];
  const keys = modes.flatMap((mode) => mode.slots.length && mode.combineSlotsInto
    ? [mode.combineSlotsInto.key]
    : mode.slots.map((slot) => slot.inputKey ?? DEFAULT_SLOT_INPUT_KEY[slot.kind]));
  return Object.fromEntries(keys.filter(Boolean).map((key) => [key, `{{request.params.${key}}}`]));
}

/** 让一个模型「选得到」的占位映射：每个发布方式一条（没写发布方式就按模型类型给一条），档案写明的参考都收得下。 */
function selectableMappings(model: Payload): Payload[] {
  const meta = (model.meta ?? {}) as { archetypeId?: unknown; adapter?: { publicationModes?: string[]; modes?: Array<{ taskKind?: string }> } };
  const modeTasks = (meta.adapter?.modes ?? []).map((mode) => String(mode.taskKind)).filter((task) => task !== "undefined");
  const kind = String(model.kind ?? "text");
  const tasks = meta.adapter?.publicationModes?.length
    ? meta.adapter.publicationModes
    : modeTasks.length
      ? modeTasks
      : [kind === "video" ? "text_to_video" : kind === "image" ? "text_to_image" : "chat"];
  return tasks.map((taskKind) => ({
    id: `${String(model.modelKey)}-${taskKind}`,
    vendorKey: model.vendorKey,
    modelKey: model.modelKey,
    taskKind,
    name: `${String(model.modelKey)} ${taskKind}`,
    enabled: true,
    create: {
      method: "POST",
      path: `/fixture/${taskKind}`,
      headers: { "Content-Type": "application/json" },
      body: { model: "{{model.modelKey}}", prompt: "{{request.prompt}}", ...(taskKind.startsWith("text_to_") ? {} : referenceParams(meta.archetypeId)) },
      response_mapping: kind === "video" ? { video_url: "data.0.url" } : { image_url: "data.0.url" },
    },
  }));
}

export function buildWorld(spec: WorldSpec = {}): World {
  const given = spec.rootDir;
  const rootDir = worldRoot(given, "nomi-world-");
  const dirs = prepareDirs(rootDir, spec);
  const restore = activateEnv(dirs);
  const projects: unknown[] = [];
  let world: World | undefined;
  try {
    if (spec.builtinSeeds !== false) ensureBuiltinModelSeeds();
    const c = spec.catalog;
    const keys = spec.encryptedApiKeys;
    if ((c && (c.vendors?.length || c.models?.length || c.mappings?.length)) || (keys && Object.keys(keys).length)) {
      mutateCatalog((tx, state) => {
        for (const vendor of c?.vendors ?? []) tx.upsertVendor(vendor as Parameters<typeof tx.upsertVendor>[0]);
        for (const entry of c?.models ?? []) {
          const { selectable, ...model } = entry;
          tx.upsertModel(model);
          if (selectable) for (const mapping of selectableMappings(model)) tx.upsertMapping(mapping);
        }
        for (const mapping of c?.mappings ?? []) tx.upsertMapping(mapping);
        // 事务里的 state 就是马上由主人落盘的那一份；加密好的记录原样放进去，格式仍由主人的写口产出。
        for (const [vendorKey, record] of Object.entries(keys ?? {})) {
          (state as { apiKeysByVendor: Record<string, unknown> }).apiKeysByVendor[vendorKey] = record;
        }
      });
    }
    for (const input of spec.projects ?? [{ name: "Untitled" }]) projects.push(createProject(input));
    for (const payload of spec.feedbackQueue ?? []) enqueueIntake(payload);
    world = makeWorld(rootDir, projects, dirs);
    return world;
  } finally {
    restore();
    // 创建失败时调用方拿不到 cleanup。显式传入的根仍归调用方，只收新建的私有主目录。
    if (!world) {
      cleanupTestTemp(dirs.homeDir);
      if (given === undefined) cleanupTestTemp(rootDir);
    }
  }
}

/** 把一份旧版真实数据当成这个世界的底：settings 类拷进设置根，projects 类是整份旧 profile。id / 短名见 listOldUserData。 */
export function seedOldUserData(id: string, options: { rootDir?: string } = {}): World {
  const hit = resolveOldUserData(id) as { kind: "settings" | "projects"; dir: string };
  const rootDir = worldRoot(options.rootDir, "nomi-world-old-");
  const dirs = prepareDirs(rootDir);
  if (hit.kind === "settings") {
    copyOldUserData(hit.dir, dirs.settingsDir);
    return makeWorld(rootDir, [], dirs);
  }
  // projects 类是一整份旧 profile（userData/ 是设置根，项目库在里面或 home/ 下）：整份拷到 old-user，占位符换成这个位置。
  const profile = path.join(rootDir, "old-user");
  copyOldUserData(hit.dir, profile);
  const settingsDir = path.join(profile, "userData");
  const library = path.join(settingsDir, "Nomi Projects");
  return makeWorld(rootDir, [], { ...dirs, settingsDir, projectsDir: fs.existsSync(library) ? library : dirs.projectsDir });
}

export const DAMAGE_KINDS = ["truncate", "invalid-json", "drop-field", "wrong-type", "empty", "bom", "future-version", "missing"] as const;
export type DamageKind = (typeof DAMAGE_KINDS)[number];

/** 弄坏世界里主人已产出的一份存盘文件。坏法只能从 DAMAGE_KINDS 里挑，不收内容。 */
export function damageWorldFile(world: World, file: string, kind: DamageKind): string {
  if (!isIssuedWorld(world)) throw new Error("damage_world_not_issued: 世界不是 buildWorld / seedOldUserData 发的。");
  if (!world.producedFiles.includes(file)) {
    throw new Error(`damage_file_not_produced: ${file} 不是这个世界产出的主人文件。可选：${world.producedFiles.join(" / ") || "（无）"}`);
  }
  if (!DAMAGE_KINDS.includes(kind)) throw new Error(`damage_kind_unknown: ${String(kind)}。可选：${DAMAGE_KINDS.join(" / ")}`);
  const target = path.join(world.settingsDir, file);
  if (kind === "missing") {
    fs.unlinkSync(target);
    return target;
  }
  const text = fs.readFileSync(target, "utf8");
  let next: string;
  if (kind === "truncate") next = text.slice(0, Math.max(1, Math.floor(text.length / 2)));
  else if (kind === "invalid-json") next = `${text}}{`;
  else if (kind === "empty") next = "";
  else if (kind === "bom") next = String.fromCharCode(0xfeff) + text;
  else {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const first = Object.keys(parsed)[0];
    if (first === undefined) throw new Error(`damage_file_not_object: ${file} 顶层不是带字段的对象，${kind} 无从下手。`);
    if (kind === "future-version") parsed.version = Number(parsed.version) + 1;
    else if (kind === "drop-field") delete parsed[first];
    else parsed[first] = typeof parsed[first] === "string" ? 0 : "damaged";
    next = JSON.stringify(parsed);
  }
  fs.writeFileSync(target, next);
  return target;
}

/**
 * 纯函数测试要「一张模型表」时：先 buildWorld，再经主人读口取行，不手写行。
 * 传已发的世界句柄（含 seedOldUserData 的旧版数据）时读那个世界、不删它——读旧版目录会跑主人的升级迁移，
 * 迁移的写盘在这里（世界的帧）里发生，主人目录外的测试不必（也不许）自己去碰目录读口。
 */
export function worldRows(source: WorldSpec | World = {}): { vendors: unknown[]; models: unknown[]; mappings: unknown[] } {
  const given = isIssuedWorld(source);
  const world = given ? source : buildWorld({ ...source, projects: source.projects ?? [] });
  const restore = world.activate();
  try {
    const state = readCatalog();
    return { vendors: state.vendors, models: state.models, mappings: state.mappings };
  } finally {
    restore();
    if (!given) world.cleanup();
  }
}
