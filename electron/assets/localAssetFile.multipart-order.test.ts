import { beforeEach, describe, expect, it, vi } from "vitest";

const appFetch = vi.fn();
vi.mock("../appFetch", () => ({ appFetch }));

const { postMultipartForAssetUpload } = await import("./localAssetFile");

describe("postMultipartForAssetUpload", () => {
  beforeEach(() => appFetch.mockReset());

  it("puts signed form fields before the file part", async () => {
    let body: FormData | null = null;
    appFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (!init) return new Response(null, { status: 200 });
      body = init.body as FormData;
      return new Response(null, { status: 204 });
    });

    await postMultipartForAssetUpload(
      "https://signed.example/upload",
      {},
      Buffer.from("png-bytes"),
      "frame.png",
      "image/png",
      { key: "uploads/frame.png", Policy: "signed-policy" },
    );

    expect(body).not.toBeNull();
    expect(Array.from(body!.keys())).toEqual(["key", "Policy", "file"]);
  });

  it("公共图床让它转去别的域名时不跟：那个域名他没同意过", async () => {
    appFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.redirect === "error") throw new TypeError("fetch failed: unexpected redirect");
      return new Response(JSON.stringify({ data: { url: "https://moved.example/1/frame.png" } }), { status: 200 });
    });
    await expect(postMultipartForAssetUpload("https://tmpfiles.org/api/v1/upload", {}, Buffer.from("png-bytes"), "frame.png", "image/png")).rejects.toThrow();
  });
});
