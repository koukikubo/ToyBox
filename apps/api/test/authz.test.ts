import { describe, expect, it } from "vitest";
import { ROUTES } from "../src/app";
import { admin, call, enterParentMode, errorCode, makeToken, newFamily } from "./support";

/**
 * 認可のテスト（13 §4.3、NFR-SE-02, 03、API-SEC-04）。
 * エンドポイントの一覧（ROUTES）から作るので、エンドポイントを足すと自動で対象になる。
 */

/** パスの {id} などを、ありそうな値で埋める */
function concrete(path: string) {
  return path.replace(/\{[^}]+\}|:[a-zA-Z]+/g, crypto.randomUUID());
}

const protectedRoutes = ROUTES.filter((r) => r.who !== "public");
const label = (r: (typeof ROUTES)[number]) => `${r.method} ${r.path}`;

describe("ログインしていない（401）", () => {
  it.each(protectedRoutes.map((r) => [label(r), r] as const))("%s", async (_, r) => {
    const res = await call(concrete(r.path), { method: r.method });
    expect(res.status).toBe(401);
    expect(await errorCode(res)).toBe("unauthenticated");
  });

  it.each([
    ["期限切れのトークン", { expiresInSeconds: -10 }],
    ["別の鍵で署名したトークン", { forged: true }],
  ] as const)("%s は受け付けない", async (_, opts) => {
    const fam = await newFamily();
    const res = await call("/v1/me", { token: await makeToken(fam.authUserId, opts) });
    expect(res.status).toBe(401);
  });

  it("トークンの形でないものは受け付けない", async () => {
    expect((await call("/v1/me", { token: "abc" })).status).toBe(401);
    expect((await call("/v1/me", { headers: { Authorization: "Basic abc" } })).status).toBe(401);
  });
});

describe("公開のエンドポイントは、ログインなしで呼べる", () => {
  it.each(ROUTES.filter((r) => r.who === "public").map((r) => [label(r), r] as const))("%s", async (_, r) => {
    // ログインを求めない（本文がなければ 400 になるものもあるが、401・403 にはならない）
    const res = await call(concrete(r.path), { method: r.method, body: r.method === "GET" ? undefined : {} });
    expect([401, 403]).not.toContain(res.status);
    expect(res.status).toBeLessThan(500);
  });
});

describe("子供モード（保護者モードの鍵なし）では、保護者の操作ができない（403）", () => {
  it.each(ROUTES.filter((r) => r.who === "parent").map((r) => [label(r), r] as const))("%s", async (_, r) => {
    const fam = await newFamily();
    const res = await call(concrete(r.path), { method: r.method, token: fam.token, childId: fam.childId, body: {} });
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("parent_mode_required");
  });
});

describe("保護者モードでは、子供の操作ができない（403、D-025）", () => {
  const childRoutes = ROUTES.filter((r) => r.who === "child");
  // 子供の操作のエンドポイント（出品・交換の申請など）は次の段階で足す
  if (childRoutes.length === 0) it.todo("子供の操作のエンドポイントができたら、自動で対象になる");
  it.each(childRoutes.map((r) => [label(r), r] as const))("%s", async (_, r) => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    const res = await call(concrete(r.path), {
      method: r.method,
      token: fam.token,
      parentKey: key,
      childId: fam.childId,
      body: {},
    });
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("child_mode_required");
  });
});

describe("停止中・退会した家庭は使えない（403）", () => {
  // 登録の途中（registering）は家庭がまだないので対象外
  const routes = protectedRoutes.filter((r) => !r.allowInactive && r.who !== "registering");
  it.each(routes.map((r) => [label(r), r] as const))("%s", async (_, r) => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    await (await admin()).query(
      "update app.households set status = 'suspended', suspended_at = now() where id = $1",
      [fam.householdId],
    );
    const res = await call(concrete(r.path), { method: r.method, token: fam.token, parentKey: key, body: {} });
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("household_inactive");
  });

  it("自分の状態を知るための GET /v1/me は呼べる", async () => {
    const fam = await newFamily();
    await (await admin()).query(
      "update app.households set status = 'withdrawn', withdrawn_at = now() where id = $1",
      [fam.householdId],
    );
    const res = await call("/v1/me", { token: fam.token });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { household: { status: string } }).household.status).toBe("withdrawn");
  });
});

describe("登録の終わっていない利用者", () => {
  it("トークンは正しくても、家庭がなければ 403", async () => {
    const res = await call("/v1/me", { token: await makeToken(crypto.randomUUID()) });
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("not_registered");
  });
});

describe("別の家庭のものは使えない", () => {
  it("他の家庭の保護者モードの鍵は使えない", async () => {
    const a = await newFamily();
    const b = await newFamily();
    const keyOfB = await enterParentMode(b);
    const res = await call("/v1/parent-mode", { method: "DELETE", token: a.token, parentKey: keyOfB });
    expect(res.status).toBe(403);
  });
});

describe("エンドポイントの一覧", () => {
  it("同じメソッドとパスが2回書かれていない", () => {
    const keys = ROUTES.map(label);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("一覧にないパスは 404（JSON で返す）", async () => {
    const res = await call("/v1/nothing");
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe("not_found");
  });
});
