"use client";

import { needsReading } from "@toy/shared";
import { createContext, useContext } from "react";

/**
 * 見ている子供の学年（D-058 ②）。子供の画面（RequireChild）で入れる。
 * 保護者の画面では入れないので、よみがなは出さない（学年 99 は、すべての漢字を習ったものとして扱う）
 */
export const GradeContext = createContext(99);

/** おもちゃの名前。見ている子供がまだ習っていない漢字があれば、よみがなを上に小さく出す */
export function ToyName({ name, reading }: { name: string; reading?: string }) {
  const grade = useContext(GradeContext);
  if (!reading || !needsReading(name, grade)) return <>{name}</>;
  return (
    <>
      <span className="block text-[0.7em] font-bold leading-tight text-ink-soft">{reading}</span>
      {name}
    </>
  );
}
