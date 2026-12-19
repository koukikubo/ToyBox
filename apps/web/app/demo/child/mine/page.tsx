"use client";

import Link from "next/link";
import { listingStatusChildLabel, type ListingStatus } from "@toy/shared";
import { useStore } from "@/lib/demo-store";
import { ChildShell, ChildTitle, ToyEmoji, useInboxCount, useRequireMode } from "@/components/demo/ui";

const STATUS_COLOR: Partial<Record<ListingStatus, string>> = {
  pending_approval: "bg-sun",
  published: "bg-leaf-light",
  reserved: "bg-sky",
  exchanged: "bg-tangerine-light",
};

// C-06 わたしの
export default function Mine() {
  const ok = useRequireMode("child");
  const { state, session } = useStore();
  const badge = useInboxCount();
  if (!ok) return null;
  const mine = state.listings.filter((l) => l.childId === session.childId && l.status !== "withdrawn");
  return (
    <ChildShell active="/demo/child/mine/" badge={badge}>
      <ChildTitle>🎁 わたしの おもちゃ</ChildTitle>
      <Link href="/demo/child/new/" className="toy-btn toy-btn-lg toy-btn-green mt-4 w-full">
        ➕ おもちゃを だす
      </Link>
      <ul className="mt-5 grid grid-cols-2 gap-4">
        {mine.map((l) => (
          <li key={l.id} className="toy-card p-2.5">
            <ToyEmoji listing={l} />
            <p className="mt-2 font-extrabold">{l.name}</p>
            <span className={`toy-sticker mt-2 block transform-none rounded-xl text-center ${STATUS_COLOR[l.status] ?? "bg-white"}`}>{listingStatusChildLabel[l.status]}</span>
          </li>
        ))}
      </ul>
    </ChildShell>
  );
}
