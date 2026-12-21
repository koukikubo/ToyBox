import { IMAGE_MAX_BYTES } from "@toy/shared";

/** 写真を使えないときのエラー。message は子供に見せてよい */
export class ImageError extends Error {}

/** 長い辺の大きさ（これより大きい写真は縮める。11 §7） */
const MAX_SIDE = 1280;

/**
 * 選んだ写真を、送れる形にする（FR-023、11 §7）。
 * スマホの中で描き直して JPEG で保存し直すので、位置情報などの付加情報（Exif）は入らない。
 * 1MB を超えるときは、画質を下げ、それでも大きければ縮めて、もう一度保存する。
 */
export async function prepareImage(file: File): Promise<Blob> {
  // 写真の向き（Exif の回転）は、描くときにブラウザが合わせる
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new ImageError("この しゃしんは つかえないよ。べつの しゃしんに してね");
  });
  try {
    let scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 6; attempt++) {
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.drawImage(bitmap, 0, 0, w, h);
      for (const quality of [0.85, 0.7, 0.55]) {
        const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", quality));
        if (blob && blob.size <= IMAGE_MAX_BYTES) return blob;
      }
      scale *= 0.75;
    }
  } finally {
    bitmap.close();
  }
  throw new ImageError("しゃしんが おおきすぎるよ。べつの しゃしんに してね");
}
