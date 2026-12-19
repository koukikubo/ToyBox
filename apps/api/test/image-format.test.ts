import { describe, expect, it } from "vitest";
import { inspectImage } from "../src/image-format";
import { jpeg, png, webp, webpLossless, webpLossy } from "./images";

/** 写真の形式と大きさの確認（11 §7、API-SEC-10、FR-023） */
describe("写真の形式", () => {
  it.each([
    ["JPEG", jpeg({ width: 1280, height: 720 }), "image/jpeg", 1280, 720],
    ["WebP（VP8X）", webp({ width: 960, height: 1280 }), "image/webp", 960, 1280],
    ["WebP（VP8）", webpLossy(640, 480), "image/webp", 640, 480],
    ["WebP（VP8L）", webpLossless(300, 200), "image/webp", 300, 200],
  ] as const)("%s は形式と縦横を読める", (_, file, contentType, width, height) => {
    expect(inspectImage(file)).toEqual({ contentType, width, height });
  });

  it.each([
    ["PNG", png()],
    ["空", new Uint8Array()],
    ["JPEG の先頭だけ", jpeg().subarray(0, 10)],
    ["SOF のない JPEG", Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0xff, 0xd9])],
    ["RIFF の長さが足りない WebP", webp().subarray(0, 20)],
    ["文字", new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>")],
  ])("%s は受け付けない", (_, file) => {
    expect(inspectImage(file)).toEqual({ error: "format" });
  });

  it.each([
    ["JPEG（Exif が SOF の前）", jpeg({ exif: true })],
    ["JPEG（Exif が SOF の後）", jpeg({ exifAfterSof: true })],
    ["WebP（EXIF のチャンク）", webp({ exif: true })],
  ])("位置情報などが残っている %s は受け付けない（FR-023）", (_, file) => {
    expect(inspectImage(file)).toEqual({ error: "metadata" });
  });
});
