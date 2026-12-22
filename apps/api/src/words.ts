import { BLOCKED_CHILD_MESSAGE, BLOCKED_PARENT_MESSAGE, findBlocked, hasKanji, isValidReading } from "@toy/shared";
import { errors } from "./errors";

type Audience = "child" | "parent";

/**
 * 使ってはいけない言葉が入っていたら、項目ごとの知らせを付けて 400 で断る（D-058 ①）。
 * 画面でも書いている途中に知らせるが、ここでもう一度確かめる。メッセージでは連絡先も止める
 */
export function rejectBlockedWords(fields: Record<string, string | undefined>, audience: Audience, opts: { contact?: boolean } = {}) {
  const bad: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!value) continue;
    const reason = findBlocked(value, opts);
    if (!reason) continue;
    bad[key] = audience === "child" && reason !== "contact" ? BLOCKED_CHILD_MESSAGE[reason] : BLOCKED_PARENT_MESSAGE[reason];
  }
  if (Object.keys(bad).length > 0) throw errors.invalid(bad);
}

/**
 * おもちゃの名前のよみがな（D-058 ②）。名前に漢字があれば必ず入れてもらい、なければ空にする
 */
export function nameReadingFor(name: string, reading: string | undefined, audience: Audience): string {
  if (!hasKanji(name)) return "";
  const r = reading?.trim() ?? "";
  if (!r) {
    throw errors.invalid({
      nameReading: audience === "child" ? "かんじを つかったら、よみがなも いれてね" : "名前に漢字を使うときは、よみがなも入れてください",
    });
  }
  if (!isValidReading(r)) {
    throw errors.invalid({
      nameReading: audience === "child" ? "よみがなは ひらがなか カタカナで いれてね" : "よみがなは、ひらがなかカタカナで入れてください",
    });
  }
  return r;
}
