"use client";

import Link from "next/link";
import { isRequestable } from "@toy/shared";
import { useStore } from "@/lib/store";
import { ChildShell, ToyEmoji, useInboxCount, useRequireMode } from "@/components/ui";

export default function Favorites() {
  const ok = useRequireMode("child");
  const { state, session } = useStore();
  const badge = useInboxCount();
  if (!ok) return null;
  const ids = state.favorites[session.childId ?? ""] ?? [];
  const toys = state.listings.filter((l) => ids.includes(l.id) && isRequestable(l, session.familyId));
  return (
    <ChildShell active="/child/favorites/" badge={badge}>
      <h1 className="text-2xl font-bold">すきな おもちゃ</h1>
      <ul className="mt-4 grid grid-cols-2 gap-3">
        {toys.map((l) => (
          <li key={l.id}>
            <Link href={`/child/toy/?id=${l.id}`} className="block rounded-3xl bg-white p-3 shadow-sm">
              <ToyEmoji listing={l} />
              <p className="mt-2 text-base font-bold">{l.name}</p>
            </Link>
          </li>
        ))}
      </ul>
      {toys.length === 0 && <p className="mt-10 text-center text-lg text-gray-500">💛 を おすと ここに でるよ</p>}
    </ChildShell>
  );
}
