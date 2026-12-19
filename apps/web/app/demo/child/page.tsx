"use client";

import Link from "next/link";
import { useState } from "react";
import { CATEGORIES, isRequestable } from "@toy/shared";
import { useStore } from "@/lib/demo-store";
import { CATEGORY_ICON } from "@/lib/icons";
import { ChildShell, ChildTitle, ToyEmoji, useInboxCount, useRequireMode } from "@/components/demo/ui";

// C-01 さがす
export default function ChildHome() {
  const ok = useRequireMode("child");
  const { state, session } = useStore();
  const badge = useInboxCount();
  const [cat, setCat] = useState<string | null>(null);
  const [q, setQ] = useState("");
  if (!ok) return null;

  const toys = state.listings.filter(
    (l) => isRequestable(l, session.familyId) && (!cat || l.category === cat) && (!q || l.name.includes(q)),
  );

  return (
    <ChildShell active="/demo/child/" badge={badge}>
      <ChildTitle>おもちゃを さがそう</ChildTitle>
      <label className="mt-4 flex items-center gap-2 rounded-2xl border-[3px] border-ink bg-white px-3">
        <span aria-hidden className="text-2xl">🔍</span>
        <input
          className="min-h-14 w-full bg-transparent text-lg outline-none"
          placeholder="なまえで さがす"
          aria-label="なまえで さがす"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </label>
      <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-2">
        {[null, ...CATEGORIES].map((c) => {
          const on = cat === c;
          return (
            <button
              key={c ?? "all"}
              onClick={() => setCat(c)}
              aria-pressed={on}
              className={`flex min-h-12 shrink-0 items-center gap-1 rounded-full border-[3px] border-ink px-4 text-base font-bold ${on ? "bg-sun shadow-[0_3px_0_var(--color-ink)]" : "bg-white"}`}
            >
              <span aria-hidden>{c ? CATEGORY_ICON[c] : "🌈"}</span>
              {c ?? "ぜんぶ"}
            </button>
          );
        })}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-4">
        {toys.map((l) => {
          const fav = state.favorites[session.childId ?? ""]?.includes(l.id);
          return (
            <li key={l.id}>
              <Link href={`/demo/child/toy/?id=${l.id}`} className="toy-card block p-2.5 transition active:translate-y-1">
                <ToyEmoji listing={l} />
                <p className="mt-2 line-clamp-2 min-h-12 text-base font-extrabold leading-snug">{l.name}</p>
                {fav && <span className="toy-sticker bg-sun">💛 すき</span>}
              </Link>
            </li>
          );
        })}
      </ul>
      {toys.length === 0 && (
        <div className="mt-8 rounded-3xl border-[3px] border-dashed border-line bg-white/70 p-6 text-center">
          <p className="text-5xl" aria-hidden>🙈</p>
          <p className="mt-2 text-lg font-bold">みつからなかったよ</p>
        </div>
      )}
    </ChildShell>
  );
}
