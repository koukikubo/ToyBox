import { describe, expect, it } from "vitest";
import { AFTER_LOGIN_SECONDS, PIN_MAX_FAILURES } from "../src/app";
import { admin, call, enterParentMode, errorCode, makeToken, newFamily, TEST_PIN } from "./support";

/** 保護者モード（11 §2.4、D-043、13 §4.4 の API-SEC-02、§4.5 の PIN） */

const WRONG_PIN = "0000";

async function tryPin(token: string, pin: string) {
  return call("/v1/parent-mode", { method: "POST", token, body: { pin } });
}

async function me(token: string, parentKey?: string) {
  const res = await call("/v1/me", { token, parentKey });
  return (await res.json()) as { mode: string };
}

describe("PIN で保護者モードに入る", () => {
  it("正しい PIN で鍵がもらえ、鍵があると保護者モードになる", async () => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    expect((await me(fam.token, key)).mode).toBe("parent");
    expect((await me(fam.token)).mode).toBe("child");
  });

  it("PIN の形が違うと 400", async () => {
    const fam = await newFamily();
    for (const pin of ["123", "12345", "abcd", ""]) {
      const res = await tryPin(fam.token, pin);
      expect(res.status, pin).toBe(400);
    }
  });

  it(`${PIN_MAX_FAILURES - 1}回続けて間違えても、次に正しければ入れる。回数は戻る`, async () => {
    const fam = await newFamily();
    for (let i = 0; i < PIN_MAX_FAILURES - 1; i++) {
      const res = await tryPin(fam.token, WRONG_PIN);
      expect(await errorCode(res)).toBe("pin_incorrect");
    }
    expect((await tryPin(fam.token, TEST_PIN)).status).toBe(200);
    const { rows } = await (await admin()).query("select pin_failed_count from app.guardians where id = $1", [
      fam.guardianId,
    ]);
    expect(rows[0].pin_failed_count).toBe(0);
  });

  it(`${PIN_MAX_FAILURES}回続けて間違えると、正しい PIN でも入れない（API-SEC-02）`, async () => {
    const fam = await newFamily();
    for (let i = 0; i < PIN_MAX_FAILURES - 1; i++) await tryPin(fam.token, WRONG_PIN);
    expect(await errorCode(await tryPin(fam.token, WRONG_PIN))).toBe("pin_locked");
    expect(await errorCode(await tryPin(fam.token, TEST_PIN))).toBe("pin_locked");
  });

  it("同時に間違えても、回数が数え漏れない", async () => {
    const fam = await newFamily();
    await Promise.all(Array.from({ length: PIN_MAX_FAILURES }, () => tryPin(fam.token, WRONG_PIN)));
    expect(await errorCode(await tryPin(fam.token, TEST_PIN))).toBe("pin_locked");
  });
});

describe("パスキーでログインした直後（D-046、D-051）", () => {
  it("PIN なしで保護者モードに入れ、PIN の失敗の回数も戻る", async () => {
    const fam = await newFamily();
    for (let i = 0; i < PIN_MAX_FAILURES; i++) await tryPin(fam.token, WRONG_PIN);
    const fresh = await makeToken(fam.authUserId, { passkeyLoginSecondsAgo: 10 });
    const res = await call("/v1/parent-mode", { method: "POST", token: fresh, body: { afterLogin: true } });
    expect(res.status).toBe(200);
    expect((await tryPin(fam.token, TEST_PIN)).status).toBe(200);
  });

  it(`ログインから${AFTER_LOGIN_SECONDS}秒を過ぎていたら PIN が必要`, async () => {
    const fam = await newFamily();
    const old = await makeToken(fam.authUserId, { passkeyLoginSecondsAgo: AFTER_LOGIN_SECONDS + 30 });
    const res = await call("/v1/parent-mode", { method: "POST", token: old, body: { afterLogin: true } });
    expect(await errorCode(res)).toBe("recent_login_required");
  });

  it.each(["password", "otp", "magiclink"])("パスキー以外（%s）でのログインの直後は PIN が必要", async (method) => {
    const fam = await newFamily();
    const token = await makeToken(fam.authUserId, { passkeyLoginSecondsAgo: 10, amrMethod: method });
    const res = await call("/v1/parent-mode", { method: "POST", token, body: { afterLogin: true } });
    expect(await errorCode(res)).toBe("recent_login_required");
  });

  it("ログインのあとに子供モードへ切り替えていたら、ログインの直後でも PIN が必要（D-054）", async () => {
    const fam = await newFamily();
    const fresh = await makeToken(fam.authUserId, { passkeyLoginSecondsAgo: 10 });
    const enter = await call("/v1/parent-mode", { method: "POST", token: fresh, body: { afterLogin: true } });
    const { parentModeKey } = (await enter.json()) as { parentModeKey: string };
    expect((await call("/v1/parent-mode", { method: "DELETE", token: fresh, parentKey: parentModeKey })).status).toBe(204);
    const again = await call("/v1/parent-mode", { method: "POST", token: fresh, body: { afterLogin: true } });
    expect(await errorCode(again)).toBe("recent_login_required");
    expect((await tryPin(fresh, TEST_PIN)).status).toBe(200);
  });

  it("子供モードへ切り替えたあとに、パスキーでログインし直せば PIN なしで入れる", async () => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    expect((await call("/v1/parent-mode", { method: "DELETE", token: fam.token, parentKey: key })).status).toBe(204);
    await (await admin()).query("update app.guardians set parent_mode_left_at = now() - interval '1 minute' where id = $1", [
      fam.guardianId,
    ]);
    const fresh = await makeToken(fam.authUserId, { passkeyLoginSecondsAgo: 10 });
    const res = await call("/v1/parent-mode", { method: "POST", token: fresh, body: { afterLogin: true } });
    expect(res.status).toBe(200);
  });

  it("トークンにログインの方法と時刻（amr）がなければ PIN が必要", async () => {
    const fam = await newFamily();
    const res = await call("/v1/parent-mode", { method: "POST", token: fam.token, body: { afterLogin: true } });
    expect(await errorCode(res)).toBe("recent_login_required");
  });
});

describe("鍵の期限と無効化", () => {
  it("最後の操作から30分で切れる（DB の期限を過去にして確かめる）", async () => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    await (await admin()).query(
      "update app.guardians set parent_mode_expires_at = now() - interval '1 second' where id = $1",
      [fam.guardianId],
    );
    expect((await me(fam.token, key)).mode).toBe("child");
  });

  it("操作するたびに、期限が今から30分に延びる", async () => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    await (await admin()).query(
      "update app.guardians set parent_mode_expires_at = now() + interval '1 minute' where id = $1",
      [fam.guardianId],
    );
    await me(fam.token, key);
    const { rows } = await (await admin()).query<{ minutes: number }>(
      "select extract(epoch from parent_mode_expires_at - now()) / 60 as minutes from app.guardians where id = $1",
      [fam.guardianId],
    );
    expect(Number(rows[0].minutes)).toBeGreaterThan(29);
  });

  it("子供モードに切り替えると、その鍵はサーバー側で使えなくなる", async () => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    expect((await call("/v1/parent-mode", { method: "DELETE", token: fam.token, parentKey: key })).status).toBe(204);
    expect((await me(fam.token, key)).mode).toBe("child");
  });

  it("新しい鍵をもらうと、前の鍵は使えない（有効な鍵は1つだけ）", async () => {
    const fam = await newFamily();
    const first = await enterParentMode(fam);
    const second = await enterParentMode(fam);
    expect((await me(fam.token, first)).mode).toBe("child");
    expect((await me(fam.token, second)).mode).toBe("parent");
  });

  it("書き換えた鍵は使えない", async () => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    const [sessionId, sig] = key.split(".");
    const tampered = `${sessionId}.${sig.slice(0, -2)}${sig.endsWith("AA") ? "BB" : "AA"}`;
    expect((await me(fam.token, tampered)).mode).toBe("child");
    expect((await me(fam.token, `${crypto.randomUUID()}.${sig}`)).mode).toBe("child");
  });
});

describe("PIN を変える", () => {
  it("保護者モードで変えられ、新しい PIN で入れる", async () => {
    const fam = await newFamily();
    const key = await enterParentMode(fam);
    const res = await call("/v1/me/pin", { method: "PUT", token: fam.token, parentKey: key, body: { pin: "7351" } });
    expect(res.status).toBe(204);
    expect(await errorCode(await tryPin(fam.token, TEST_PIN))).toBe("pin_incorrect");
    expect((await tryPin(fam.token, "7351")).status).toBe(200);
  });
});
