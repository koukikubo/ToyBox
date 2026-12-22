import { describe, expect, it } from "vitest";
import { findBlocked, normalizeForCheck } from "./words";

/** 使ってはいけない言葉（D-058 ①） */
describe("そろえ方", () => {
  it("全角と半角・カタカナとひらがな・空白や記号・長音をそろえる", () => {
    expect(normalizeForCheck("シ ネ")).toBe("しね");
    expect(normalizeForCheck("ｼ-ﾈ")).toBe("しね");
    expect(normalizeForCheck("しーね！")).toBe("しね");
    expect(normalizeForCheck("ＦＵＣＫ")).toBe("fuck");
  });
});

describe("おもちゃの名前・説明", () => {
  it.each([
    ["しね", "hurtful"],
    ["お前 しね", "hurtful"],
    ["し ね", "hurtful"],
    ["しんでしまえ", "hurtful"],
    ["くそったれ", "hurtful"],
    ["お前 バカ", "hurtful"],
    ["ば　か", "hurtful"],
    ["死ね", "hurtful"],
    ["キモい", "hurtful"],
    ["エッチ", "obscene"],
    ["おっぱい", "obscene"],
    ["S E X", "obscene"],
  ])("「%s」は止める（%s）", (text, reason) => {
    expect(findBlocked(text)).toBe(reason);
  });

  it.each([
    "かったばかりの ミニカー",
    "ブロックが くずれやすい",
    "ばいきんまんの にんぎょう",
    "しんかんせん",
    "ころころ ころがる ボール",
    "いえに かえろう",
    "ゲーム・パズル",
    "新幹線のおもちゃ",
    "インスタントカメラ",
    "たのしんで あそんでね",
    "やくそくの じかんに いきます",
    "かぞくそろって いきます",
    "かわいいしね、だいじに してね",
    "",
  ])("「%s」は止めない", (text) => {
    expect(findBlocked(text)).toBeNull();
  });

  it("名前・説明では、連絡先は調べない", () => {
    expect(findBlocked("090-1234-5678")).toBeNull();
  });
});

describe("保護者どうしのメッセージ（連絡先も止める）", () => {
  it.each([
    "電話は 090-1234-5678 です",
    "０９０（１２３４）５６７８",
    "03 1234 5678",
    "mail: toy.parent@example.com",
    "https://example.com を見てください",
    "www.example.jp",
    "example.com",
    "LINE 交換しましょう",
    "ラインで",
    "インスタの @toy_mama に",
    "DMはTwitterで",
  ])("「%s」は止める", (text) => {
    expect(findBlocked(text, { contact: true })).toBe("contact");
  });

  it.each([
    "12/25 の 10:00 に ○○駅の改札で",
    "よろしくお願いします。当日は 2 人で行きます",
    "1234567 番の出口",
    "インスタントカメラも持っていきます",
  ])("「%s」は止めない", (text) => {
    expect(findBlocked(text, { contact: true })).toBeNull();
  });

  it("傷つける言葉は、連絡先より先に知らせる", () => {
    expect(findBlocked("ばか 090-1234-5678", { contact: true })).toBe("hurtful");
  });
});

describe("英語の言葉", () => {
  it("言葉の頭で比べる", () => {
    expect(findBlocked("Sussex の おもちゃ")).toBeNull();
    expect(findBlocked("fucking")).toBe("hurtful");
    expect(findBlocked("instant camera", { contact: true })).toBeNull();
    expect(findBlocked("insta で", { contact: true })).toBe("contact");
    expect(findBlocked("online で", { contact: true })).toBeNull();
  });
});
