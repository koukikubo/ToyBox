import type { ListingStatus, ToyCondition } from "./types";

/**
 * 子供が「どう書けば人に届くか」と「人の役に立つと自分もうれしい」を学ぶ仕組み（D-059）。
 * ① ひとこと（キャッチコピー）：決まった言葉から選ぶ。自由には書かせない
 * ② わたしの おもちゃの「すき」と「こうかんしたい」の数と、ヒント
 * ③ 交換が終わったあとの「ありがとう」：決まったことばとスタンプから選ぶ
 */

const ALL_CONDITIONS: readonly ToyCondition[] = ["like_new", "good", "used"];

/** ① ひとこと。conditions に合わない状態のおもちゃには選べない（使い込んだおもちゃに「ほぼ しんぴん！」など） */
export const CATCHPHRASES = {
  like_new: { text: "ほぼ しんぴん！", conditions: ["like_new"] },
  all_parts: { text: "ぶひんは ぜんぶ あるよ！", conditions: ALL_CONDITIONS },
  with_box: { text: "はこも ついてるよ！", conditions: ALL_CONDITIONS },
  loved: { text: "だいじに あそんだよ", conditions: ALL_CONDITIONS },
  for_little: { text: "ちいさい こに おすすめ", conditions: ALL_CONDITIONS },
  for_big: { text: "おおきい こに おすすめ", conditions: ALL_CONDITIONS },
  together: { text: "みんなで あそべるよ", conditions: ALL_CONDITIONS },
  /** 「○/○まで！」。その日がすぎたら、本当に自動で取り下げる */
  until: { text: "まで！", conditions: ALL_CONDITIONS },
} as const satisfies Record<string, { text: string; conditions: readonly ToyCondition[] }>;

export type CatchphraseKey = keyof typeof CATCHPHRASES;
export const CATCHPHRASE_KEYS = Object.keys(CATCHPHRASES) as CatchphraseKey[];

/** 「○/○まで！」で選べる日：あしたから30日先まで（日本時間） */
export const AVAILABLE_UNTIL_MAX_DAYS = 30;

/** 日本時間の日付（YYYY-MM-DD） */
export function jstDate(d: Date): string {
  return new Date(d.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 「○/○まで！」で選べる日の範囲（日本時間の YYYY-MM-DD） */
export function availableUntilRange(today: Date): { min: string; max: string } {
  const t = jstDate(today);
  return { min: addDays(t, 1), max: addDays(t, AVAILABLE_UNTIL_MAX_DAYS) };
}

export type CatchphraseProblem = "condition_mismatch" | "date_required" | "date_out_of_range";

/**
 * ひとことと状態・日付を確かめる。問題がなければ、残す日付（「まで！」でなければ null）を返す。
 * 画面（選べないものを出さない）と API（断る）の両方で使う
 */
export function checkCatchphrase(
  key: CatchphraseKey | null,
  condition: ToyCondition,
  availableUntil: string | null | undefined,
  today: Date,
): { availableUntil: string | null } | { problem: CatchphraseProblem } {
  if (key === null) return { availableUntil: null };
  if (!(CATCHPHRASES[key].conditions as readonly ToyCondition[]).includes(condition)) return { problem: "condition_mismatch" };
  if (key !== "until") return { availableUntil: null };
  if (!availableUntil || !/^\d{4}-\d{2}-\d{2}$/.test(availableUntil)) return { problem: "date_required" };
  const { min, max } = availableUntilRange(today);
  if (availableUntil < min || availableUntil > max) return { problem: "date_out_of_range" };
  return { availableUntil };
}

/** ひとことの表示（例：【ほぼ しんぴん！】【12/25まで！】） */
export function catchphraseLabel(key: CatchphraseKey, availableUntil: string | null): string {
  if (key === "until" && availableUntil) {
    const [, m, d] = availableUntil.split("-").map(Number);
    return `【${m}/${d}${CATCHPHRASES.until.text}】`;
  }
  return `【${CATCHPHRASES[key].text}】`;
}

export const CATCHPHRASE_CHILD_MESSAGE: Record<CatchphraseProblem, string> = {
  condition_mismatch: "おもちゃの ようすと あわない ひとことだよ",
  date_required: "いつまでか えらんでね",
  date_out_of_range: `あしたから ${AVAILABLE_UNTIL_MAX_DAYS}にち さきまでで えらんでね`,
};

export const CATCHPHRASE_PARENT_MESSAGE: Record<CatchphraseProblem, string> = {
  condition_mismatch: "おもちゃの状態と合わないひとことです",
  date_required: "期限の日を選んでください",
  date_out_of_range: `期限は、あしたから${AVAILABLE_UNTIL_MAX_DAYS}日先までで選んでください`,
};

// ---------------------------------------------------------------
// ② すき・こうかんしたい の数と、ヒント
// ---------------------------------------------------------------

/** 公開してから、ヒントを出すまでの日数 */
export const HINT_AFTER_DAYS = 3;

export type ListingHint = "try_photo" | "try_catchphrase";

/**
 * わたしの おもちゃのヒント。公開して3日たっても反応がなければ、書き方や写真を変えてみるよう促す
 * - 「すき」も「こうかんしたい」もない → 写真
 * - 「すき」はあるが「こうかんしたい」がない → ひとこと
 */
export function listingHint(
  l: { status: ListingStatus; publishedAt: string | null; favoriteCount: number; requestCount: number },
  now: Date,
): ListingHint | null {
  if (l.status !== "published" || !l.publishedAt) return null;
  if (now.getTime() - new Date(l.publishedAt).getTime() < HINT_AFTER_DAYS * 24 * 60 * 60 * 1000) return null;
  if (l.requestCount > 0) return null;
  return l.favoriteCount === 0 ? "try_photo" : "try_catchphrase";
}

export const LISTING_HINT_TEXT: Record<ListingHint, string> = {
  try_photo: "あかるい ところで しゃしんを とりなおすと、みてもらえるかも（おうちのひとと）",
  try_catchphrase: "「すき」の ひとが いるよ！ ひとことを かえてみよう（おうちのひとと）",
};

// ---------------------------------------------------------------
// ③ ありがとう
// ---------------------------------------------------------------

export const THANKS_STAMPS = {
  heart: "💖",
  star: "🌟",
  flower: "🌷",
  smile: "😊",
  thumbs: "👍",
  gift: "🎁",
} as const;
export type ThanksStamp = keyof typeof THANKS_STAMPS;

export const THANKS_PHRASES = {
  thank_you: "ありがとう！",
  take_care: "だいじに するね",
  happy: "うれしかったよ",
  enjoy: "たのしんでね",
} as const;
export type ThanksPhrase = keyof typeof THANKS_PHRASES;
