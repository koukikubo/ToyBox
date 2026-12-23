/**
 * 写真の置き場（Workers KV。D-067）。
 * KV は「キー → 中身」と、一緒に置く小さな情報（metadata）を持つ。形式（Content-Type）は metadata に置く。
 */
type ImageMetadata = { contentType: string };

export async function putImage(store: KVNamespace, key: string, bytes: Uint8Array, contentType: string) {
  await store.put(key, bytes, { metadata: { contentType } satisfies ImageMetadata });
}

/** ないときは null。中身は流しながら返す（Workers の CPU 時間を使わない） */
export async function getImage(store: KVNamespace, key: string) {
  const { value, metadata } = await store.getWithMetadata<ImageMetadata>(key, "stream");
  if (!value) return null;
  return { body: value, contentType: metadata?.contentType ?? "application/octet-stream" };
}

/**
 * まとめて消す。KV は1つずつしか消せない。
 * 途中で失敗しても残りは試し、1つでも失敗したら例外にする（もう消えているキーをもう一度消しても失敗しない）
 */
export async function deleteImages(store: KVNamespace, keys: string[]) {
  const results = await Promise.allSettled(keys.map((key) => store.delete(key)));
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
}
