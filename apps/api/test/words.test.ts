import { describe, expect, it } from "vitest";
import { jpeg } from "./images";
import { admin, call, enterParentMode, fixtures, newFamily, type TestFamily } from "./support";

/** 使ってはいけない言葉とよみがな（D-058、11 §5.3・§5.4） */

type Json = Record<string, unknown>;
const json = async (res: Response) => (await res.json()) as Json;
const fields = async (res: Response) => ((await json(res)).error as { fields?: Record<string, string> }).fields ?? {};

async function apply(fam: TestFamily, overrides: Json = {}) {
  const up = await call("/v1/images", { method: "POST", token: fam.token, childId: fam.childId, body: jpeg() });
  expect(up.status).toBe(201);
  const body = {
    imageIds: [(await json(up)).imageId],
    name: "あかい でんしゃ",
    categoryId: await (await fixtures()).category(),
    condition: "good",
    description: "",
    checklistConfirmed: true,
    ...overrides,
  };
  return call("/v1/listings", { method: "POST", token: fam.token, childId: fam.childId, body });
}

async function stored(id: string) {
  const r = await (await admin()).query<{ name: string; name_reading: string; description: string }>(
    "select name, name_reading, description from app.listings where id = $1",
    [id],
  );
  return r.rows[0];
}

describe("出品の申請（子供）", () => {
  it("名前・説明に使ってはいけない言葉があれば 400。子供向けの知らせを項目ごとに返す", async () => {
    const fam = await newFamily();
    const res = await apply(fam, { name: "バ カ", description: "エッチな ほん" });
    expect(res.status).toBe(400);
    expect(await fields(res)).toEqual({
      name: "あいてが かなしくなる ことばは つかえないよ",
      description: "その ことばは つかえないよ",
    });
  });

  it("「かったばかり」のような、ふつうの言葉は通す", async () => {
    const fam = await newFamily();
    expect((await apply(fam, { name: "ばいきんまん", description: "かったばかり です" })).status).toBe(201);
  });

  it("名前に漢字があれば、よみがなが要る。ひらがなかカタカナだけ", async () => {
    const fam = await newFamily();
    const none = await apply(fam, { name: "新幹線" });
    expect(none.status).toBe(400);
    expect(await fields(none)).toEqual({ nameReading: "かんじを つかったら、よみがなも いれてね" });
    const kanji = await apply(fam, { name: "新幹線", nameReading: "新かんせん" });
    expect(await fields(kanji)).toEqual({ nameReading: "よみがなは ひらがなか カタカナで いれてね" });
    const bad = await apply(fam, { name: "新幹線", nameReading: "しね" });
    expect(await fields(bad)).toEqual({ nameReading: "あいてが かなしくなる ことばは つかえないよ" });

    const ok = await apply(fam, { name: "新幹線", nameReading: "しんかんせん" });
    expect(ok.status).toBe(201);
    expect(await stored((await json(ok)).id as string)).toMatchObject({ name: "新幹線", name_reading: "しんかんせん" });
  });

  it("名前に漢字がなければ、よみがなは残さない", async () => {
    const fam = await newFamily();
    const ok = await apply(fam, { name: "でんしゃ", nameReading: "でんしゃ" });
    expect(ok.status).toBe(201);
    expect((await stored((await json(ok)).id as string)).name_reading).toBe("");
  });

  it("よみがなは、出品の詳しい画面と一覧で返す", async () => {
    const fam = await newFamily();
    const res = await apply(fam, { name: "新幹線", nameReading: "しんかんせん" });
    const id = (await json(res)).id as string;
    const detail = await json(await call(`/v1/listings/${id}`, { token: fam.token, childId: fam.childId }));
    expect(detail).toMatchObject({ name: "新幹線", nameReading: "しんかんせん" });
    const mine = (await json(await call("/v1/my/listings", { token: fam.token, childId: fam.childId }))) as { items: Json[] };
    expect(mine.items.find((i) => i.id === id)).toMatchObject({ nameReading: "しんかんせん" });
  });
});

describe("出品を直す（保護者）", () => {
  async function publishedListing() {
    const fam = await newFamily();
    const res = await apply(fam);
    const id = (await json(res)).id as string;
    const key = await enterParentMode(fam);
    expect((await call(`/v1/listings/${id}/approve`, { method: "POST", token: fam.token, parentKey: key })).status).toBe(204);
    const patch = (body: Json) => call(`/v1/listings/${id}`, { method: "PATCH", token: fam.token, parentKey: key, body });
    return { id, patch };
  }

  it("使ってはいけない言葉は 400。保護者向けの知らせを返す", async () => {
    const { patch } = await publishedListing();
    const res = await patch({ description: "くそ" });
    expect(res.status).toBe(400);
    expect(await fields(res)).toEqual({ description: "相手を傷つける言葉は送れません" });
  });

  it("名前を漢字にするなら、よみがなも一緒に送る。よみがなだけは送れない", async () => {
    const { id, patch } = await publishedListing();
    expect(await fields(await patch({ name: "赤い電車" }))).toEqual({ nameReading: "名前に漢字を使うときは、よみがなも入れてください" });
    expect((await patch({ nameReading: "あかいでんしゃ" })).status).toBe(400);
    expect((await patch({ name: "赤い電車", nameReading: "あかい でんしゃ" })).status).toBe(204);
    expect(await stored(id)).toMatchObject({ name: "赤い電車", name_reading: "あかい でんしゃ" });
    // 漢字のない名前にしたら、よみがなは消す
    expect((await patch({ name: "でんしゃ" })).status).toBe(204);
    expect((await stored(id)).name_reading).toBe("");
  });
});

describe("保護者どうしのメッセージ", () => {
  async function established() {
    const a = await newFamily();
    const b = await newFamily();
    const fx = await fixtures();
    const give = await fx.listing({ householdId: a.householdId, childId: a.childId }, "published");
    const get = await fx.listing({ householdId: b.householdId, childId: b.childId }, "published");
    const ka = await enterParentMode(a);
    const kb = await enterParentMode(b);
    const act = (f: TestFamily, id: string, action: string, auth: Json) =>
      call(`/v1/exchanges/${id}/actions`, { method: "POST", token: f.token, ...auth, headers: { "Idempotency-Key": crypto.randomUUID() }, body: { action } });
    const req = await call("/v1/exchanges", {
      method: "POST",
      token: a.token,
      childId: a.childId,
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: { giveListingIds: [give], getListingIds: [get] },
    });
    const id = (await json(req)).id as string;
    expect((await act(a, id, "own_parent_approve", { parentKey: ka })).status).toBe(200);
    expect((await act(b, id, "partner_child_accept", { childId: b.childId })).status).toBe(200);
    expect((await act(b, id, "partner_parent_approve", { parentKey: kb })).status).toBe(200);
    return (body: string) => call(`/v1/exchanges/${id}/messages`, { method: "POST", token: a.token, parentKey: ka, body: { body } });
  }

  it("連絡先（電話番号・SNS など）と使ってはいけない言葉は 400。ふつうのメッセージは送れる", async () => {
    const send = await established();
    const phone = await send("090-1234-5678 に電話ください");
    expect(phone.status).toBe(400);
    expect(await fields(phone)).toEqual({ body: "SNS の ID・電話番号・メールアドレス・ホームページのアドレスは送れません（外部への誘導は禁止です）" });
    expect((await send("LINE で やりとりしませんか")).status).toBe(400);
    expect((await send("ばか")).status).toBe(400);
    expect((await send("12/25 の 10:00 に駅の改札でお願いします")).status).toBe(201);
  });
});
