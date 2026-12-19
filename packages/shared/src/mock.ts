// Phase 0 のモックデータ。実在の人物・地域・商品を表さない架空のデータ。

import type { AppState } from "./types";

export const STATE_VERSION = 2;

const t = "2026-12-01T09:00:00.000Z";

export function createMockState(): AppState {
  return {
    version: STATE_VERSION,
    families: [
      { id: "fA", displayName: "たろうさんのおうち", area: "デモ地区" },
      { id: "fB", displayName: "はなさんのおうち", area: "デモ地区" },
      { id: "fC", displayName: "そらさんのおうち", area: "デモ地区" },
    ],
    children: [
      { id: "cA1", familyId: "fA", nickname: "たろう", birthMonth: "2019-05", avatar: "🦁" },
      { id: "cA2", familyId: "fA", nickname: "みい", birthMonth: "2023-08", avatar: "🐱" },
      { id: "cB1", familyId: "fB", nickname: "はな", birthMonth: "2020-02", avatar: "🐰" },
      { id: "cC1", familyId: "fC", nickname: "そら", birthMonth: "2017-11", avatar: "🐻" },
    ],
    listings: [
      { id: "l1", childId: "cA1", familyId: "fA", name: "あかい しょうぼうしゃ", category: "のりもの", condition: "good", description: "はしごが のびます。ちいさな きずが あります。", emoji: "🚒", status: "published", createdAt: t },
      { id: "l2", childId: "cA1", familyId: "fA", name: "きょうりゅうの フィギュア", category: "そのほか", condition: "used", description: "しっぽに いろはげが あります。", emoji: "🦖", status: "published", createdAt: t },
      { id: "l3", childId: "cA2", familyId: "fA", name: "くまの ぬいぐるみ", category: "ぬいぐるみ", condition: "like_new", description: "せんたく ずみです。", emoji: "🧸", status: "published", createdAt: t },
      { id: "l4", childId: "cB1", familyId: "fB", name: "きかんしゃの おもちゃ", category: "のりもの", condition: "good", description: "レールは ついていません。", emoji: "🚂", status: "published", createdAt: t },
      { id: "l5", childId: "cB1", familyId: "fB", name: "おままごと セット", category: "おままごと", condition: "good", description: "おさら 4まい、コップ 2こ。", emoji: "🍳", status: "published", createdAt: t },
      { id: "l6", childId: "cB1", familyId: "fB", name: "パズル 30ピース", category: "ゲーム・パズル", condition: "like_new", description: "ピースは ぜんぶ そろっています。", emoji: "🧩", status: "published", createdAt: t },
      { id: "l7", childId: "cC1", familyId: "fC", name: "ブロック セット", category: "ブロック", condition: "used", description: "100こ くらい あります。", emoji: "🧱", status: "published", createdAt: t },
      { id: "l8", childId: "cC1", familyId: "fC", name: "ロケットの おもちゃ", category: "のりもの", condition: "good", description: "ボタンを おすと ひかります（でんちは ついていません）。", emoji: "🚀", status: "published", createdAt: t },
      { id: "l9", childId: "cC1", familyId: "fC", name: "ボードゲーム", category: "ゲーム・パズル", condition: "good", description: "サイコロと こまが ついています。", emoji: "🎲", status: "published", createdAt: t },
    ],
    favorites: {},
    exchanges: [],
  };
}

/** 保護者モードに戻るときの暗証番号（プロトタイプ用の固定値。FR-013） */
export const DEMO_PARENT_PIN = "1234";
