import { describe, expect, it } from "vitest";
import { deleteImages, getImage, putImage } from "../src/image-store";
import { testEnv } from "./support";

describe("写真の置き場（Workers KV。D-067）", () => {
  it("置いた写真を、形式と一緒に取り出せる。ないキーは null", async () => {
    const key = crypto.randomUUID();
    await putImage(testEnv.IMAGES, key, new Uint8Array([1, 2, 3]), "image/webp");
    const image = await getImage(testEnv.IMAGES, key);
    expect(image?.contentType).toBe("image/webp");
    expect(new Uint8Array(await new Response(image!.body).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(await getImage(testEnv.IMAGES, crypto.randomUUID())).toBeNull();
  });

  it("1つ消せなくても残りは消し、失敗を知らせる（定期実行が、次の日にもう一度試せるように）", async () => {
    const tried: string[] = [];
    const store = {
      delete: async (key: string) => {
        tried.push(key);
        if (key === "ng") throw new Error("kv down");
      },
    } as unknown as KVNamespace;
    await expect(deleteImages(store, ["a", "ng", "b"])).rejects.toThrow("kv down");
    expect(tried).toEqual(["a", "ng", "b"]);
  });
});
