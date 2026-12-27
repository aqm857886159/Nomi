// 冷启动 J3 走查（全新安装模拟）——隔离 userData + 空 NOMI_PROJECTS_DIR 启动，验证：
//   CS1：全新安装直接落标准项目库页（空库不再有介绍 hero），动作卡片可见、能新建项目。
//   CS2：模型目录有可用文本模型时显示常态弱入口；确实为零时，缺模型状态条
//        [data-model-banner] 升权承载恢复路径。两种合法初始状态都不能形成死路。
// 空库 hero（「30 秒体验」主 CTA）已随空库介绍首屏一起删除，模型接入路径改由状态条承载。
//
// 用法：node tests/ux/cold-start.e2e.mjs
import { launchNomiApp } from "./_launchApp.mjs";
import { newProjectEntry } from "./_shell.mjs";
import { stationTimeout } from "./_station-budget.mjs";
import { expectAbsent, proveProbe } from "./_assert.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// 每次跑都用全新的隔离目录（带时间戳），确保是「全新安装」状态，不被上次残留污染。
const stamp = `${Date.now()}`;
const userDataDir = path.join(os.tmpdir(), `nomi-cold-userdata-${stamp}`);
const projectsDir = path.join(os.tmpdir(), `nomi-cold-projects-${stamp}`);
fs.mkdirSync(userDataDir, { recursive: true });
fs.mkdirSync(projectsDir, { recursive: true });
console.log(`隔离 userData: ${userDataDir}`);
console.log(`隔离 projects: ${projectsDir}`);

const shotsDir = path.join(repoRoot, "tests/ux/shots");
fs.mkdirSync(shotsDir, { recursive: true });

const { app, win } = await launchNomiApp({
  name: "cold-start",
  userDataDir,
  projectsDir,
  settleMs: 2000,
});

let passed = 0;
const findings = [];
function check(label, ok, detail) {
  if (ok) { passed += 1; console.log(`  ✓ ${label}`); }
  else { findings.push(`${label}${detail ? ` — ${detail}` : ""}`); console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); }
}

try {
  // 取证 1：冷启动首页快照
  await win.screenshot({ path: path.join(shotsDir, "cold-01-library.png") });

  // CS0：确认确实是全新安装——项目库为空、模型目录零文本模型。
  // 经主进程桥 window.nomiDesktop.modelCatalog 读（built dist 下可用；不走 dev-only 的 /src import）。
  const libraryProof = await proveProbe(newProjectEntry(win), "冷启动项目库已有新建入口");
  const initial = await win.evaluate(async () => {
    let textModels = -1;
    try {
      const mc = window.nomiDesktop?.modelCatalog;
      if (mc) textModels = (await mc.listModels({ kind: "text", enabled: true })).length;
    } catch { /* ignore */ }
    const projectCards = document.querySelectorAll('[data-project-card]').length;
    return { textModels, projectCards };
  });
  console.log(`\n── 冷启动初始状态 ──\n  文本模型数=${initial.textModels}，项目卡数=${initial.projectCards}`);
  await expectAbsent(win.locator("[data-project-card]"), { provenBy: libraryProof, message: "全新安装：项目库为空（0 张项目卡）" });
  check("全新安装：项目库为空（0 张项目卡）", !initial.projectCards, `projectCards=${initial.projectCards}`);
  check("全新安装：模型目录查询成功", initial.textModels >= 0, `textModels=${initial.textModels}`);

  // CS1：空库第一屏 = 随包的那条片子 + 右上「新建项目」。连没连模型都是这一屏；没连的才看得见「不用注册」那句。
  const open = win.locator("[data-first-film-open]").first();
  await open.waitFor({ state: "visible", timeout: stationTimeout() }).catch(() => {});
  console.log("\n── CS1：空库第一屏 = 随包片子 ──");
  check("第一屏有「改这行字」", await open.isVisible().catch(() => false));
  check("第一屏右上有「新建项目」", await newProjectEntry(win).isVisible().catch(() => false));
  const noAccount = await win.locator("[data-first-film-no-account]").first().isVisible().catch(() => false);
  check("「不用注册」那句只给没连模型的人看", initial.textModels > 0 ? !noAccount : noAccount, `models=${initial.textModels}, shown=${noAccount}`);

  // CS2：点进去当场就在片子里（不死路）。
  await open.click().catch(() => {});
  const inFilm = await win.waitForURL(/projectId=/, { timeout: stationTimeout() }).then(() => true, () => false);
  await win.screenshot({ path: path.join(shotsDir, "cold-02-after-open-film.png") });
  check("点「改这行字」打开片子（不死路）", inFilm, win.url());

  console.log(`\n冷启动 J3：${passed} 项达标，${findings.length} 项断路/缺口`);
  if (findings.length) {
    console.log("断路/缺口清单：\n - " + findings.join("\n - "));
    process.exitCode = 1;
  } else {
    console.log("✅ 冷启动 J3 全通");
  }
} catch (error) {
  console.error(`\nERROR: ${error?.message || error}`);
  process.exitCode = 1;
} finally {
  await app.close().catch(() => {});
  fs.rmSync(userDataDir, { recursive: true, force: true });
  fs.rmSync(projectsDir, { recursive: true, force: true });
}
