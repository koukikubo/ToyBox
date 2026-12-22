/**
 * 使ってはいけない言葉（D-058 ①）。
 *
 * - おもちゃの名前・読み・説明（子供が書き、ほかの子供が読む）：相手を傷つける言葉・いやらしい言葉を止める
 * - 保護者どうしのメッセージ：上に加えて、SNS の ID・電話番号・メールアドレス・ホームページのアドレスを止める
 *
 * 画面（書いている途中に知らせる）と API（もう一度確かめて断る）の両方で使う。
 * 一覧に言葉を足すのは開発者だけ。すり抜けたものは通報と自動の一時停止（D-056）で受け止める。
 */

export type BlockedReason = "hurtful" | "obscene" | "contact";

/** 相手を傷つける言葉（そろえた後の形で書く。ひらがな・小文字） */
const HURTFUL = [
  "しんじまえ", "ころす", "ころしてやる", "ころされろ", "きえろ", "うざい", "うざっ", "きもい", "きしょい",
  "ばか", "あほ", "まぬけ", "のろま", "くず", "ぶす", "ぶさいく", "でぶ", "きちがい", "がいじ",
  "死ね", "死んで", "殺す", "殺して", "消えろ", "馬鹿", "阿呆", "屑", "糞",
  "fuck", "shit", "bitch", "idiot", "stupid",
];

/**
 * 言葉の頭でだけ止める言葉（ほかの言葉の中にふつうに出てくるため）。
 * 例：「たのしんで」の「しんで」、「やくそく」「かぞくそろって」の「くそ」、「かわいいしね」の「しね」
 */
const HURTFUL_AT_HEAD = ["しね", "しんで", "くそ"];

/** いやらしい言葉 */
const OBSCENE = [
  "せっくす", "えっち", "えろい", "えろほん", "えろどうが", "えろ本", "えろ動画", "ちんこ", "ちんぽ", "まんこ", "おっぱい", "ちくび",
  "おなにー", "ふぇら", "れいぷ", "いんらん", "ぽるの", "やりまん", "やりちん",
  "乳首", "性交", "強姦", "淫乱", "sex", "porn",
];

/**
 * 上の言葉を含むが、ふつうに使う言葉（そろえた後の形）。先に取り除いてから比べる。
 * 例：「かったばかり」の「ばか」、「くずれやすい」の「くず」
 */
const ALLOWED = [
  "ばかり", "ばかす", "ばかされ", "くずれ", "くずす", "くずし", "くずかご", "いとくず", "かみくず", "おがくず", "けずりくず",
  "まくずし", "ぶすっと", "かえろ", "いんすたんと", "instant",
];

const ALLOWED_NORMALIZED = ALLOWED.map((w) => normalizeForCheck(w));

/** SNS などの名前（メッセージだけで止める） */
const SNS = [
  "line", "らいん", "いんすた", "instagram", "insta", "twitter", "ついったー", "tiktok", "てぃっくとっく", "facebook", "ふぇいすぶっく",
  "discord", "でぃすこーど", "かかおとーく", "kakaotalk", "telegram", "skype", "すかいぷ", "snapchat",
];

/**
 * 比べる前にそろえる：全角と半角（NFKC）、大文字と小文字、カタカナとひらがな、小さい字と大きい字。
 * 空白・記号・長音は取り除く（「し ね」「し-ね」「しーね」をすり抜けさせない）。
 */
export function normalizeForCheck(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/[ぁぃぅぇぉっゃゅょゎ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 1))
    .replace(/[^\p{L}\p{N}]/gu, "")
    .replace(/ー/g, "");
}

const isLatin = (w: string) => /^[a-z]+$/.test(w);

/**
 * 英語の言葉は、言葉の頭で比べる（「https://example」の中の「sex」のように、言葉をまたいで当たらないように）。
 * 「s e x」のように1文字ずつ離して書いたものは、つないでから比べる
 */
function latinText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(?<![a-z])([a-z])[^a-z\p{L}\p{N}]+(?=[a-z](?![a-z]))/gu, "$1");
}

/**
 * 言葉の頭で比べる。空白や記号で区切った、それぞれのかたまりの頭と、文全体の頭を見る
 * （「し ね」のように1文字ずつ離して書いたものも、文の頭なら止める）
 */
function startsAny(text: string, words: readonly string[]): boolean {
  const heads = [normalizeForCheck(text), ...text.split(/[^\p{L}\p{N}ー]+/u).map(normalizeForCheck)];
  return words.some((w) => heads.some((h) => h.startsWith(w)));
}

function containsAny(text: string, words: readonly string[]): boolean {
  let s = normalizeForCheck(text);
  for (const w of ALLOWED_NORMALIZED) s = s.split(w).join("・");
  if (words.some((w) => !isLatin(w) && s.includes(normalizeForCheck(w)))) return true;
  let latin = latinText(text);
  for (const a of ALLOWED) if (isLatin(a)) latin = latin.split(a).join(" ");
  return words.some((w) => isLatin(w) && new RegExp(`(?<![a-z])${w}`).test(latin));
}

/** 連絡先（メールアドレス・ホームページのアドレス・電話番号・SNS の ID） */
function containsContact(text: string): boolean {
  const t = text.normalize("NFKC").toLowerCase();
  if (/[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+/.test(t)) return true; // メールアドレス
  if (/https?:|www\.|[a-z0-9-]+\.(com|net|org|jp|co|me|io|ly|info|biz|xyz|link|page|site)\b/.test(t)) return true; // アドレス
  if (/@[a-z0-9_.]{3,}/.test(t)) return true; // SNS の ID（@から始まる）
  // 電話番号：区切り（空白・ハイフン・かっこ・点）を除いて、10けた以上の数字が続く
  const digits = t.replace(/(?<=\d)[\s\-‐−ー().]+(?=\d)/g, "");
  if (/\d{10,}/.test(digits)) return true;
  // 漢数字や「ぜろきゅうぜろ」で書いた電話番号は、通報で受け止める
  return containsAny(text, SNS);
}

/** 使ってはいけない言葉が入っていれば、その種類を返す。メッセージでは連絡先も調べる */
export function findBlocked(text: string, opts: { contact?: boolean } = {}): BlockedReason | null {
  if (containsAny(text, HURTFUL) || startsAny(text, HURTFUL_AT_HEAD)) return "hurtful";
  if (containsAny(text, OBSCENE)) return "obscene";
  if (opts.contact && containsContact(text)) return "contact";
  return null;
}

/** 子供の画面に出す知らせ（ひらがな。NFR-US-02） */
export const BLOCKED_CHILD_MESSAGE: Record<Exclude<BlockedReason, "contact">, string> = {
  hurtful: "あいてが かなしくなる ことばは つかえないよ",
  obscene: "その ことばは つかえないよ",
};

/** 保護者の画面に出す知らせ */
export const BLOCKED_PARENT_MESSAGE: Record<BlockedReason, string> = {
  hurtful: "相手を傷つける言葉は送れません",
  obscene: "不適切な言葉は送れません",
  contact: "SNS の ID・電話番号・メールアドレス・ホームページのアドレスは送れません（外部への誘導は禁止です）",
};
