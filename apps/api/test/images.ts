/** テスト用の写真のバイト列（形式の先頭だけを正しく作る） */

function bytes(...parts: (number[] | Uint8Array | string)[]): Uint8Array {
  const arrays = parts.map((p) => (typeof p === "string" ? new TextEncoder().encode(p) : Uint8Array.from(p)));
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrays) {
    out.set(a, at);
    at += a.length;
  }
  return out;
}

const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];
const le32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];

/** JPEG：SOI、APP0（JFIF）、[APP1（Exif）]、SOF0、SOS、画像データ、EOI。padTo で全体の大きさをそろえる */
export function jpeg(opts: { width?: number; height?: number; exif?: boolean; exifAfterSof?: boolean; padTo?: number } = {}) {
  const { width = 800, height = 600 } = opts;
  const app0 = bytes([0xff, 0xe0, ...be16(16)], "JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const app1 = bytes([0xff, 0xe1, ...be16(8)], "Exif\0\0");
  const sof = bytes([0xff, 0xc0, ...be16(11), 8, ...be16(height), ...be16(width), 1, 1, 0x11, 0]);
  const sos = bytes([0xff, 0xda, ...be16(8), 1, 1, 0, 0, 0x3f, 0]);
  const head = bytes(
    [0xff, 0xd8],
    app0,
    opts.exif ? app1 : [],
    sof,
    opts.exifAfterSof ? app1 : [],
    sos,
    [0x12, 0x34],
  );
  const pad = Math.max(0, (opts.padTo ?? 0) - head.length - 2);
  return bytes(head, new Uint8Array(pad), [0xff, 0xd9]);
}

function riff(...chunks: Uint8Array[]) {
  const body = bytes("WEBP", ...chunks);
  return bytes("RIFF", le32(body.length), body);
}

function chunk(fourcc: string, data: number[]) {
  return bytes(fourcc, le32(data.length), data, data.length % 2 ? [0] : []);
}

/** WebP（VP8X：拡張形式。exif で EXIF のチャンクを入れる） */
export function webp(opts: { width?: number; height?: number; exif?: boolean } = {}) {
  const { width = 1280, height = 960 } = opts;
  const vp8x = chunk("VP8X", [opts.exif ? 0x08 : 0, 0, 0, 0, ...le24(width - 1), ...le24(height - 1)]);
  const vp8 = chunk("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(width), ...le16(height)]);
  return riff(vp8x, ...(opts.exif ? [chunk("EXIF", [0, 0])] : []), vp8);
}

/** WebP（VP8：非可逆の単純形式） */
export function webpLossy(width: number, height: number) {
  return riff(chunk("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(width), ...le16(height)]));
}

/** WebP（VP8L：可逆の形式） */
export function webpLossless(width: number, height: number) {
  const bits = (width - 1) | ((height - 1) << 14);
  return riff(chunk("VP8L", [0x2f, ...le32(bits)]));
}

/** PNG の先頭（受け付けない形式） */
export function png() {
  return bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], new Uint8Array(32));
}
