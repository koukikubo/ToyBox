"use client";

import Link from "next/link";
import { useState } from "react";
import { CATEGORIES, isRequestable } from "@toy/shared";
import { useStore } from "@/lib/store";
import { ChildShell, ToyEmoji, useInboxCount, useRequireMode } from "@/components/ui";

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
    <ChildShell active="/child/" badge={badge}>
      <h1 className="text-2xl font-bold">おもちゃを さがそう</h1>
      <input
        className="mt-3 w-full rounded-2xl border-2 border-amber-200 bg-white p-3 text-lg"
        placeholder="なまえで さがす"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1">
        {[null, ...CATEGORIES].map((c) => (
          <button
            key={c ?? "all"}
            onClick={() => setCat(c)}
            className={`shrink-0 rounded-full px-4 py-2 text-base ${cat === c ? "bg-amber-500 font-bold text-white" : "bg-white"}`}
          >
            {c ?? "ぜんぶ"}
          </button>
        ))}
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-3">
        {toys.map((l) => {
          const fav = state.favorites[session.childId ?? ""]?.includes(l.id);
          return (
            <li key={l.id}>
              <Link href={`/child/toy/?id=${l.id}`} className="block rounded-3xl bg-white p-3 shadow-sm active:scale-95">
                <ToyEmoji listing={l} />
                <p className="mt-2 line-clamp-2 text-base font-bold">{l.name}</p>
                {fav && <p className="text-sm">💛 すき</p>}
              </Link>
            </li>
          );
        })}
      </ul>
      {toys.length === 0 && <p className="mt-10 text-center text-lg text-gray-500">みつからなかったよ</p>}
    </ChildShell>
  );
}
