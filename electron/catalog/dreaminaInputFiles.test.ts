import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, onTestFinished, vi } from "vitest";
import { classifyGenerationError } from "../../src/workbench/observability/classifyError";
import { buildWorld } from "../../tests/world";
import { projectDirById } from "../projects/repository";
import { startCodexImageOperation } from "./codexCli";
import { materializeInputFiles, toUrlList, shapeFileParam } from "./dreaminaInputFiles";

describe("toUrlList", () => {
  it("string → 单元素", () => {
    expect(toUrlList("nomi-local://x")).toEqual(["nomi-local://x"]);
  });
  it("string[] → 展平去空", () => {
    expect(toUrlList(["a", "", "b"])).toEqual(["a", "b"]);
  });
  it("缺省/非串 → 空", () => {
    expect(toUrlList(undefined)).toEqual([]);
    expect(toUrlList(123)).toEqual([]);
  });
});

describe("shapeFileParam", () => {
  it("single 取首个路径", () => {
    expect(shapeFileParam({ param: "p", expose: "e", mode: "single" }, ["/a.png", "/b.png"])).toBe("/a.png");
    expect(shapeFileParam({ param: "p", expose: "e", mode: "single" }, [])).toBe("");
  });
  it("csv 逗号连接（image2image --images）", () => {
    expect(shapeFileParam({ param: "p", expose: "e", mode: "csv" }, ["/a.png", "/b.png"])).toBe("/a.png,/b.png");
  });
  it("repeat 映射成 flag=path 数组（multimodal --image 重复）", () => {
    expect(shapeFileParam({ param: "p", expose: "e", mode: "repeat", flag: "--image" }, ["/a.png", "/b.png"])).toEqual([
      "--image=/a.png",
      "--image=/b.png",
    ]);
  });
});

describe("materializeInputFiles", () => {
  /** 两个真项目，各有一张图；返回两张图的地址和落在盘上的路径。 */
  function twoProjects() {
    const world = buildWorld({ builtinSeeds: false, projects: [{ name: "这个" }, { name: "别的" }] });
    const restore = world.activate();
    onTestFinished(() => { restore(); world.cleanup(); });
    const images = (world.projects as { id: string }[]).map(({ id }) => {
      const file = path.join(projectDirById(id)!, "assets", "a.png");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "x");
      return { url: `nomi-local://asset/${id}/assets/a.png`, file };
    });
    return { images, tmpDir: world.rootDir };
  }
  const spec = { param: "reference_images", expose: "images", mode: "csv" } as const;

  it("读得到的都交过去，从别的项目拖来的也算", async () => {
    const { images, tmpDir } = twoProjects();
    const params: Record<string, unknown> = { reference_images: images.map((image) => image.url) };
    await materializeInputFiles(params, [spec], tmpDir);
    expect(params.images).toBe(images.map((image) => image.file).join(","));
  });

  type Projects = ReturnType<typeof twoProjects> & { scratch: string };
  const senders = {
    即梦会员: (urls: string[], { scratch }: Projects) => materializeInputFiles({ reference_images: urls }, [spec], fs.mkdtempSync(path.join(scratch, "in-"))),
    Codex: (urls: string[], { images: [notAProgram], tmpDir, scratch }: Projects) => {
      // 这条就算红了也不碰本机：程序指到一个在、但跑不起来的文件（指到不存在的会退回去找真的 Codex），记录写进临时目录。
      vi.stubEnv("CODEX_BIN", notAProgram.file);
      vi.stubEnv("CODEX_HOME", path.join(tmpDir, "codex"));
      const tmpdir = vi.spyOn(os, "tmpdir").mockReturnValue(scratch);
      return startCodexImageOperation({ projectId: "", prompt: "海报", referenceImages: urls, writeAsset: vi.fn() }).finally(() => tmpdir.mockRestore());
    },
  };
  it.each((Object.keys(senders) as (keyof typeof senders)[]).flatMap((sender) => [
    [sender, "删掉的", "gone.png"],
    [sender, "被 0.25 弄丢的", "lost-by-0.25/n1/image-1"],
  ] as const))("%s：有一张是%s，停下，不少一张照样提交，也不留临时文件", async (sender, _, name) => {
    const projects = twoProjects(), { url } = projects.images[0], scratch = path.join(projects.tmpDir, "scratch");
    fs.mkdirSync(scratch);
    const sending = senders[sender]([url, "data:image/png;base64,eA==", url.replace("a.png", name)], { ...projects, scratch });
    const error = await sending.then(() => null, (reason: Error) => reason);
    expect(classifyGenerationError(error?.message ?? "没停")).toMatchObject({ kind: "asset-invalid", vendorSide: false });
    expect(fs.readdirSync(scratch)).toEqual([]);
  });
});
