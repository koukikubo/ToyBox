"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { conditionLabel, createExchangeRequest, isRequestable } from "@toy/shared";
import { useStore } from "@/lib/demo-store";
import { CONDITION_ICON } from "@/lib/icons";
import { ChildShell, ErrorText, ToyEmoji, useInboxCount, useRequireMode } from "@/components/demo/ui";

// C-02 おもちゃ と C-03 こうかんの申し込み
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
      <ChildShell active="/demo/child/" badge={badge}>
        <div className="toy-card mt-10 p-6 text-center">
          <p className="text-lg font-bold">このおもちゃは いま みられないよ</p>
          <Link href="/demo/child/" className="toy-btn toy-btn-lg toy-btn-blue mt-4 w-full">もどる</Link>
        </div>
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
      <ChildShell active="/demo/child/" badge={badge}>
        <div className="toy-card mt-8 p-6 text-center">
          <p className="text-7xl" aria-hidden>📨</p>
          <p className="mt-4 text-2xl font-extrabold">おうちのひとに おねがいしたよ</p>
          <p className="mt-2 text-lg text-ink-soft">おうちのひとが いいよって いったら、おともだちに とどくよ</p>
          <Link href="/demo/child/inbox/" className="toy-btn toy-btn-lg toy-btn-yellow mt-6 w-full">
            ようすを みる
          </Link>
        </div>
      </ChildShell>
    );
  }

  return (
    <ChildShell active="/demo/child/" badge={badge}>
      <Link href="/demo/child/" className="toy-btn mb-3">← もどる</Link>
      <div className="toy-card p-4">
        <ToyEmoji listing={toy} size="lg" />
        <h1 className="mt-4 text-2xl font-extrabold">{toy.name}</h1>
        <p className="mt-2 flex items-center gap-2 text-lg font-bold">
          <span className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-ink bg-sun-light text-2xl">{owner?.avatar}</span>
          {owner?.nickname} の おもちゃ
        </p>
        <p className="mt-3">
          <span className="toy-sticker bg-leaf-light text-sm">
            {CONDITION_ICON[toy.condition]} {conditionLabel[toy.condition]}
          </span>
        </p>
        {toy.description && <p className="mt-3 rounded-2xl bg-cream p-3 text-base">{toy.description}</p>}
        <button onClick={toggleFav} aria-pressed={fav} className={`toy-btn mt-4 w-full ${fav ? "toy-btn-yellow" : ""}`}>
          {fav ? "💛 すき に はいってるよ" : "🤍 すき に いれる"}
        </button>
      </div>

      {!choosing ? (
        <button onClick={() => setChoosing(true)} className="toy-btn toy-btn-lg toy-btn-red mt-5 w-full">
          🔁 こうかん したい！
        </button>
      ) : (
        <section className="toy-card mt-5 p-4">
          <h2 className="text-xl font-extrabold">どれと こうかんする？</h2>
          <p className="text-sm text-ink-soft">あげる おもちゃを えらんでね（いくつでも）</p>
          {mine.length === 0 && (
            <p className="mt-3 text-lg">
              こうかんに だせる おもちゃが ないよ。
              <Link href="/demo/child/new/" className="font-bold text-ink underline">おもちゃを だす</Link>
            </p>
          )}
          <ul className="mt-3 grid grid-cols-3 gap-2">
            {mine.map((l) => {
              const on = picked.includes(l.id);
              return (
                <li key={l.id}>
                  <button
                    onClick={() => setPicked(on ? picked.filter((x) => x !== l.id) : [...picked, l.id])}
                    className={`relative flex min-h-24 w-full flex-col items-center justify-center rounded-2xl border-[3px] p-2 ${on ? "border-ink bg-sun" : "border-ink/20 bg-white"}`}
                    aria-pressed={on}
                  >
                    {on && <span className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full border-2 border-ink bg-leaf font-extrabold text-ink">✓</span>}
                    <span className="text-4xl">{l.emoji}</span>
                    <span className="mt-1 block text-xs font-bold">{l.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-3">
            <ErrorText error={error} />
          </div>
          <button disabled={picked.length === 0} onClick={send} className="toy-btn toy-btn-lg toy-btn-red mt-4 w-full flex-col gap-0 leading-tight">
            <span className="block">おうちのひとに</span>
            <span className="block">おねがいする</span>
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
