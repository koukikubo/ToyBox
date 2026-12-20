"use client";

import { listingStatusChildLabel, type ListingStatus } from "@toy/shared";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ChildEmpty, ChildShell, ChildTitle, RequireChild, ToyPhoto } from "@/components/child-shell";
import { ErrorText, Loading } from "@/components/ui";
import { api, errorMessage, type Child, type MyListing, type Page } from "@/lib/api";

const STATUS_COLOR: Partial<Record<ListingStatus, string>> = {
  pending_approval: "bg-sun",
  published: "bg-leaf-light",
  reserved: "bg-sky",
  exchanged: "bg-tangerine-light",
};

/** C-06 わたしの。その子が出したおもちゃと、その状態 */
export default function Mine() {
  return <RequireChild>{({ child }) => <MinePage child={child} />}</RequireChild>;
}

function MinePage({ child }: { child: Child }) {
  const [items, setItems] = useState<MyListing[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Page<MyListing>>("/v1/my/listings?limit=50")
      .then((r) => setItems(r.items.filter((l) => l.child.id === child.id && l.status !== "withdrawn")))
      .catch((e) => setError(errorMessage(e)));
  }, [child.id]);
  return (
    <ChildShell child={child} active="/child/mine/">
      <ChildTitle>🎁 わたしの おもちゃ</ChildTitle>
      <Link href="/child/new/" className="toy-btn toy-btn-lg toy-btn-green mt-4 w-full">➕ おもちゃを だす</Link>
      <ErrorText error={error} />
      {!items ? (
        !error && <Loading />
      ) : items.length === 0 ? (
        <ChildEmpty icon="🎁">まだ だして いないよ</ChildEmpty>
      ) : (
        <ul className="mt-5 grid grid-cols-2 gap-4">
          {items.map((l) => (
            <li key={l.id} className="toy-card p-2.5">
              <ToyPhoto id={l.id} url={l.coverImageUrl} alt={l.name} />
              <p className="mt-2 font-extrabold">{l.name}</p>
              <span className={`toy-sticker mt-2 block transform-none rounded-xl text-center ${STATUS_COLOR[l.status] ?? "bg-white"}`}>
                {listingStatusChildLabel[l.status]}
              </span>
            </li>
          ))}
        </ul>
      )}
    </ChildShell>
  );
}
