import { expect, it } from "vitest";
import { workspaceAssetReferences } from "./workspaceSync";

it("reads quoted filenames from manifest values without query strings", () => {
  const url = "nomi-local://asset/p/assets/John's%20Cut.mp4?canvas-preview";
  expect(workspaceAssetReferences(JSON.stringify({ clips: [{ url }] }), "p").get(url)).toBe("assets/John's Cut.mp4");
});
