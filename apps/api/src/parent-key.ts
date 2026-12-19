/**
 * 保護者モードの鍵と、PIN・復旧コード（D-051）のハッシュ（11 §2.4）。
 * どれもサーバーの秘密の値（PARENT_MODE_SECRET）を使った HMAC-SHA256。
 * 秘密の値を替えると、すべての鍵・PIN・復旧コードが無効になる（10 §9.4 の手順）。
 */

const encoder = new TextEncoder();

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

function toBase64Url(bytes: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(s: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(s.replaceAll("-", "+").replaceAll("_", "/"));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** PIN のハッシュ。保護者ごとに違う値になるよう、保護者の ID を混ぜる */
export async function hashPin(secret: string, guardianId: string, pin: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(`pin:${guardianId}:${pin}`));
  return toBase64Url(sig);
}

/** 復旧コード（D-051）のハッシュ。PIN と同じ作り */
export async function hashRecoveryCode(secret: string, guardianId: string, code: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(`recovery:${guardianId}:${code}`));
  return toBase64Url(sig);
}

/** 復旧コードが正しいか */
export async function verifyRecoveryCode(secret: string, guardianId: string, code: string, stored: string): Promise<boolean> {
  const sig = fromBase64Url(stored);
  if (!sig) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(secret), sig, encoder.encode(`recovery:${guardianId}:${code}`));
}

/** PIN が正しいか。比べるのに時間の差が出ないよう、HMAC の検証で比べる */
export async function verifyPin(secret: string, guardianId: string, pin: string, stored: string): Promise<boolean> {
  const sig = fromBase64Url(stored);
  if (!sig) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(secret), sig, encoder.encode(`pin:${guardianId}:${pin}`));
}

/** 保護者モードの鍵を作る：「セッションの ID.署名」。セッションの ID は DB に保存する */
export async function issueParentKey(secret: string, sessionId: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(`parent-mode:${sessionId}`));
  return `${sessionId}.${toBase64Url(sig)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 鍵の署名を確かめ、セッションの ID を返す。偽物なら null（DB は見ない） */
export async function readParentKey(secret: string, key: string): Promise<string | null> {
  const [sessionId, sigText, ...rest] = key.split(".");
  if (rest.length > 0 || !sessionId || !sigText || !UUID.test(sessionId)) return null;
  const sig = fromBase64Url(sigText);
  if (!sig) return null;
  const ok = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    sig,
    encoder.encode(`parent-mode:${sessionId}`),
  );
  return ok ? sessionId : null;
}
