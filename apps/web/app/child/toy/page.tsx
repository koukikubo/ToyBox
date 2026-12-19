"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { conditionLabel, createExchangeRequest, isRequestable } from "@toy/shared";
import { useStore } from "@/lib/store";
import { ChildShell, ErrorText, ToyEmoji, useInboxCount, useRequireMode } from "@/components/ui";

function ToyDetail() {
  const ok = useRequireMode("child");
  const id = useSearchParams().get("id");
  const { state, session, update, run } = useStore();
  const badge = useInboxCount();
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  if (!ok) return null;

  const toy = state.listings.find((l) => l.id === id);
  if (!toy || !isRequestable(toy, session.familyId)) {
    return (
      <ChildShell active="/child/" badge={badge}>
        <p className="mt-10 text-center text-lg">このおもちゃは いま みられないよ</p>
        <Link href="/child/" className="mt-6 block text-center text-amber-700 underline">もどる</Link>
      </ChildShell>
    );
  }
  const owner = state.children.find((c) => c.id === toy.childId);
  const childId = session.childId ?? "";
  const fav = state.favorites[childId]?.includes(toy.id) ?? false;
  const mine = state.listings.filter((l) => l.childId === childId && l.status === "published");

  const toggleFav = () =>
    update((s) => {
      const list = s.favorites[childId] ?? [];
      return { ...s, favorites: { ...s.favorites, [childId]: fav ? list.filter((x) => x !== toy.id) : [...list, toy.id] } };
    });

  const send = () => {
    const e = run((s, actor, newId, now) =>
      createExchangeRequest(s, { requesterChildId: childId, giveListingIds: picked, getListingIds: [toy.id] }, actor, newId, now),
    );
    setError(e);
    if (!e) setSent(true);
  };

  if (sent) {
    return (
      <ChildShell active="/child/" badge={badge}>
        <div className="mt-10 text-center">
          <p className="text-7xl">📨</p>
          <p className="mt-4 text-2xl font-bold">おうちのひとに おねがいしたよ</p>
          <p className="mt-2 text-lg text-gray-600">おうちのひとが いいよって いったら、おともだちに とどくよ</p>
          <Link href="/child/inbox/" className="mt-8 inline-block rounded-2xl bg-amber-500 px-6 py-4 text-lg font-bold text-white">
            ようすを みる
          </Link>
        </div>
      </ChildShell>
    );
  }

  return (
    <ChildShell active="/child/" badge={badge}>
      <Link href="/child/" className="text-lg text-amber-700">← もどる</Link>
      <div className="mt-3 rounded-3xl bg-white p-4">
        <ToyEmoji listing={toy} size="lg" />
        <h1 className="mt-4 text-2xl font-bold">{toy.name}</h1>
        <p className="mt-1 text-lg">{owner?.avatar} {owner?.nickname} の おもちゃ</p>
        <p className="mt-3 inline-block rounded-full bg-amber-100 px-3 py-1">{conditionLabel[toy.condition]}</p>
        <p className="mt-3 text-lg text-gray-700">{toy.description}</p>
        <button onClick={toggleFav} className="mt-4 w-full rounded-2xl border-2 border-amber-300 py-3 text-lg">
          {fav ? "💛 すき（もういちど おすと けす）" : "🤍 すき に いれる"}
        </button>
      </div>

      {!choosing ? (
        <button onClick={() => setChoosing(true)} className="mt-4 w-full rounded-3xl bg-amber-500 py-5 text-2xl font-bold text-white shadow active:scale-95">
          こうかん したい！
        </button>
      ) : (
        <section className="mt-4 rounded-3xl bg-white p-4">
          <h2 className="text-xl font-bold">どれと こうかんする？</h2>
          {mine.length === 0 && (
            <p className="mt-3 text-lg text-gray-600">
              こうかんに だせる おもちゃが ないよ。<Link href="/child/new/" className="text-amber-700 underline">おもちゃを だす</Link>
            </p>
          )}
          <ul className="mt-3 grid grid-cols-3 gap-2">
            {mine.map((l) => {
              const on = picked.includes(l.id);
              return (
                <li key={l.id}>
                  <button
                    onClick={() => setPicked(on ? picked.filter((x) => x !== l.id) : [...picked, l.id])}
                    className={`w-full rounded-2xl border-4 p-2 ${on ? "border-amber-500 bg-amber-50" : "border-transparent bg-gray-50"}`}
                    aria-pressed={on}
                  >
                    <span className="text-4xl">{l.emoji}</span>
                    <span className="mt-1 block text-xs">{l.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-3">
            <ErrorText error={error} />
          </div>
          <button
            disabled={picked.length === 0}
            onClick={send}
            className="mt-4 w-full rounded-2xl bg-amber-500 py-4 text-xl font-bold text-white disabled:bg-gray-300"
          >
            おうちのひとに おねがいする
          </button>
        </section>
      )}
    </ChildShell>
  );
}

export default function Page() {
  return (
    <Suspense>
      <ToyDetail />
    </Suspense>
  );
}
