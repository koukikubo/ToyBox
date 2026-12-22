import { describe, expect, it } from "vitest";
import { checkNameReading, hasKanji, isValidReading, KANJI_BY_GRADE, kanjiGrade, needsReading, schoolGrade } from "./kanji";

/** ふりがな（D-058 ②） */
describe("学年別漢字配当表", () => {
  it("1年生から6年生まで、80・160・200・202・193・191字、重なりなし（合わせて1026字）", () => {
    expect(KANJI_BY_GRADE.map((g) => [...g].length)).toEqual([80, 160, 200, 202, 193, 191]);
    expect(new Set(KANJI_BY_GRADE.join("")).size).toBe(1026);
  });

  it("2020年の改訂で4年生に入った、都道府県の漢字", () => {
    for (const ch of "茨媛岡潟岐熊香佐埼崎滋鹿縄井沖栃奈梨阪阜") expect(kanjiGrade(ch)).toBe(4);
  });

  it("表にない漢字は中学校から（7）", () => {
    expect(kanjiGrade("一")).toBe(1);
    expect(kanjiGrade("幹")).toBe(5);
    expect(kanjiGrade("縫")).toBe(7);
  });
});

describe("学年", () => {
  const at = (iso: string) => new Date(iso);
  it("4月から次の3月までに生まれた子が同じ学年。学年は4月に上がる（日本時間）", () => {
    // 2018年4月〜2019年3月生まれは、2025年4月に1年生
    expect(schoolGrade("2018-04", at("2025-04-01T00:00:00+09:00"))).toBe(1);
    expect(schoolGrade("2019-03", at("2025-04-01T00:00:00+09:00"))).toBe(1);
    expect(schoolGrade("2019-04", at("2025-04-01T00:00:00+09:00"))).toBe(0);
    expect(schoolGrade("2018-04", at("2025-03-31T23:59:00+09:00"))).toBe(0);
    expect(schoolGrade("2018-04", at("2026-12-22T00:00:00+09:00"))).toBe(2);
    expect(schoolGrade("2014-05", at("2026-12-22T00:00:00+09:00"))).toBe(6);
    expect(schoolGrade("2022-01", at("2026-12-22T00:00:00+09:00"))).toBe(0);
  });
});

describe("読みを出すか", () => {
  it("いまの学年で習う漢字と、まだ習っていない漢字があれば出す", () => {
    expect(needsReading("ミニカー", 0)).toBe(false);
    expect(needsReading("山の絵本", 0)).toBe(true);
    expect(needsReading("山", 1)).toBe(true);
    expect(needsReading("山", 2)).toBe(false);
    // 新（2年）幹（5年）線（2年）
    expect(needsReading("新幹線", 3)).toBe(true);
    expect(needsReading("新幹線", 6)).toBe(false);
    expect(needsReading("縫いぐるみ", 7)).toBe(true);
  });

  it("漢字があるか", () => {
    expect(hasKanji("ぬいぐるみ")).toBe(false);
    expect(hasKanji("赤いくるま")).toBe(true);
  });

  it("読みに使える文字", () => {
    expect(isValidReading("しんかんせん の おもちゃ")).toBe(true);
    expect(isValidReading("ドクターイエロー 923")).toBe(true);
    expect(isValidReading("新かんせん")).toBe(false);
    expect(isValidReading("")).toBe(false);
  });
});

describe("名前とよみがな（D-063）", () => {
  it("漢字があれば必須で、ひらがな・カタカナだけ。なければ空で残す", () => {
    expect(checkNameReading("でんしゃ", "でんしゃ")).toEqual({ reading: "" });
    expect(checkNameReading("新幹線", undefined)).toEqual({ problem: "required" });
    expect(checkNameReading("新幹線", "  ")).toEqual({ problem: "required" });
    expect(checkNameReading("新幹線", "新かんせん")).toEqual({ problem: "invalid" });
    expect(checkNameReading("新幹線", " しんかんせん ")).toEqual({ reading: "しんかんせん" });
  });
});
