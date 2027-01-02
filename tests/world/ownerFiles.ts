// 主人存盘文件名：不手写字面量、不写死个数，直接取产品里已有的两张表。
// `SEEDED_CONFIG_FILES` + `DELIBERATELY_NOT_SEEDED` 本来就是「设置根里所有配置文件」的全集，
// 并且 `electron/settings/sideBySideInstallSeed.structure.test.ts` 与 `tests/world/world.locks.structure.test.mjs`
// 都会扫产品代码里真实出现的文件名、名单外的新文件名当场红——走散由它们兜。
// 这里只读，不改产品代码。
import { DELIBERATELY_NOT_SEEDED, SEEDED_CONFIG_FILES } from "../../electron/settings/sideBySideInstallSeed";

export const OWNER_FILE_NAMES: ReadonlySet<string> = new Set<string>([...SEEDED_CONFIG_FILES, ...DELIBERATELY_NOT_SEEDED]);
