import fs from "node:fs";
import path from "node:path";
import { check } from "../lib/journeyRunner.mjs";
import { dismissSplashIfPresent } from "../lib/isoApp.mjs";
import { openFirstFilm, switchWorkspace } from "../../tests/ux/_shell.mjs";

async function waitForSingleProject(win, projectsDir) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const dirs = fs.existsSync(projectsDir)
      ? fs.readdirSync(projectsDir).filter((name) => fs.existsSync(path.join(projectsDir, name, ".nomi", "project.json")))
      : [];
    if (dirs.length === 1) return path.join(projectsDir, dirs[0]);
    await win.waitForTimeout(250);
  }
  throw new Error("第一屏没有建出那条片子的项目");
}

export default {
  id: "j3-first-success",
  name: "新用户标准入口首次成功",
  needsAgent: false,
  smoke: true,
  successCriterion: "从空项目库打开随包片子，画布上看得到三段画面，能点开一段查看参数",
  async setup({ win, iso }) {
    await dismissSplashIfPresent(win);
    await openFirstFilm(win);
    return waitForSingleProject(win, iso.projectsDir);
  },
  milestones: [
    {
      id: "film-on-canvas",
      title: "片子在时间轴上，画布上看得到它的素材",
      async act(ctx) {
        await switchWorkspace(ctx.win, "generation");
        await ctx.win.locator(".generation-canvas-v2-node").first().waitFor({ state: "visible", timeout: 15_000 });
      },
      async verify(ctx) {
        const nodeCount = await ctx.win.locator(".generation-canvas-v2-node").count();
        return [
          check("项目已持久化", fs.existsSync(`${ctx.projectDir}/.nomi/project.json`), ctx.projectDir),
          check("URL 带 projectId", /projectId=/.test(ctx.win.url()), ctx.win.url()),
          check("产品图和三段画面都在画布上", nodeCount === 4, `nodes=${nodeCount}`),
        ];
      },
    },
    {
      id: "inspect-node",
      title: "亲手点开一段画面查看参数",
      async act(ctx) {
        await ctx.win.getByRole("button", { name: "适应画布", exact: true }).first().click().catch(() => {});
        const node = ctx.win.locator('.generation-canvas-v2-node[data-kind="video"]').first();
        await node.click({ position: { x: 24, y: 24 } });
        await ctx.win.locator(".generation-canvas-v2-node__composer").waitFor({ state: "visible", timeout: 8_000 });
      },
      async verify(ctx) {
        const composer = ctx.win.locator(".generation-canvas-v2-node__composer");
        const promptVisible = await composer.locator(".generation-canvas-v2-node__prompt-input").isVisible().catch(() => false);
        const modelVisible = await composer.locator('[aria-label="模型"]').first().isVisible().catch(() => false);
        return [
          check("点节点后参数编辑器可见", await composer.isVisible().catch(() => false)),
          check("节点提示词可查看", promptVisible),
          check("节点模型参数可查看", modelVisible),
        ];
      },
    },
  ],
};
