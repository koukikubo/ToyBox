import {
  BLOCKED_CHILD_MESSAGE,
  BLOCKED_PARENT_MESSAGE,
  checkNameReading,
  findBlocked,
  NAME_READING_CHILD_MESSAGE,
  NAME_READING_PARENT_MESSAGE,
} from "@toy/shared";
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

/** おもちゃの名前のよみがな（D-058 ②、D-063）。確かめ方は shared の checkNameReading。ここでは 400 に変えるだけ */
export function nameReadingFor(name: string, reading: string | undefined, audience: Audience): string {
  const r = checkNameReading(name, reading);
  if ("problem" in r) {
    throw errors.invalid({ nameReading: (audience === "child" ? NAME_READING_CHILD_MESSAGE : NAME_READING_PARENT_MESSAGE)[r.problem] });
  }
  return r.reading;
}
