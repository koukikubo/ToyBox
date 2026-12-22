"use client";

import { LISTING_HINT_TEXT, listingHint, listingStatusChildLabel, THANKS_PHRASES, THANKS_STAMPS, type ListingStatus } from "@toy/shared";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ChildEmpty, ChildShell, ChildTitle, RequireChild, ToyPhoto } from "@/components/child-shell";
import { ErrorText, Loading } from "@/components/ui";
import { api, apiAll, errorMessage, type Child, type MyListing, type ThanksReceived } from "@/lib/api";
import { avatarEmoji } from "@/lib/avatar";
import { Catchphrase, ToyName } from "@/components/toy-name";

const STATUS_COLOR: Partial<Record<ListingStatus, string>> = {
  pending_approval: "bg-sun",
  published: "bg-leaf-light",
  reserved: "bg-sky",
  exchanged: "bg-tangerine-light",
};

/** 取り下げたもの以外を出す */
const MINE_STATUSES = "pending_approval,published,reserved,hidden,exchanged,rejected";

/** C-06 わたしの。その子が出したおもちゃと、その状態 */
export default function Mine() {
  return <RequireChild>{({ child }) => <MinePage child={child} />}</RequireChild>;
}

function MinePage({ child }: { child: Child }) {
  const [items, setItems] = useState<MyListing[] | null>(null);
  const [thanks, setThanks] = useState<ThanksReceived | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiAll<MyListing>(`/v1/my/listings?childId=${child.id}&status=${MINE_STATUSES}&limit=50`)
      .then(setItems)
      .catch((e) => setError(errorMessage(e)));
    api<ThanksReceived>("/v1/thanks")
      .then(setThanks)
      .catch(() => undefined);
  }, [child.id]);
  const now = new Date();
  return (
    <ChildShell child={child} active="/child/mine/">
      <ChildTitle>🎁 わたしの おもちゃ</ChildTitle>
      <Link href="/child/new/" className="toy-btn toy-btn-lg toy-btn-green mt-4 w-full">➕ おもちゃを だす</Link>
      <ErrorText error={error} />
      {/* もらった「ありがとう」。数は自分にだけ見せる（D-059 ③） */}
      {thanks && thanks.total > 0 && (
        <section className="toy-card mt-5 bg-sun-light p-4">
          <h2 className="text-xl font-extrabold">💌 もらった ありがとう {thanks.total}こ</h2>
          <ul className="mt-2 space-y-2">
            {thanks.items.slice(0, 5).map((t, i) => (
              <li key={i} className="flex items-center gap-2 rounded-2xl bg-white p-2 text-base font-bold">
                <span className="text-3xl" aria-hidden>{THANKS_STAMPS[t.stamp]}</span>
                <span>
                  {THANKS_PHRASES[t.phrase]}
                  <span className="block text-sm text-ink-soft">
                    <span aria-hidden>{avatarEmoji(t.from.avatar)}</span> {t.from.nickname} より
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm font-bold text-ink-soft">こうかんで だれかの やくに たてたね！</p>
        </section>
      )}
      {!items ? (
        !error && <Loading />
      ) : items.length === 0 ? (
        <ChildEmpty icon="🎁">まだ だして いないよ</ChildEmpty>
      ) : (
        <ul className="mt-5 grid grid-cols-2 gap-4">
          {items.map((l) => (
            <li key={l.id} className="toy-card p-2.5">
              <ToyPhoto id={l.id} url={l.coverImageUrl} alt={l.name} />
              <Catchphrase value={l.catchphrase} until={l.availableUntil} className="mt-2 text-sm" />
              <p className="mt-1 font-extrabold"><ToyName name={l.name} reading={l.nameReading} /></p>
              <span className={`toy-sticker mt-2 block transform-none rounded-xl text-center ${STATUS_COLOR[l.status] ?? "bg-white"}`}>
                {listingStatusChildLabel[l.status]}
              </span>
              {/* 「すき」と「こうかんしたい」の数（D-059 ②）。自分のおもちゃだけ */}
              {l.status === "published" && (
                <p className="mt-2 flex justify-around text-base font-extrabold" aria-label={`すき ${l.favoriteCount}にん、こうかんしたい ${l.requestCount}にん`}>
                  <span>💛 {l.favoriteCount}</span>
                  <span>📮 {l.requestCount}</span>
                </p>
              )}
              {(() => {
                const hint = listingHint(l, now);
                return hint && <p className="mt-2 rounded-xl bg-sky-light p-2 text-xs font-bold">💡 {LISTING_HINT_TEXT[hint]}</p>;
              })()}
            </li>
          ))}
        </ul>
      )}
    </ChildShell>
  );
}
