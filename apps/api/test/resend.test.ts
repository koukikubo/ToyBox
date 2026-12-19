import { describe, expect, it } from "vitest";
import { classify, createResendSender, RESEND_ENDPOINT } from "../src/resend";
import { nextQuotaReset } from "../src/jobs";

/** Resend での送信（D-050、https://resend.com/docs/api-reference/errors） */
describe("Resend への要求", () => {
  it("API キー、通知の ID（Idempotency-Key）、送信元・宛先・件名・本文を送る", async () => {
    const requests: Request[] = [];
    const sender = createResendSender("re_test_key", "Toy or Toy <noreply@example.com>", async (input, init) => {
      requests.push(new Request(input as string, init));
      return Response.json({ id: "email_1" });
    });
    const result = await sender.send({ to: "parent@example.com", subject: "件名", text: "本文" }, "outbox-id-1");
    expect(result).toBe("sent");
    const req = requests[0];
    expect(req.url).toBe(RESEND_ENDPOINT);
    expect(req.method).toBe("POST");
    expect(req.headers.get("Authorization")).toBe("Bearer re_test_key");
    expect(req.headers.get("Idempotency-Key")).toBe("outbox-id-1");
    expect(await req.json()).toEqual({
      from: "Toy or Toy <noreply@example.com>",
      to: ["parent@example.com"],
      subject: "件名",
      text: "本文",
    });
  });

  it("エラーの本文が JSON でなくても、状態コードで分ける", async () => {
    const sender = createResendSender("k", "f", async () => new Response("bad gateway", { status: 502 }));
    expect(await sender.send({ to: "a@example.com", subject: "s", text: "t" })).toBe("retry");
  });
});

describe("Resend の応答の分け方", () => {
  it.each([
    [429, "daily_quota_exceeded", "quota"],
    [429, "monthly_quota_exceeded", "quota"],
    [429, "rate_limit_exceeded", "retry"],
    [409, "concurrent_idempotent_requests", "retry"],
    [500, "internal_server_error", "retry"],
    [401, "missing_api_key", "retry"],
    [403, "invalid_api_key", "retry"],
    [422, "validation_error", "rejected"],
    [400, "invalid_idempotency_key", "rejected"],
  ] as const)("%i %s → %s", (status, name, expected) => {
    expect(classify(status, name)).toBe(expected);
  });
});

describe("上限が戻る時刻", () => {
  it.each([
    ["2027-01-10T23:59:00Z", "2027-01-11T00:05:00.000Z"],
    ["2027-01-31T00:00:00Z", "2027-02-01T00:05:00.000Z"],
    ["2027-12-31T15:00:00Z", "2028-01-01T00:05:00.000Z"],
  ])("%s → %s（次の UTC の0時）", (now, expected) => {
    expect(nextQuotaReset(new Date(now)).toISOString()).toBe(expected);
  });
});
