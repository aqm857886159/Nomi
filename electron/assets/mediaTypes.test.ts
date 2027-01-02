import { describe, expect, it } from "vitest";
import {
  MEDIA_TYPES,
  acceptAttrForKinds,
  contentTypeFromExtension,
  contentTypeFromMagicBytes,
  extensionFromContentType,
  isCertifiableMediaContentType,
  isCompatibleDeclaredAndDetectedMediaType,
  isMarkupMasquerade,
  mediaKindFromContentType,
  mediaKindFromExtension,
  normalizeExtension,
  resolveContentType,
} from "./mediaTypes";

describe("media types registry — single source of truth", () => {
  it("has no duplicate extensions", () => {
    const exts = MEDIA_TYPES.map((e) => e.ext);
    expect(new Set(exts).size).toBe(exts.length);
  });

  it("every ext is lowercase with a leading dot", () => {
    for (const entry of MEDIA_TYPES) {
      expect(entry.ext).toMatch(/^\.[a-z0-9]+$/);
    }
  });

  it("round-trips ext → contentType → ext for single-ext content types", () => {
    // jpg/jpeg、ogg/oga 等多扩展名共享 contentType,反查取首条;此处只验单扩展名条目的往返。
    const contentTypeCounts = new Map<string, number>();
    for (const e of MEDIA_TYPES) contentTypeCounts.set(e.contentType, (contentTypeCounts.get(e.contentType) || 0) + 1);
    for (const entry of MEDIA_TYPES) {
      if (contentTypeCounts.get(entry.contentType) === 1 && !entry.noReverseLookup) {
        expect(`.${extensionFromContentType(entry.contentType)}`).toBe(entry.ext);
      }
    }
  });
});

describe("normalizeExtension", () => {
  it("accepts ext, dotted ext, filename and path; lowercases", () => {
    expect(normalizeExtension("mp3")).toBe(".mp3");
    expect(normalizeExtension(".MP3")).toBe(".mp3");
    expect(normalizeExtension("song.FLAC")).toBe(".flac");
    expect(normalizeExtension("/a/b/voice.m4a")).toBe(".m4a");
    expect(normalizeExtension("")).toBe("");
  });
});

describe("mediaKindFromExtension", () => {
  it("classifies image / video / audio", () => {
    expect(mediaKindFromExtension("photo.png")).toBe("image");
    expect(mediaKindFromExtension("clip.mp4")).toBe("video");
    expect(mediaKindFromExtension("clip.m4v")).toBe("video");
    expect(mediaKindFromExtension("voice.m4a")).toBe("audio");
    expect(mediaKindFromExtension("song.flac")).toBe("audio");
    expect(mediaKindFromExtension("a.aac")).toBe("audio");
    expect(mediaKindFromExtension("a.ogg")).toBe("audio");
  });
  it("returns null for unknown", () => {
    expect(mediaKindFromExtension("a.zip")).toBeNull();
    expect(mediaKindFromExtension("noext")).toBeNull();
  });
});

describe("contentTypeFromExtension", () => {
  it("maps audio extensions the old tables missed", () => {
    expect(contentTypeFromExtension(".m4a")).toBe("audio/mp4");
    expect(contentTypeFromExtension(".aac")).toBe("audio/aac");
    expect(contentTypeFromExtension(".flac")).toBe("audio/flac");
    expect(contentTypeFromExtension(".opus")).toBe("audio/opus");
  });
  it("returns null for unknown", () => {
    expect(contentTypeFromExtension(".zip")).toBeNull();
  });
});

describe("extensionFromContentType", () => {
  it("strips charset params and is case-insensitive", () => {
    expect(extensionFromContentType("AUDIO/MPEG; charset=x")).toBe("mp3");
  });
});

describe("acceptAttrForKinds", () => {
  it("lists wildcards plus explicit extensions for picker", () => {
    const accept = acceptAttrForKinds(["image", "video", "audio"]);
    expect(accept).toContain("image/*");
    expect(accept).toContain("video/*");
    expect(accept).toContain("audio/*");
    // 显式扩展名补齐(macOS 灰掉坑):放行的音频格式都在
    expect(accept).toContain(".m4a");
    expect(accept).toContain(".flac");
    expect(accept).toContain(".mov");
    // 不含其它 kind
    expect(accept).not.toContain(".pdf");
    expect(accept).not.toContain(".glb");
  });
});

// 2026-08-20 用户报「素材上传失败(HTTP 413)」，而那只是段 2 秒的视频。根因不是文件大：
// 上传前判「这是图还是视频」只看扩展名，认不出时上传通道那份判定一律当图片
// → 视频被送进 base64 图片通道（整个文件塞进 JSON body）→ 反代 413。
// 文件名是人起的，字节是事实：扩展名认不出就读文件头。
describe("contentTypeFromMagicBytes / resolveContentType（扩展名认不出时读字节）", () => {
  it("区分二进制模型和开头提到 glTF 的文字", () => {
    expect(contentTypeFromMagicBytes(new Uint8Array([103, 108, 84, 70, 2, 0, 0, 0, 20, 0, 0, 0]))).toBe("model/gltf-binary");
    expect(contentTypeFromMagicBytes(new TextEncoder().encode("glTF is a file format"))).toBeNull();
  });

  const head = (...parts: Array<number[] | string>) => {
    const bytes: number[] = [];
    for (const part of parts) {
      if (typeof part === "string") bytes.push(...[...part].map((c) => c.charCodeAt(0)));
      else bytes.push(...part);
    }
    while (bytes.length < 16) bytes.push(0);
    return Uint8Array.from(bytes);
  };
  const ftyp = (major: string, compatible: string[] = []) => {
    const size = 16 + compatible.length * 4;
    return head([(size >>> 24) & 0xff, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff], "ftyp", major, [0, 0, 0, 0], ...compatible);
  };
  const mp4 = ftyp("isom");
  const mov = ftyp("qt  ");
  const matroska = head([0x1a, 0x45, 0xdf, 0xa3]);
  const wav = head("RIFF", [0, 0, 0, 0], "WAVE");
  const webp = head("RIFF", [0, 0, 0, 0], "WEBP");
  const png = head([0x89], "PNG\r\n\n");

  it("认得出常见容器的文件头", () => {
    expect(contentTypeFromMagicBytes(mp4)).toBe("video/mp4");
    expect(contentTypeFromMagicBytes(mov)).toBe("video/quicktime");
    expect(contentTypeFromMagicBytes(matroska)).toBe("video/webm");
    expect(contentTypeFromMagicBytes(wav)).toBe("audio/wav");
    expect(contentTypeFromMagicBytes(webp)).toBe("image/webp");
    expect(contentTypeFromMagicBytes(png)).toBe("image/png");
    expect(contentTypeFromMagicBytes(ftyp("avif"))).toBe("image/avif");
    expect(contentTypeFromMagicBytes(ftyp("heic"))).toBe("image/heic");
    expect(contentTypeFromMagicBytes(ftyp("mif1", ["avif"]))).toBe("image/avif");
    expect(contentTypeFromMagicBytes(ftyp("mif1", ["heic", "hevc"]))).toBe("image/heic");
    expect(contentTypeFromMagicBytes(Uint8Array.from([0, 0, 0, 32, ...Buffer.from("ftypmif1")]))).toBeNull();
    expect(contentTypeFromMagicBytes(Uint8Array.from([0, 0, 0, 0, ...Buffer.from("ftypmif1"), ...new Uint8Array(8192)]))).toBeNull();
    expect(contentTypeFromMagicBytes(head([...Buffer.from("BM"), 0, 0]))).toBe("image/bmp");
    expect(contentTypeFromMagicBytes(head([0x49, 0x49, 0x2a, 0x00]))).toBe("image/tiff");
    expect(contentTypeFromMagicBytes(head([0x00, 0x00, 0x01, 0x00]))).toBe("image/x-icon");
    expect(contentTypeFromMagicBytes(head([1, 2, 3, 4]))).toBeNull();
  });

  it("按真实容器品牌/DocType识别 M4V、M4A、MKV、AAC 与 Opus", () => {
    expect(contentTypeFromMagicBytes(ftyp("M4V "))).toBe("video/x-m4v");
    expect(contentTypeFromMagicBytes(ftyp("M4A "))).toBe("audio/mp4");
    expect(contentTypeFromMagicBytes(head([0x1a, 0x45, 0xdf, 0xa3], "matroska"))).toBe("video/x-matroska");
    expect(contentTypeFromMagicBytes(head([0xff, 0xf1, 0x50, 0x80]))).toBe("audio/aac");
    expect(contentTypeFromMagicBytes(head("OggS", [0, 0, 0, 0], "OpusHead"))).toBe("audio/opus");
  });

  it("能力矩阵只声明当前真实 decoder 支持的图片格式", () => {
    expect(isCertifiableMediaContentType("image/png")).toBe(true);
    expect(isCertifiableMediaContentType("image/gif")).toBe(false);
    expect(isCertifiableMediaContentType("image/avif")).toBe(false);
    expect(isCertifiableMediaContentType("image/heic")).toBe(false);
    expect(isCertifiableMediaContentType("video/x-matroska")).toBe(true);
    expect(isCertifiableMediaContentType("audio/opus")).toBe(true);
  });

  it("扩展名认得出就用扩展名（快路不变）", () => {
    expect(resolveContentType("/p/clip.mp4", mp4)).toBe("video/mp4");
    expect(resolveContentType("/p/a.png", png)).toBe("image/png");
  });

  // 这三种正是用户可能踩到的：落盘扩展名缺失兜底成 .bin、导入的 .mkv、URL 没扩展名。
  it.each([["/p/clip.bin"], ["/p/clip.mkv"], ["/p/clip"]])(
    "扩展名认不出（%s）时读文件头，视频不再被判成图片",
    (filePath) => {
      const contentType = resolveContentType(filePath, mp4);
      expect(contentType).toBe("video/mp4");
      // 这一步就是原来出事的地方：判成 image → 走 base64 图片通道 → 413
      expect(mediaKindFromContentType(contentType)).toBe("video");
    },
  );

  it("字节也认不出才落到 octet-stream（kind 判定此时返回 null，由调用方决定怎么拒）", () => {
    expect(resolveContentType("/p/x.bin", head([1, 2, 3, 4]))).toBe("application/octet-stream");
    // 认不出就是认不出：owner 不替调用方兜底成图片（那正是 413 那次的根因形状）。
    expect(mediaKindFromContentType("application/octet-stream")).toBeNull();
  });
});

// contentType → kind 的单一判据。这条判断此前没有 owner，于是每个落点自己写一条
// `startsWith('image/') ? 'image' : …` 的兜底链。
describe("mediaKindFromContentType（contentType → kind 单源，认不出返回 null）", () => {
  it("表里的精确答案优先于顶层类型", () => {
    expect(mediaKindFromContentType("image/svg+xml")).toBe("image");
    expect(mediaKindFromContentType("model/gltf-binary")).toBe("model3d");
    expect(mediaKindFromContentType("application/pdf")).toBe("document");
  });

  it("表里没有的按顶层类型回落（mkv 这类容器不会被当成图）", () => {
    expect(mediaKindFromContentType("video/x-matroska")).toBe("video");
    expect(mediaKindFromContentType("audio/x-exotic")).toBe("audio");
    expect(mediaKindFromContentType("image/x-exotic")).toBe("image");
  });

  it("带 charset 参数与大小写都要认", () => {
    expect(mediaKindFromContentType("VIDEO/MP4; charset=utf-8")).toBe("video");
  });

  it("认不出返回 null，绝不兜底成 image", () => {
    expect(mediaKindFromContentType("application/octet-stream")).toBeNull();
    expect(mediaKindFromContentType("application/x-unknown")).toBeNull();
    expect(mediaKindFromContentType("")).toBeNull();
  });
});

describe("markup masquerade boundary", () => {
  const pngChunk = (type: string, payload: string) => Uint8Array.from([
    ...Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ...new Array(64).fill(0), ...Buffer.from(type), ...Buffer.from(payload),
  ]);

  it("ignores SVG/XML embedded in raster metadata and rejects text at the start", () => {
    const c2paPng = pngChunk("caBX", "image/svg+xml <svg width=\"716\" />");
    const xmpPng = pngChunk("iTXt", "<?xml version=\"1.0\"?><x:xmpmeta>");
    const xmpJpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x24, ...Buffer.from("http://ns.adobe.com/xap/1.0/ <?xml><x:xmpmeta>"), 0xff, 0xd9]);
    expect(isMarkupMasquerade(c2paPng)).toBe(false);
    expect(isMarkupMasquerade(xmpPng)).toBe(false);
    expect(isMarkupMasquerade(xmpJpeg)).toBe(false);
    expect(isMarkupMasquerade(Buffer.from("  <?xml version=\"1.0\"?>"))).toBe(true);
    expect(isMarkupMasquerade(Buffer.from("<!doctype html><html>"))).toBe(true);
  });
});

describe("isCompatibleDeclaredAndDetectedMediaType（声明与魔数兼容总表）", () => {
  it("accepts documented container/codec pairs including Ogg Opus declared as audio/ogg", () => {
    expect(isCompatibleDeclaredAndDetectedMediaType("audio/mp4", "video/mp4", "audio")).toBe(true);
    expect(isCompatibleDeclaredAndDetectedMediaType("audio/webm", "video/webm", "audio")).toBe(true);
    expect(isCompatibleDeclaredAndDetectedMediaType("audio/ogg; codecs=opus", "audio/opus", "audio")).toBe(true);
    expect(isCompatibleDeclaredAndDetectedMediaType("video/ogg", "audio/ogg", "video")).toBe(true);
  });

  it("rejects mismatched kinds, reversed Ogg/Opus claims, and unrelated formats", () => {
    expect(isCompatibleDeclaredAndDetectedMediaType("audio/ogg", "audio/opus", "video")).toBe(false);
    expect(isCompatibleDeclaredAndDetectedMediaType("audio/opus", "audio/ogg", "audio")).toBe(false);
    expect(isCompatibleDeclaredAndDetectedMediaType("audio/ogg", "video/ogg", "audio")).toBe(false);
    expect(isCompatibleDeclaredAndDetectedMediaType("audio/ogg", "video/mp4", "audio")).toBe(false);
    expect(isCompatibleDeclaredAndDetectedMediaType("", "audio/opus", "audio")).toBe(false);
  });
});
