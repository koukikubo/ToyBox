/**
 * 写真のファイルの先頭を読み、形式（JPEG・WebP）と縦横の大きさを確かめる（11 §7、API-SEC-10）。
 * 拡張子や Content-Type は信用しない。
 *
 * 位置情報などの付加情報（Exif・XMP）が残っている写真は受け付けない（FR-023）。
 * 画面はスマホ側で描き直して保存するため、正しく作られた写真には付加情報は入らない。
 * 万一残っていたときに、位置情報を保存しないための最後の守り。
 */
export type ImageInfo = { contentType: "image/jpeg" | "image/webp"; width: number; height: number };
export type ImageCheck = ImageInfo | { error: "format" | "metadata" };

export function inspectImage(bytes: Uint8Array): ImageCheck {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return inspectJpeg(bytes);
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return inspectWebp(bytes);
  return { error: "format" };
}

function ascii(b: Uint8Array, at: number, len: number) {
  return String.fromCharCode(...b.subarray(at, at + len));
}

const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u24le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const u32le = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) + b[at + 3] * 0x1000000;

/** JPEG：マーカーを順にたどり、SOF（フレームの始まり）から大きさを読む */
function inspectJpeg(b: Uint8Array): ImageCheck {
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return { error: "format" };
    const marker = b[at + 1];
    // 埋め草の 0xFF
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // 長さを持たないマーカー（RST0〜7、TEM）
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      at += 2;
      continue;
    }
    // 画像データ（SOS）や終わり（EOI）より前に SOF がなければ、正しい JPEG ではない
    if (marker === 0xda || marker === 0xd9) return { error: "format" };
    const len = u16be(b, at + 2);
    if (len < 2 || at + 2 + len > b.length) return { error: "format" };
    // APP1：Exif（位置情報を含みうる）・XMP
    if (marker === 0xe1) return { error: "metadata" };
    // SOF0〜SOF15。ただし DHT（C4）、JPG（C8）、DAC（CC）は除く
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (len < 7) return { error: "format" };
      const height = u16be(b, at + 5);
      const width = u16be(b, at + 7);
      if (width === 0 || height === 0) return { error: "format" };
      // SOF の後にも APP1 が来ることがあるので、SOS まで見る
      const rest = scanJpegForMetadata(b, at + 2 + len);
      return rest ?? { contentType: "image/jpeg", width, height };
    }
    at += 2 + len;
  }
  return { error: "format" };
}

function scanJpegForMetadata(b: Uint8Array, start: number): ImageCheck | null {
  let at = start;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return { error: "format" };
    const marker = b[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xda) return null; // ここから先は画像データ
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      at += 2;
      continue;
    }
    if (marker === 0xd9) return { error: "format" };
    const len = u16be(b, at + 2);
    if (len < 2 || at + 2 + len > b.length) return { error: "format" };
    if (marker === 0xe1) return { error: "metadata" };
    at += 2 + len;
  }
  return { error: "format" };
}

/** WebP：RIFF のチャンクを順にたどる（VP8・VP8L・VP8X） */
function inspectWebp(b: Uint8Array): ImageCheck {
  if (u32le(b, 4) + 8 > b.length) return { error: "format" };
  let size: { width: number; height: number } | null = null;
  let at = 12;
  while (at + 8 <= b.length) {
    const fourcc = ascii(b, at, 4);
    const len = u32le(b, at + 4);
    const data = at + 8;
    if (data + len > b.length) return { error: "format" };
    if (fourcc === "EXIF" || fourcc === "XMP ") return { error: "metadata" };
    if (fourcc === "VP8X" && len >= 10) {
      size = { width: u24le(b, data + 4) + 1, height: u24le(b, data + 7) + 1 };
    } else if (fourcc === "VP8 " && len >= 10 && !size) {
      // 3バイトのフレームの情報、開始コード 9D 01 2A、幅、高さ（下位14ビット）
      if (b[data + 3] !== 0x9d || b[data + 4] !== 0x01 || b[data + 5] !== 0x2a) return { error: "format" };
      size = { width: u16le(b, data + 6) & 0x3fff, height: u16le(b, data + 8) & 0x3fff };
    } else if (fourcc === "VP8L" && len >= 5 && !size) {
      if (b[data] !== 0x2f) return { error: "format" };
      const bits = u32le(b, data + 1);
      size = { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    // チャンクは偶数の長さにそろえる
    at = data + len + (len % 2);
  }
  if (!size || size.width === 0 || size.height === 0) return { error: "format" };
  return { contentType: "image/webp", ...size };
}
