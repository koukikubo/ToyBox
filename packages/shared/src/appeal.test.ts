import { describe, expect, it } from "vitest";
import { availableUntilRange, catchphraseLabel, checkCatchphrase, jstDate, listingHint } from "./appeal";

/** ひとこと・ヒント（D-059） */
const today = new Date("2026-12-22T10:00:00+09:00");

describe("ひとこと", () => {
  it("おもちゃの状態と合わないものは選べない", () => {
    expect(checkCatchphrase("like_new", "used", null, today)).toEqual({ problem: "condition_mismatch" });
    expect(checkCatchphrase("like_new", "like_new", null, today)).toEqual({ availableUntil: null });
    expect(checkCatchphrase("loved", "used", null, today)).toEqual({ availableUntil: null });
    expect(checkCatchphrase(null, "used", "2026-12-25", today)).toEqual({ availableUntil: null });
  });

  it("「まで！」は、あしたから30日先までの日が要る（日本時間）", () => {
    expect(availableUntilRange(today)).toEqual({ min: "2026-12-23", max: "2027-01-21" });
    expect(checkCatchphrase("until", "good", null, today)).toEqual({ problem: "date_required" });
    expect(checkCatchphrase("until", "good", "12/25", today)).toEqual({ problem: "date_required" });
    expect(checkCatchphrase("until", "good", "2026-12-22", today)).toEqual({ problem: "date_out_of_range" });
    expect(checkCatchphrase("until", "good", "2027-01-22", today)).toEqual({ problem: "date_out_of_range" });
    expect(checkCatchphrase("until", "good", "2027-01-21", today)).toEqual({ availableUntil: "2027-01-21" });
    // ほかのひとことでは、日は残さない
    expect(checkCatchphrase("with_box", "good", "2026-12-25", today)).toEqual({ availableUntil: null });
  });

  it("日本時間の日付", () => {
    expect(jstDate(new Date("2026-12-22T15:00:00Z"))).toBe("2026-12-23");
    expect(jstDate(new Date("2026-12-22T14:59:00Z"))).toBe("2026-12-22");
  });

  it("表示", () => {
    expect(catchphraseLabel("like_new", null)).toBe("【ほぼ しんぴん！】");
    expect(catchphraseLabel("until", "2027-01-05")).toBe("【1/5まで！】");
  });
});

describe("ヒント", () => {
  const base = { status: "published" as const, publishedAt: "2026-12-18T00:00:00Z", favoriteCount: 0, requestCount: 0 };
  it("公開して3日たっても反応がなければ出す", () => {
    expect(listingHint(base, today)).toBe("try_photo");
    expect(listingHint({ ...base, favoriteCount: 2 }, today)).toBe("try_catchphrase");
    expect(listingHint({ ...base, favoriteCount: 2, requestCount: 1 }, today)).toBeNull();
    expect(listingHint({ ...base, publishedAt: "2026-12-21T00:00:00Z" }, today)).toBeNull();
    expect(listingHint({ ...base, status: "reserved" }, today)).toBeNull();
  });
});
