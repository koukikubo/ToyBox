import { describe, expect, it } from "vitest";
import { admin, call, enterParentMode, errorCode, fixtures, newFamily, testEnv, type TestFamily } from "./support";
import { jpeg, png, webp } from "./images";

/**
 * 出品・探す・写真・お気に入り（11 §5.3, §7、FR-020〜035、BR-10, 13、D-048）。
 * 同じ DB を他のテストのファイルと使うため、探した結果は「含む・含まない」で確かめる。
 */

type Json = Record<string, unknown>;
const json = async (res: Response) => (await res.json()) as Json;

async function upload(fam: TestFamily, file: Uint8Array = jpeg()) {
  const res = await call("/v1/images", { method: "POST", token: fam.token, childId: fam.childId, body: file });
  expect(res.status).toBe(201);
  return (await json(res)).imageId as string;
}

async function categoryId() {
  return (await fixtures()).category();
}

async function apply(fam: TestFamily, overrides: Json = {}, images?: string[]) {
  const body = {
    imageIds: images ?? [await upload(fam)],
    name: "あかい でんしゃ",
    categoryId: await categoryId(),
    condition: "good",
    description: "すこし きずが あります",
    checklistConfirmed: true,
    ...overrides,
  };
  return call("/v1/listings", { method: "POST", token: fam.token, childId: fam.childId, body });
}

/** 申請して承認し、公開中の出品を作る */
async function published(fam: TestFamily, name = "公開中のおもちゃ") {
  // 名前に漢字があれば、よみがなが要る（D-058 ②）
  const res = await apply(fam, { name, nameReading: "おもちゃ" });
  expect(res.status).toBe(201);
  const id = (await json(res)).id as string;
  const key = await enterParentMode(fam);
  expect((await call(`/v1/listings/${id}/approve`, { method: "POST", token: fam.token, parentKey: key })).status).toBe(204);
  return id;
}

async function search(fam: TestFamily, query = "") {
  const res = await call(`/v1/listings${query}`, { token: fam.token });
  expect(res.status).toBe(200);
  return (await json(res)) as { items: { id: string; name: string }[]; nextCursor: string | null };
}

async function listingStatus(id: string) {
  const r = await (await admin()).query<{ status: string }>("select status from app.listings where id = $1", [id]);
  return r.rows[0]?.status;
}

const fixtureOwner = (f: TestFamily) => ({ householdId: f.householdId, childId: f.childId });

// ---------------------------------------------------------------

describe("写真を配る（GET /images/:key。D-051）", () => {
  it("ログインなしで見られる。形式・長い保存・中身の推測の禁止を付ける。変わっていなければ 304", async () => {
    const fam = await newFamily();
    const up = await call("/v1/images", { method: "POST", token: fam.token, childId: fam.childId, body: jpeg({ width: 640, height: 480 }) });
    const url = (await json(up)).url as string;
    expect(url).toMatch(/^https:\/\/api\.test\/images\/[0-9a-f-]{36}$/);

    const res = await call(new URL(url).pathname);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer()).length).toBeGreaterThan(0);

    const again = await call(new URL(url).pathname, { headers: { "If-None-Match": res.headers.get("ETag")! } });
    expect(again.status).toBe(304);
  });

  it("ない写真・キーの形が違うときは 404", async () => {
    expect((await call(`/images/${crypto.randomUUID()}`)).status).toBe(404);
    expect((await call("/images/not-a-key")).status).toBe(404);
  });
});

describe("写真を送る（POST /v1/images）", () => {
  it("JPEG を送ると、置き場（KV）に保存し、API から配る URL を返す", async () => {
    const fam = await newFamily();
    const res = await call("/v1/images", { method: "POST", token: fam.token, childId: fam.childId, body: jpeg({ width: 1280, height: 960 }) });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body).toMatchObject({ width: 1280, height: 960 });
    const key = (body.url as string).replace("https://api.test/images/", "");
    // 推測できない乱数のキー
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    const stored = await testEnv.IMAGES.getWithMetadata(key, "arrayBuffer");
    expect(stored.value?.byteLength).toBeGreaterThan(0);
    expect(stored.metadata).toEqual({ contentType: "image/jpeg" });
    const row = await (await admin()).query("select household_id from app.image_uploads where id = $1", [body.imageId]);
    expect(row.rows[0]).toEqual({ household_id: fam.householdId });
  });

  it("WebP も送れる。Content-Type ではなく、ファイルの中身で形式を決める", async () => {
    const fam = await newFamily();
    const res = await call("/v1/images", {
      method: "POST",
      token: fam.token,
      childId: fam.childId,
      body: webp(),
      headers: { "Content-Type": "image/jpeg" },
    });
    expect(res.status).toBe(201);
    const key = ((await json(res)).url as string).replace("https://api.test/images/", "");
    expect((await testEnv.IMAGES.getWithMetadata(key)).metadata).toEqual({ contentType: "image/webp" });
  });

  it("ちょうど 1MB は送れる。1バイト超えると 400（境界値）", async () => {
    const fam = await newFamily();
    const ok = await call("/v1/images", { method: "POST", token: fam.token, childId: fam.childId, body: jpeg({ padTo: 1024 * 1024 }) });
    expect(ok.status).toBe(201);
    const over = await call("/v1/images", { method: "POST", token: fam.token, childId: fam.childId, body: jpeg({ padTo: 1024 * 1024 + 1 }) });
    expect(over.status).toBe(400);
  });

  it.each([
    ["PNG", png(), "JPEG か WebP"],
    ["位置情報の残った JPEG", jpeg({ exif: true }), "位置情報"],
    ["空", new Uint8Array(), "写真を送って"],
    ["縦横が 4096 を超える", jpeg({ width: 4097 }), "大きすぎ"],
  ])("%s は 400 で、何も保存しない", async (_, file, message) => {
    const fam = await newFamily();
    const res = await call("/v1/images", { method: "POST", token: fam.token, childId: fam.childId, body: file });
    expect(res.status).toBe(400);
    expect(((await json(res)).error as { fields: { image: string } }).fields.image).toContain(message);
    const rows = await (await admin()).query("select 1 from app.image_uploads where household_id = $1", [fam.householdId]);
    expect(rows.rowCount).toBe(0);
  });
});

// ---------------------------------------------------------------

describe("出品を申請する（POST /v1/listings、FR-020〜022、BR-10）", () => {
  it("申請すると承認待ちになり、他の家庭からは見えない", async () => {
    const fam = await newFamily();
    const other = await newFamily();
    const images = [await upload(fam), await upload(fam, webp())];
    const res = await apply(fam, { name: "  ブロック  " }, images);
    expect(res.status).toBe(201);
    const { id, status } = await json(res);
    expect(status).toBe("pending_approval");

    const mine = await json(await call(`/v1/listings/${id}`, { token: fam.token }));
    expect(mine).toMatchObject({ name: "ブロック", status: "pending_approval", isMine: true });
    expect((mine.images as unknown[]).length).toBe(2);
    // 使った写真は「未使用」から外れる
    const left = await (await admin()).query("select 1 from app.image_uploads where id = any($1::uuid[])", [images]);
    expect(left.rowCount).toBe(0);

    expect((await call(`/v1/listings/${id}`, { token: other.token })).status).toBe(404);
    expect((await search(other)).items.map((i) => i.id)).not.toContain(id);
  });

  it("写真は送った順に並ぶ", async () => {
    const fam = await newFamily();
    const a = await upload(fam, jpeg({ width: 100, height: 100 }));
    const b = await upload(fam, jpeg({ width: 200, height: 200 }));
    const c = await upload(fam, jpeg({ width: 300, height: 300 }));
    const id = (await json(await apply(fam, {}, [c, a, b]))).id;
    const detail = await json(await call(`/v1/listings/${id}`, { token: fam.token }));
    expect((detail.images as { width: number }[]).map((i) => i.width)).toEqual([300, 100, 200]);
  });

  it.each([
    ["写真0枚", 0, 400],
    ["写真1枚", 1, 201],
    ["写真3枚", 3, 201],
    ["写真4枚", 4, 400],
  ])("%s → %i（境界値）", async (_, count, status) => {
    const fam = await newFamily();
    const images = [];
    for (let i = 0; i < count; i++) images.push(await upload(fam));
    expect((await apply(fam, {}, images)).status).toBe(status);
  });

  it.each([
    ["名前40文字", { name: "あ".repeat(40) }, 201],
    ["名前41文字", { name: "あ".repeat(41) }, 400],
    ["名前が空白だけ", { name: "   " }, 400],
    ["説明300文字", { description: "い".repeat(300) }, 201],
    ["説明301文字", { description: "い".repeat(301) }, 400],
    ["説明なし", { description: undefined }, 201],
    ["状態が決まった値でない", { condition: "broken" }, 400],
    ["確認の項目がない", { checklistConfirmed: undefined }, 400],
    ["確認の項目が false", { checklistConfirmed: false }, 400],
    ["ないカテゴリ", { categoryId: crypto.randomUUID() }, 400],
  ])("%s → %i", async (_, overrides, status) => {
    const fam = await newFamily();
    expect((await apply(fam, overrides)).status).toBe(status);
  });

  it("同じ写真を2回入れると 400", async () => {
    const fam = await newFamily();
    const img = await upload(fam);
    expect((await apply(fam, {}, [img, img])).status).toBe(400);
  });

  it("他の家庭が送った写真は使えない", async () => {
    const fam = await newFamily();
    const other = await newFamily();
    const res = await apply(fam, {}, [await upload(other)]);
    expect(res.status).toBe(400);
    expect(((await json(res)).error as { fields: Json }).fields.imageIds).toBeDefined();
  });

  it("一度使った写真は、別の出品に使えない", async () => {
    const fam = await newFamily();
    const img = await upload(fam);
    expect((await apply(fam, {}, [img])).status).toBe(201);
    expect((await apply(fam, {}, [img])).status).toBe(400);
  });

  it("送ってから23時間をすぎた写真は使えない（1日で消す定期実行と重ならないように）", async () => {
    const fam = await newFamily();
    const old = await upload(fam);
    const fresh = await upload(fam);
    const db0 = await admin();
    await db0.query("update app.image_uploads set created_at = now() - interval '23 hours 30 minutes' where id = $1", [old]);
    await db0.query("update app.image_uploads set created_at = now() - interval '22 hours' where id = $1", [fresh]);
    const res = await apply(fam, {}, [old]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { fields: Record<string, string> } }).error.fields.imageIds).toBe("しゃしんを もういちど えらんでね");
    expect((await apply(fam, {}, [fresh])).status).toBe(201);
  });

  it("同じ写真で同時に5回申請しても、出品は1つだけ（2回押し）", async () => {
    const fam = await newFamily();
    const img = await upload(fam);
    const results = await Promise.all(Array.from({ length: 5 }, () => apply(fam, {}, [img])));
    expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400, 400, 400]);
    const n = await (await admin()).query("select 1 from app.listings where household_id = $1", [fam.householdId]);
    expect(n.rowCount).toBe(1);
  });

  it("中学生になった子供は出品できない（D-040、D-065）", async () => {
    const fam = await newFamily();
    // 14年前に生まれた子供は、いつでも中学生（D-065）
    const birth = `${new Date().getUTCFullYear() - 14}-06-01`;
    await (await admin()).query("update app.child_profiles set birth_month = $2 where id = $1", [
      fam.childId,
      birth,
    ]);
    const res = await apply(fam);
    expect(res.status).toBe(422);
    expect(await errorCode(res)).toBe("child_not_eligible");
  });

  it("出品の受け付けを止めているときは 422（FR-085）", async () => {
    const fam = await newFamily();
    const img = await upload(fam);
    const db = await admin();
    await db.query("update app.service_switches set is_enabled = false where key = 'listing'");
    try {
      const res = await apply(fam, {}, [img]);
      expect(res.status).toBe(422);
      expect(await errorCode(res)).toBe("listing_paused");
    } finally {
      await db.query("update app.service_switches set is_enabled = true where key = 'listing'");
    }
  });
});

// ---------------------------------------------------------------

describe("保護者の承認・却下・取り下げ・編集（FR-024, 025、BR-13）", () => {
  async function pending(fam: TestFamily) {
    return (await json(await apply(fam))).id as string;
  }

  it("承認すると公開中になり、他の家庭が探せる", async () => {
    const fam = await newFamily();
    const other = await newFamily();
    const id = await published(fam, "承認したおもちゃ");
    expect(await listingStatus(id)).toBe("published");
    expect((await search(other)).items.map((i) => i.id)).toContain(id);
  });

  it("却下すると却下になる。もう承認できない（409）", async () => {
    const fam = await newFamily();
    const id = await pending(fam);
    const key = await enterParentMode(fam);
    expect((await call(`/v1/listings/${id}/reject`, { method: "POST", token: fam.token, parentKey: key })).status).toBe(204);
    expect(await listingStatus(id)).toBe("rejected");
    const res = await call(`/v1/listings/${id}/approve`, { method: "POST", token: fam.token, parentKey: key });
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe("listing_state_conflict");
  });

  it("同時に5回承認しても、成功は1回だけ", async () => {
    const fam = await newFamily();
    const id = await pending(fam);
    const key = await enterParentMode(fam);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => call(`/v1/listings/${id}/approve`, { method: "POST", token: fam.token, parentKey: key })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([204, 409, 409, 409, 409]);
  });

  it.each([
    ["承認待ち", "pending_approval", 204],
    ["公開中", "published", 204],
    ["確保中", "reserved", 422],
    ["却下", "rejected", 409],
    ["交換済み", "exchanged", 409],
  ])("%s の出品の取り下げ → %i", async (_, status, expected) => {
    const fam = await newFamily();
    const id = await (await fixtures()).listing(fixtureOwner(fam), status);
    const key = await enterParentMode(fam);
    const res = await call(`/v1/listings/${id}/withdraw`, { method: "POST", token: fam.token, parentKey: key });
    expect(res.status).toBe(expected);
    if (expected === 422) expect(await errorCode(res)).toBe("listing_reserved");
    expect(await listingStatus(id)).toBe(expected === 204 ? "withdrawn" : status);
  });

  it.each([
    ["公開中", "published", 204],
    ["確保中", "reserved", 422],
    ["承認待ち", "pending_approval", 409],
  ])("%s の出品の編集 → %i", async (_, status, expected) => {
    const fam = await newFamily();
    const id = await (await fixtures()).listing(fixtureOwner(fam), status);
    const key = await enterParentMode(fam);
    const res = await call(`/v1/listings/${id}`, {
      method: "PATCH",
      token: fam.token,
      parentKey: key,
      body: { name: "直した名前", nameReading: "なおした なまえ", description: "直した説明" },
    });
    expect(res.status).toBe(expected);
    const row = await (await admin()).query<{ name: string }>("select name from app.listings where id = $1", [id]);
    expect(row.rows[0].name === "直した名前").toBe(expected === 204);
  });

  it("編集：項目がない・41文字は 400", async () => {
    const fam = await newFamily();
    const id = await (await fixtures()).listing(fixtureOwner(fam));
    const key = await enterParentMode(fam);
    for (const body of [{}, { name: "あ".repeat(41) }, { categoryId: crypto.randomUUID() }]) {
      const res = await call(`/v1/listings/${id}`, { method: "PATCH", token: fam.token, parentKey: key, body });
      expect(res.status).toBe(400);
    }
  });

  it.each(["approve", "reject", "withdraw"])("他の家庭の出品は %s できない（404）", async (action) => {
    const fam = await newFamily();
    const other = await newFamily();
    const id = await (await fixtures()).listing(fixtureOwner(other), "pending_approval");
    const key = await enterParentMode(fam);
    const res = await call(`/v1/listings/${id}/${action}`, { method: "POST", token: fam.token, parentKey: key });
    expect(res.status).toBe(404);
    expect(await listingStatus(id)).toBe("pending_approval");
  });

  it("他の家庭の出品は編集できない（404）", async () => {
    const fam = await newFamily();
    const other = await newFamily();
    const id = await (await fixtures()).listing(fixtureOwner(other));
    const key = await enterParentMode(fam);
    const res = await call(`/v1/listings/${id}`, { method: "PATCH", token: fam.token, parentKey: key, body: { name: "x" } });
    expect(res.status).toBe(404);
  });

  it("ID の形でないものは 404", async () => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    expect((await call("/v1/listings/abc/approve", { method: "POST", token: fam.token, parentKey: key })).status).toBe(404);
    expect((await call("/v1/listings/abc", { token: fam.token })).status).toBe(404);
  });
});

// ---------------------------------------------------------------

describe("探す（GET /v1/listings、FR-030〜032, 035、D-048）", () => {
  it("自分の家庭・公開中でない・別の地域・停止中・一時停止中の家庭の出品は出ない。詳細も 404", async () => {
    const me = await newFamily();
    const f = await fixtures();
    const db = await admin();
    const visible = await f.listing(fixtureOwner(await newFamily()));
    const own = await f.listing(fixtureOwner(me));
    const pendingOne = await f.listing(fixtureOwner(await newFamily()), "pending_approval");
    const reservedOne = await f.listing(fixtureOwner(await newFamily()), "reserved");

    const far = await newFamily();
    const region = await db.query<{ id: string }>(
      "insert into app.regions (name) values ($1) returning id",
      [`別の地区${crypto.randomUUID().slice(0, 8)}`],
    );
    await db.query("update app.households set region_id = $2 where id = $1", [far.householdId, region.rows[0].id]);
    const farOne = await f.listing(fixtureOwner(far));

    const suspended = await newFamily();
    const suspendedOne = await f.listing(fixtureOwner(suspended));
    await db.query("update app.households set status = 'suspended', suspended_at = now() where id = $1", [suspended.householdId]);

    const restricted = await newFamily();
    const restrictedOne = await f.listing(fixtureOwner(restricted));
    await db.query("update app.households set exchange_restricted_at = now() where id = $1", [restricted.householdId]);

    const ids = new Set<string>();
    let cursor: string | null = null;
    do {
      const page = await search(me, `?limit=50${cursor ? `&cursor=${cursor}` : ""}`);
      for (const i of page.items) ids.add(i.id);
      cursor = page.nextCursor;
    } while (cursor);

    expect(ids.has(visible)).toBe(true);
    for (const hidden of [own, pendingOne, reservedOne, farOne, suspendedOne, restrictedOne]) {
      expect(ids.has(hidden)).toBe(false);
    }
    for (const hidden of [pendingOne, reservedOne, farOne, suspendedOne, restrictedOne]) {
      expect((await call(`/v1/listings/${hidden}`, { token: me.token })).status).toBe(404);
    }
    // 自分の出品の詳細は見られる
    expect((await call(`/v1/listings/${own}`, { token: me.token })).status).toBe(200);
  });

  it("名前・カテゴリ・状態で絞り込める。% や _ はふつうの文字として探す", async () => {
    const me = await newFamily();
    const owner = await newFamily();
    const tag = crypto.randomUUID().slice(0, 8);
    const percent = await published(owner, `${tag}100%ブロック`);
    const plain = await published(owner, `${tag}1000ブロック`);
    const both = (await search(me, `?q=${encodeURIComponent(tag)}`)).items.map((i) => i.id);
    expect(both).toEqual(expect.arrayContaining([percent, plain]));
    const onlyPercent = (await search(me, `?q=${encodeURIComponent(`${tag}100%`)}`)).items.map((i) => i.id);
    expect(onlyPercent).toEqual([percent]);

    const cat = await categoryId();
    expect((await search(me, `?q=${tag}&categoryId=${cat}&condition=good`)).items.length).toBe(2);
    expect((await search(me, `?q=${tag}&condition=used`)).items.length).toBe(0);
  });

  it("カーソルで続きを読める。重なりも抜けもない（FR-032）", async () => {
    const me = await newFamily();
    const owner = await newFamily();
    const tag = crypto.randomUUID().slice(0, 8);
    const created = [];
    for (let i = 0; i < 5; i++) created.push(await published(owner, `${tag}-${i}`));
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await search(me, `?q=${tag}&limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      expect(page.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(3);
    // 新しい順
    expect(seen).toEqual([...created].reverse());
  });

  it.each([
    ["?limit=50", 200],
    ["?limit=51", 400],
    ["?limit=0", 400],
    ["?cursor=abc", 400],
    ["?condition=broken", 400],
    [`?q=${"あ".repeat(41)}`, 400],
  ])("%s → %i（境界値）", async (query, status) => {
    const me = await newFamily();
    expect((await call(`/v1/listings${encodeURI(query)}`, { token: me.token })).status).toBe(status);
  });

  it("他の家庭の出品の詳細には、子供のニックネーム・アバター・年齢帯だけを出す（NFR-PR-07）", async () => {
    const me = await newFamily();
    const owner = await newFamily();
    const id = await published(owner);
    const detail = await json(await call(`/v1/listings/${id}`, { token: me.token }));
    expect(detail.isMine).toBe(false);
    // テストの子供は 2019年4月生まれ（7歳）
    expect(detail.child).toEqual({ nickname: expect.any(String), avatar: "lion", ageBand: "6-8" });
    expect(JSON.stringify(detail)).not.toContain("2019");
    expect(JSON.stringify(detail)).not.toContain(owner.householdId);
  });
});

// ---------------------------------------------------------------

describe("自分の家庭の出品（GET /v1/my/listings）", () => {
  it("すべての状態の自分の出品を返し、他の家庭のものは返さない", async () => {
    const fam = await newFamily();
    const f = await fixtures();
    const mine = [await f.listing(fixtureOwner(fam), "pending_approval"), await f.listing(fixtureOwner(fam), "rejected")];
    await f.listing(fixtureOwner(await newFamily()));
    const res = await json(await call("/v1/my/listings", { token: fam.token }));
    const items = res.items as { id: string; status: string; child: { id: string } }[];
    expect(items.map((i) => i.id).sort()).toEqual([...mine].sort());
    expect(items.every((i) => i.child.id === fam.childId)).toBe(true);
  });

  it("子供と状態で絞れる。知らない状態は 400", async () => {
    const fam = await newFamily();
    const f = await fixtures();
    const sibling = await f.child(fam.householdId);
    const published = await f.listing(fixtureOwner(fam), "published");
    await f.listing(fixtureOwner(fam), "withdrawn");
    await f.listing({ householdId: fam.householdId, childId: sibling }, "published");
    const ids = async (q: string) =>
      ((await json(await call(`/v1/my/listings?${q}`, { token: fam.token }))).items as { id: string }[]).map((i) => i.id);
    expect(await ids(`childId=${fam.childId}&status=published`)).toEqual([published]);
    expect((await ids(`childId=${fam.childId}&status=published,withdrawn`)).length).toBe(2);
    expect((await call("/v1/my/listings?status=sold", { token: fam.token })).status).toBe(400);
  });
});

// ---------------------------------------------------------------

describe("お気に入り（FR-033）", () => {
  it("追加・一覧・削除ができる。2回追加しても1件", async () => {
    const me = await newFamily();
    const id = await (await fixtures()).listing(fixtureOwner(await newFamily()));
    const opts = { token: me.token, childId: me.childId };
    expect((await call(`/v1/favorites/${id}`, { method: "PUT", ...opts })).status).toBe(204);
    expect((await call(`/v1/favorites/${id}`, { method: "PUT", ...opts })).status).toBe(204);
    const list = await json(await call("/v1/favorites", opts));
    expect((list.items as { id: string }[]).map((i) => i.id)).toEqual([id]);
    expect((await call(`/v1/favorites/${id}`, { method: "DELETE", ...opts })).status).toBe(204);
    expect((await call(`/v1/favorites/${id}`, { method: "DELETE", ...opts })).status).toBe(204);
    expect(((await json(await call("/v1/favorites", opts))).items as unknown[]).length).toBe(0);
  });

  it("子供の画面の詳細に「すき」に入っているかが出る。保護者の画面には出さない", async () => {
    const me = await newFamily();
    const id = await (await fixtures()).listing(fixtureOwner(await newFamily()));
    const opts = { token: me.token, childId: me.childId };
    expect((await json(await call(`/v1/listings/${id}`, opts))).isFavorite).toBe(false);
    await call(`/v1/favorites/${id}`, { method: "PUT", ...opts });
    expect((await json(await call(`/v1/listings/${id}`, opts))).isFavorite).toBe(true);
    const key = await enterParentMode(me);
    expect(await json(await call(`/v1/listings/${id}`, { token: me.token, parentKey: key }))).not.toHaveProperty("isFavorite");
  });

  it("子供ごとに分かれている", async () => {
    const me = await newFamily();
    const sibling = await (await fixtures()).child(me.householdId);
    const id = await (await fixtures()).listing(fixtureOwner(await newFamily()));
    await call(`/v1/favorites/${id}`, { method: "PUT", token: me.token, childId: me.childId });
    const list = await json(await call("/v1/favorites", { token: me.token, childId: sibling }));
    expect(list.items).toEqual([]);
  });

  it("見られない出品（自分の出品、承認待ち、ないもの）は追加できない（404）", async () => {
    const me = await newFamily();
    const f = await fixtures();
    for (const id of [
      await f.listing(fixtureOwner(me)),
      await f.listing(fixtureOwner(await newFamily()), "pending_approval"),
      crypto.randomUUID(),
    ]) {
      expect((await call(`/v1/favorites/${id}`, { method: "PUT", token: me.token, childId: me.childId })).status).toBe(404);
    }
  });

  it("取り下げられた出品は、一覧に出なくなる", async () => {
    const me = await newFamily();
    const owner = await newFamily();
    const id = await published(owner);
    await call(`/v1/favorites/${id}`, { method: "PUT", token: me.token, childId: me.childId });
    const key = await enterParentMode(owner);
    await call(`/v1/listings/${id}/withdraw`, { method: "POST", token: owner.token, parentKey: key });
    const list = await json(await call("/v1/favorites", { token: me.token, childId: me.childId }));
    expect(list.items).toEqual([]);
  });
});

// ---------------------------------------------------------------

describe("カテゴリと禁止品（BR-11）", () => {
  it("カテゴリの一覧と、有効な禁止品だけを返す", async () => {
    const me = await newFamily();
    await categoryId();
    const db = await admin();
    const tag = crypto.randomUUID().slice(0, 8);
    await db.query("insert into app.prohibited_items (name, is_active) values ($1, true), ($2, false)", [
      `有効${tag}`,
      `無効${tag}`,
    ]);
    const cats = await json(await call("/v1/categories", { token: me.token }));
    expect((cats.items as { name: string }[]).map((c) => c.name)).toContain("のりもの");
    const items = await json(await call("/v1/prohibited-items", { token: me.token }));
    const names = (items.items as { name: string }[]).map((i) => i.name);
    expect(names).toContain(`有効${tag}`);
    expect(names).not.toContain(`無効${tag}`);
  });
});
