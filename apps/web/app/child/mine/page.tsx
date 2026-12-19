"use client";

import Link from "next/link";
import { listingStatusChildLabel } from "@toy/shared";
import { useStore } from "@/lib/store";
import { ChildShell, ToyEmoji, useInboxCount, useRequireMode } from "@/components/ui";

export default function Mine() {
  const ok = useRequireMode("child");
  const { state, session } = useStore();
  const badge = useInboxCount();
  if (!ok) return null;
  const mine = state.listings.filter((l) => l.childId === session.childId && l.status !== "withdrawn");
  return (
    <ChildShell active="/child/mine/" badge={badge}>
      <h1 className="text-2xl font-bold">わたしの おもちゃ</h1>
      <Link href="/child/new/" className="mt-4 block rounded-3xl bg-amber-500 py-5 text-center text-2xl font-bold text-white shadow active:scale-95">
        ➕ おもちゃを だす
      </Link>
      <ul className="mt-4 grid grid-cols-2 gap-3">
        {mine.map((l) => (
          <li key={l.id} className="rounded-3xl bg-white p-3">
            <ToyEmoji listing={l} />
            <p className="mt-2 font-bold">{l.name}</p>
            <p className="text-sm text-gray-600">{listingStatusChildLabel[l.status]}</p>
          </li>
        ))}
      </ul>
    </ChildShell>
  );
}
