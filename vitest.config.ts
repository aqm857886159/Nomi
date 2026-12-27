import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { OTHER_LANES, VITEST_LANE, assertTestsClaimed, findOrphanTests, isTestStyleFile, ruleClaims } from "./scripts/lib/testLanes.mjs";
import { DurationSequencer } from "./scripts/lib/unitShardPlan.mjs";
import { ownProcessReasons } from "./scripts/lib/sharedProcessTests.mjs";
import { ownerFreezePlugin } from "./tests/world/ownerFreezePlugin";

export { OTHER_LANES, VITEST_LANE, findOrphanTests, ruleClaims };

/**
 * 真素材腿的文件名约定 —— 这份清单只有这一个 owner。
 * 默认车道按它 exclude，`vitest.realMedia.config.ts` 按它 include，两边读同一个常量，
 * 不会出现「一边排掉了、另一边没收进来」的静默空洞（正是本分支在修的那类根因）。
 */
export const REAL_MEDIA_TESTS = ["**/*.realMedia.test.ts"];

/** 两条车道都要排掉的产物目录。同样只有一个 owner，免得两边各写一份、漂成两套。 */
export const BUILD_ARTIFACTS = ["**/node_modules/**", "**/dist/**", "**/dist-electron/**"];

/** 一条车道的认领规则：recursive 目录树下 / 恰好某目录下，文件名以 suffix 结尾（定义正本见 scripts/lib/testLanes.mjs）。 */
export type LaneRule = { root?: string; dir?: string; suffix: string };

// scratchpad：仓库根的临时目录（.gitignore 的 /scratchpad/），评测线会在里面现建夹具；它不是仓库文件，
// 推送前钩子并行跑评测和这道自检时不能把半途的夹具当成没人跑的测试（2026-12-13 #1887 推送被拦）。
const SKIP_DIRS = new Set(["node_modules", "dist", "dist-electron", "release", "out", "coverage", "scratchpad"]);

/** 列出仓库里所有测试样式文件（相对路径，/ 分隔）。点目录与产物目录不进。 */
export function listTestStyleFiles(repoRoot: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const entry of readdirSync(rel ? `${repoRoot}/${rel}` : repoRoot, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
        walk(rel ? `${rel}/${entry.name}` : entry.name);
      } else if (isTestStyleFile(entry.name)) out.push(rel ? `${rel}/${entry.name}` : entry.name);
    }
  };
  walk("");
  return out;
}

// 配置期自检：有孤儿就让 vitest 起不来。
const REPO_ROOT = fileURLToPath(new URL(".", import.meta.url));
const TEST_STYLE_FILES = listTestStyleFiles(REPO_ROOT);
assertTestsClaimed(TEST_STYLE_FILES);

// 不改进程里任何共享东西的单测文件共用进程、不逐个重载模块；判法与理由见 scripts/lib/sharedProcessTests.mjs。
const SHARED_PROCESS_TESTS = TEST_STYLE_FILES.filter((file) =>
  VITEST_LANE.some((rule) => ruleClaims(rule, file))
  && ownProcessReasons(readFileSync(`${REPO_ROOT}/${file}`, "utf8")).length === 0);

const BASE = {
  // 测试世界：冻结主人模块的命名空间（spyOn / defineProperty 做不出来），见 tests/world/ownerFreezePlugin.ts。
  plugins: [ownerFreezePlugin()],
  resolve: {
    alias: {
      // node 单测不得加载真 electron 运行时（import 即抛"failed to install"）。
      // 统一指向无副作用的桩；真实构建走 vite.config.ts，不受影响。
      electron: fileURLToPath(new URL("./tests/stubs/electron.ts", import.meta.url)),
    },
  },
};

/** 两个项目（独占进程 / 共用进程）同一套跑法，只有收哪些文件和隔不隔离不同。 */
const PROJECT_TEST = {
    // scripts/ 两种后缀都收：历史门岗脚本是 .mjs，需要 import 仓库 TS 的脚本（如 model-radar 要
    // 从 seedBuiltins/档案 derive「我们接了哪些模型」）只能是 .ts。漏掉 .ts 的后果是**测试文件静静躺着不跑**
    // ——比没写测试更糟，因为它看起来有覆盖。
    environment: "node",
    // test.unstubEnvs: fork workers reuse a child process across files; restore every vi.stubEnv
    // mutation before the next test can observe it.
    unstubEnvs: true,
    // 单测不做真 fsync：临时目录的数据没人需要它跨掉电存活，但 fsync 会让墙钟随磁盘队列漂移，
    // 把 productionRun 的编排测试顶过 5000ms testTimeout（flake 根因）。见该文件顶部注释。
    setupFiles: [fileURLToPath(new URL("./tests/setup/durability.ts", import.meta.url)),
      // 测试世界的写盘锁与换导出锁（tests/setup/world/*.ts），见文件头。
      fileURLToPath(new URL("./tests/setup/world.ts", import.meta.url)),
      fileURLToPath(new URL("./tests/setup/networkTransport.ts", import.meta.url)),
      // 测派发和门的测试要往里递规划的桩：「可以发测试桩」只在这里打开，生产构建不含这个文件。
      fileURLToPath(new URL("./tests/setup/generationPlanningTestIssue.ts", import.meta.url)),
      // 技能目录的 CJS→岛桥在源码上不存在（要编译产物）；单测里把 readSkillRecords 直接接到岛上（见文件头）。
      fileURLToPath(new URL("./tests/setup/skillCatalogBridge.ts", import.meta.url)),
      // 「调一次模型」的 CJS→岛桥同理（见文件头）。
      fileURLToPath(new URL("./tests/setup/modelCallBridge.ts", import.meta.url)),
      // 每个用例后核模块级单例里有没有没落定的后台任务（跨用例泄漏），见文件头。
      fileURLToPath(new URL("./tests/setup/inflightWork.ts", import.meta.url))],
    // flake 的另一条腿：测试自己不 fsync 了，但**邻居进程**打满文件系统时（这台机器 20+ worktree
    // 并行跑 gates 是常态），最重的编排测试仍会被外部负载从 ~300ms 拖过 5s——2026-08-25 实测：
    // 8 个 fsync 锤子进程加载下，durability 修复后 productionGateIdempotency / productionQaVerify
    // 仍两连挂在「Test timed out in 5000ms」，而安静机器 5 连绿。测试从未断言过自己的耗时，
    // 拿墙钟当判据只会把「机器忙」误报成「代码坏」。30s = 最重测试的 ~100× 余量，真死锁仍然会红。
    testTimeout: 30_000,
    // 疑似不稳定的测试自动标出来（只提示、不阻断）：CI 里失败的测试重试 1 次；重试后才过的，vitest 自带的
    // github-actions reporter（4.1 起，GITHUB_ACTIONS=true 时默认开）会在 Job Summary 的 Flaky 小节列出
    // 「文件 / 测试名 / 重试几次」。自己一行代码都没写——这就是现成能力。本机不重试：红就是红，不被重试盖住。
    // 重试只在真失败时才多跑一次，全绿的一次运行零额外耗时。
    retry: process.env.GITHUB_ACTIONS === "true" ? 1 : 0,
    // 浏览器 fixture 的 beforeAll/beforeEach 也要共享同一份 CI 资源余量；默认 10s 会在
    // full lane 的多个 Vite/Chromium fixture 并行初始化时误报超时。长 hook 仍受测试本身的
    // assertions 和 process 退出约束，不改变产品运行时。
    hookTimeout: 30_000,
};

export default defineConfig({
  ...BASE,
  test: {
    // CI 把单测分到几台机器时，按每个文件上次真跑多久摊匀（只在 --shard 时起作用）。
    sequence: { sequencer: DurationSequencer },
    // 主进程启动准备只挂在根上（整轮一次），它给的值两个项目都读得到。
    globalSetup: [fileURLToPath(new URL("./tests/setup/tempWorkspace.ts", import.meta.url)), fileURLToPath(new URL("./tests/setup/worldGlobal.ts", import.meta.url))],
    // 显式写 reporters 就不再自动补 github-actions，所以 CI 里三个都要列：default / github-actions（失败注解 + Job Summary）/
    // 我们的十来行 reporter（把重试后才过的变成「疑似不稳定」warning 注解，PR 检查结果里能读到）。
    // 余量量具（scripts/vitest-headroom-reporter.mjs，2026-12-06）：每次都跑，结尾打印最慢几条与「用掉超时一半以上」的条数，
    // 只报不拦；快检车道（test-focused）读它写出的结果判红。本机除它之外仍是 vitest 默认输出。
    reporters: [
      "default",
      ...(process.env.GITHUB_ACTIONS === "true" ? ["github-actions", fileURLToPath(new URL("./scripts/vitest-flaky-reporter.mjs", import.meta.url))] : []),
      fileURLToPath(new URL("./scripts/vitest-headroom-reporter.mjs", import.meta.url)),
    ],
    projects: [
      {
        ...BASE,
        test: {
          ...PROJECT_TEST,
          name: "own-process",
          include: VITEST_LANE.map((r) => `${r.root}/**/*${r.suffix}`),
          // 真素材腿**不进这条车道**。它们按设计「缺素材就硬红」（R13 四件真实第④件 / R17：
          // 登记即放绿的 skip 是自欺），而 CI runner 上没有那 1.38GB 素材——放进来只会让每个 PR
          // 红在一件与改动无关的事上，红灯一旦不可信，人就开始绕过它。
          // 登记表 tests/ux/real-media-fixtures.json 里其余 live 条目（.probe.mjs / .walk.mjs /
          // scripts/*.ts）天然落在 include 之外，本行只是把同一条规矩写给 *.realMedia.test.ts。
          // 跑它：`pnpm run test:real-media`（缺素材照样硬红，不 skip）。
          exclude: [...REAL_MEDIA_TESTS, ...BUILD_ARTIFACTS, ...SHARED_PROCESS_TESTS],
        },
      },
      {
        ...BASE,
        test: {
          ...PROJECT_TEST,
          name: "shared-process",
          isolate: false,
          include: SHARED_PROCESS_TESTS,
          exclude: [...REAL_MEDIA_TESTS, ...BUILD_ARTIFACTS],
        },
      },
    ],
  },
});
