"use client";

import Link from "next/link";
import { isRequestable } from "@toy/shared";
import { useStore } from "@/lib/demo-store";
import { ChildShell, ChildTitle, ToyEmoji, useInboxCount, useRequireMode } from "@/components/demo/ui";

// C-04 すき
export default function Favorites() {
  const ok = useRequireMode("child");
  const { state, session } = useStore();
  const badge = useInboxCount();
  if (!ok) return null;
  const ids = state.favorites[session.childId ?? ""] ?? [];
  const toys = state.listings.filter((l) => ids.includes(l.id) && isRequestable(l, session.familyId));
  return (
    <ChildShell active="/demo/child/favorites/" badge={badge}>
      <ChildTitle>💛 すきな おもちゃ</ChildTitle>
      <ul className="mt-4 grid grid-cols-2 gap-4">
        {toys.map((l) => (
          <li key={l.id}>
            <Link href={`/demo/child/toy/?id=${l.id}`} className="toy-card block p-2.5 transition active:translate-y-1">
              <ToyEmoji listing={l} />
              <p className="mt-2 text-base font-extrabold">{l.name}</p>
            </Link>
          </li>
        ))}
      </ul>
      {toys.length === 0 && (
        <div className="mt-8 rounded-3xl border-[3px] border-dashed border-line bg-white/70 p-6 text-center">
          <p className="text-5xl" aria-hidden>🤍</p>
          <p className="mt-2 text-lg font-bold">「すき に いれる」を おすと、ここに でるよ</p>
        </div>
      )}
    </ChildShell>
  );
}
