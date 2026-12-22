import { describe, expect, it } from "vitest";
import { call, errorCode, fixtures, newFamily } from "./support";

describe("GET /v1/me", () => {
  it("自分の家庭と子供を返す", async () => {
    const fam = await newFamily();
    const res = await call("/v1/me", { token: fam.token });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      household: { id: string; status: string };
      children: { id: string; birthMonth: string }[];
    };
    expect(body.household).toMatchObject({ id: fam.householdId, status: "active" });
    expect(body.children).toEqual([expect.objectContaining({ id: fam.childId, birthMonth: "2019-04" })]);
  });

  it("他の家庭の子供は入らない", async () => {
    const fam = await newFamily();
    await (await fixtures()).family();
    const res = await call("/v1/children", { token: fam.token });
    const body = (await res.json()) as { items: { id: string }[] };
    expect(body.items.map((c) => c.id)).toEqual([fam.childId]);
  });
});

describe("エラーの形（11 §3.3）", () => {
  it("JSON でない本文は 400", async () => {
    const fam = await newFamily();
    const res = await call("/v1/parent-mode", { method: "POST", token: fam.token, body: "{not json" });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe("invalid_request");
  });

  it("入力の誤りは、項目ごとの理由を返す", async () => {
    const fam = await newFamily();
    const res = await call("/v1/parent-mode", { method: "POST", token: fam.token, body: { pin: "12" } });
    const body = (await res.json()) as { error: { fields: Record<string, string> } };
    expect(Object.keys(body.error.fields).length).toBeGreaterThan(0);
  });
});

describe("CORS", () => {
  it("画面のドメインだけを許可する", async () => {
    const ok = await call("/v1/regions", { headers: { Origin: "https://app.test" } });
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe("https://app.test");
    const ng = await call("/v1/regions", { headers: { Origin: "https://evil.test" } });
    expect(ng.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});

describe("GET /health（ADR-09）", () => {
  it("ログインなしで呼べて、DB まで届けば ok だけを返す", async () => {
    const res = await call("/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
