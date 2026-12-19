import type { Email, EmailSender, EmailResult } from "./email";

/**
 * Resend でメールを送る（ADR-08、D-050）。
 * - POST https://api.resend.com/emails。API キーは Workers の秘密の設定（RESEND_API_KEY）だけに置く
 * - Idempotency-Key に通知の ID を入れ、送り直しても2通届かないようにする（キーは24時間有効）
 * - 無料プランは1日100通・月3,000通。使い切ったら 429（daily_quota_exceeded / monthly_quota_exceeded）。
 *   Resend は送り直さないので、こちらでリセット（UTC の0時）まで待つ
 */
export const RESEND_ENDPOINT = "https://api.resend.com/emails";

export function createResendSender(apiKey: string, from: string, fetcher: typeof fetch = fetch): EmailSender {
  return {
    async send(email: Email, idempotencyKey?: string): Promise<EmailResult> {
      const res = await fetcher(RESEND_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          ...(idempotencyKey && { "Idempotency-Key": idempotencyKey }),
        },
        body: JSON.stringify({ from, to: [email.to], subject: email.subject, text: email.text }),
      });
      if (res.ok) return "sent";
      const name = await errorName(res);
      return classify(res.status, name);
    },
  };
}

async function errorName(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { name?: unknown };
    return typeof body.name === "string" ? body.name : "";
  } catch {
    return "";
  }
}

/** Resend の応答を、送り直すかどうかに分ける（https://resend.com/docs/api-reference/errors） */
export function classify(status: number, name: string): EmailResult {
  if (status === 429 && (name === "daily_quota_exceeded" || name === "monthly_quota_exceeded")) return "quota";
  // 回数の制限・同時の同じキー・Resend の障害：時間をおいて送り直す
  if (status === 429 || status === 409 || status >= 500) return "retry";
  // API キーや送信元の設定の誤り：設定を直せば送れるので、あきらめずに送り直す（ログで気づけるようにする）
  if (status === 401 || status === 403) {
    console.error("email_provider_auth_error", status);
    return "retry";
  }
  // 宛先の誤りなど、送り直しても送れないもの
  return "rejected";
}
