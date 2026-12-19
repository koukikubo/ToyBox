import { describe, expect, it } from "vitest";
import { hashRecoveryCode } from "../src/parent-key";
import { newRecoveryCode, normalizeRecoveryCode } from "../src/recovery";
import { admin, call, enterParentMode, errorCode, newFamily, supabaseLog, testEnv, type TestFamily } from "./support";

/** パスキーをなくしたときの復旧（D-051） */

async function withRecovery(fam: TestFamily) {
  const email = `rec${fam.householdId.slice(0, 8)}@example.com`;
  const code = newRecoveryCode();
  await (await admin()).query("update app.guardians set email = $2, recovery_code_hash = $3 where id = $1", [
    fam.guardianId,
    email,
    await hashRecoveryCode(testEnv.PARENT_MODE_SECRET, fam.guardianId, code),
  ]);
  return { email, code };
}

function recover(email: string, recoveryCode: string) {
  return call("/v1/recovery", { method: "POST", body: { email, recoveryCode } });
}

describe("復旧コードの形", () => {
  it("20文字を5文字ずつ区切る。見まちがえやすい文字は使わない。毎回ちがう", () => {
    const codes = Array.from({ length: 50 }, newRecoveryCode);
    for (const c of codes) expect(c).toMatch(/^[2-9A-HJKMNP-TV-Z]{5}(-[2-9A-HJKMNP-TV-Z]{5}){3}$/);
    expect(new Set(codes).size).toBe(50);
  });

  it("小文字・空白・ハイフンなしでも同じコードとして読む。形が違えば null", () => {
    const c = newRecoveryCode();
    expect(normalizeRecoveryCode(c.toLowerCase().replace(/-/g, " "))).toBe(c);
    expect(normalizeRecoveryCode(c.replace(/-/g, ""))).toBe(c);
    expect(normalizeRecoveryCode(c.slice(0, -1))).toBeNull();
    expect(normalizeRecoveryCode(c.slice(0, -1) + "0")).toBeNull();
  });
});

describe("ログインし直す（POST /v1/recovery）", () => {
  it("メールアドレスと復旧コードが合えば、トークンと新しい復旧コードを返し、前のパスキーを消し、保護者モードを終える", async () => {
    const fam = await newFamily();
    const { email, code } = await withRecovery(fam);
    const key = await enterParentMode(fam);

    const res = await recover(email.toUpperCase(), code.toLowerCase());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tokenHash: string; recoveryCode: string };
    expect(body.tokenHash).toMatch(/^hashed-/);
    expect(body.recoveryCode).not.toBe(code);

    // 前のパスキー（偽物の Supabase では2つ）を消した
    const log = await supabaseLog();
    expect(log.deletedPasskeys.filter((p) => p.startsWith(`${fam.authUserId}/`))).toHaveLength(2);
    // 保護者モードの鍵は使えない
    const me = await call("/v1/me", { token: fam.token, parentKey: key });
    expect(((await me.json()) as { mode: string }).mode).toBe("child");

    // 使った復旧コードはもう使えない。新しいコードは使える
    expect(await errorCode(await recover(email, code))).toBe("recovery_failed");
    expect((await recover(email, body.recoveryCode)).status).toBe(200);
  });

  it("復旧コードが違う・メールアドレスが違う・形が違う・退会した家庭は、同じ 422", async () => {
    const fam = await newFamily();
    const { email, code } = await withRecovery(fam);
    const responses = [
      await recover(email, newRecoveryCode()),
      await recover(`nobody${crypto.randomUUID().slice(0, 8)}@example.com`, code),
      await recover(email, "abc"),
    ];
    const withdrawn = await newFamily();
    const w = await withRecovery(withdrawn);
    await (await admin()).query("update app.households set status = 'withdrawn', withdrawn_at = now() where id = $1", [
      withdrawn.householdId,
    ]);
    responses.push(await recover(w.email, w.code));
    for (const r of responses) {
      expect(r.status).toBe(422);
      expect(((await r.json()) as { error: unknown }).error).toEqual({
        code: "recovery_failed",
        message: "メールアドレスか復旧コードを確かめてください",
      });
    }
  });

  it("同じ復旧コードで同時に試しても、成功するのは1回だけ", async () => {
    const fam = await newFamily();
    const { email, code } = await withRecovery(fam);
    const results = await Promise.all(Array.from({ length: 4 }, () => recover(email, code)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 422)).toHaveLength(3);
  });

  it("ログインのトークンを作れないときは 503 で、復旧コードは変えない", async () => {
    const fam = await newFamily();
    const { code } = await withRecovery(fam);
    const email = `linkdown@${fam.householdId.slice(0, 8)}.example.com`;
    await (await admin()).query("update app.guardians set email = $2 where id = $1", [fam.guardianId, email]);
    expect((await recover(email, code)).status).toBe(503);
    await (await admin()).query("update app.guardians set email = $2 where id = $1", [fam.guardianId, `ok-${email}`]);
    expect((await recover(`ok-${email}`, code)).status).toBe(200);
  });
});
