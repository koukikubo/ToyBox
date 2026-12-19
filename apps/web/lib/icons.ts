import type { ToyCondition } from "@toy/shared";

/** カテゴリの絵（文字を読めない子供のため。UX-01） */
export const CATEGORY_ICON: Record<string, string> = {
  のりもの: "🚗",
  ぬいぐるみ: "🧸",
  ブロック: "🧱",
  "ゲーム・パズル": "🧩",
  おままごと: "🍳",
  そのほか: "✨",
};

export const CONDITION_ICON: Record<ToyCondition, string> = { like_new: "✨", good: "🙂", used: "🩹" };
