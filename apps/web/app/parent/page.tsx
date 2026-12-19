"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ageAt,
  applyExchangeAction,
  decideListing,
  exchangeStatusLabel,
  isActive,
  isVisibleTo,
  listingStatusLabel,
  withdrawListing,
  type Exchange,
} from "@toy/shared";
import { useStore } from "@/lib/store";
import { DemoBar, ErrorText, ToyEmoji, useRequireMode } from "@/components/ui";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-sm font-bold text-gray-500">{title}</h2>
      {children}
    </section>
  );
}

function ExchangeRow({ ex }: { ex: Exchange }) {
  const { state, session } = useStore();
  const name = (id: string) => state.children.find((c) => c.id === id)?.nickname;
  const emojis = (ids: string[]) => ids.map((id) => state.listings.find((l) => l.id === id)?.emoji).join("");
  const iAmRequester = ex.requesterFamilyId === session.familyId;
  return (
    <Link href={`/parent/exchange/?id=${ex.id}`} className="block rounded-2xl bg-white p-4 shadow-sm">
      <p className="text-sm text-gray-500">
        {iAmRequester ? `${name(ex.requesterChildId)} → ${name(ex.partnerChildId)}さん` : `${name(ex.requesterChildId)}さん → ${name(ex.partnerChildId)}`}
      </p>
      <p className="mt-1 text-2xl">
        {emojis(ex.giveListingIds)} ⇄ {emojis(ex.getListingIds)}
      </p>
      <p className="mt-1 text-sm font-bold">{exchangeStatusLabel[ex.status]}</p>
    </Link>
  );
}

export default function ParentHome() {
  const ok = useRequireMode("parent");
  const { state, session, setSession, run } = useStore();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  if (!ok) return null;

  const family = state.families.find((f) => f.id === session.familyId)!;
  const kids = state.children.filter((c) => c.familyId === family.id);
  const pendingListings = state.listings.filter((l) => l.familyId === family.id && l.status === "pending_approval");
  const visible = state.exchanges.filter((e) => isVisibleTo(e, family.id));
  const needsMe = visible.filter(
    (e) =>
      (e.status === "pending_own_parent" && e.requesterFamilyId === family.id) ||
      (e.status === "pending_partner_parent" && e.partnerFamilyId === family.id),
  );
  const active = visible.filter((e) => isActive(e.status) && !needsMe.includes(e));
  const done = visible.filter((e) => !isActive(e.status));
  const myListings = state.listings.filter((l) => l.familyId === family.id && ["published", "reserved", "hidden"].includes(l.status));

  const quick = (ex: Exchange, approve: boolean) => {
    const action =
      ex.status === "pending_own_parent"
        ? approve ? "own_parent_approve" : "own_parent_reject"
        : approve ? "partner_parent_approve" : "partner_parent_reject";
    setError(run((s, actor, _id, now) => applyExchangeAction(s, ex.id, action, actor, now)));
  };

  return (
    <div className="min-h-dvh bg-gray-50">
      <DemoBar />
      <header className="bg-white px-4 py-4">
        <p className="text-xs text-gray-500">保護者モード・{family.area}</p>
        <h1 className="text-xl font-bold">{family.displayName}</h1>
      </header>
      <main className="px-4 pb-10">
        <ErrorText error={error} />

        <Section title="子供モードにする">
          <ul className="grid grid-cols-2 gap-3">
            {kids.map((c) => (
              <li key={c.id}>
                <button
                  onClick={() => {
                    setSession({ familyId: family.id, mode: "child", childId: c.id });
                    router.push("/child/");
                  }}
                  className="w-full rounded-2xl bg-amber-400 p-4 text-left active:scale-95"
                >
                  <span className="text-4xl">{c.avatar}</span>
                  <span className="mt-1 block font-bold">{c.nickname}</span>
                  <span className="text-xs">{ageAt(c.birthMonth, new Date())}さい</span>
                </button>
              </li>
            ))}
          </ul>
        </Section>

        <Section title={`承認が必要なこと（${pendingListings.length + needsMe.length}）`}>
          <ul className="space-y-3">
            {pendingListings.map((l) => (
              <li key={l.id} className="rounded-2xl bg-white p-4 shadow-sm">
                <p className="text-xs font-bold text-amber-600">出品の申請</p>
                <div className="mt-2 flex gap-3">
                  <ToyEmoji listing={l} size="sm" />
                  <div className="min-w-0">
                    <p className="font-bold">{l.name}</p>
                    <p className="text-xs text-gray-500">{state.children.find((c) => c.id === l.childId)?.nickname}・{l.category}</p>
                    <p className="text-sm">{l.description}</p>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button className="rounded-xl bg-gray-100 py-2" onClick={() => setError(run((s, a) => decideListing(s, l.id, false, a)))}>
                    却下
                  </button>
                  <button className="rounded-xl bg-gray-800 py-2 font-bold text-white" onClick={() => setError(run((s, a) => decideListing(s, l.id, true, a)))}>
                    承認して公開
                  </button>
                </div>
              </li>
            ))}
            {needsMe.map((e) => (
              <li key={e.id} className="space-y-2">
                <p className="text-xs font-bold text-amber-600">
                  {e.status === "pending_own_parent" ? "お子さんの交換申請" : "届いた交換申請（お子さんは「いいよ」と答えています）"}
                </p>
                <ExchangeRow ex={e} />
                <div className="grid grid-cols-2 gap-2">
                  <button className="rounded-xl bg-gray-100 py-2" onClick={() => quick(e, false)}>
                    {e.status === "pending_own_parent" ? "却下" : "拒否"}
                  </button>
                  <button className="rounded-xl bg-gray-800 py-2 font-bold text-white" onClick={() => quick(e, true)}>
                    {e.status === "pending_own_parent" ? "承認して相手に送る" : "承認して成立"}
                  </button>
                </div>
              </li>
            ))}
            {pendingListings.length + needsMe.length === 0 && <p className="text-sm text-gray-400">ありません</p>}
          </ul>
        </Section>

        <Section title="進行中の交換">
          <ul className="space-y-3">
            {active.map((e) => (
              <li key={e.id}>
                <ExchangeRow ex={e} />
              </li>
            ))}
            {active.length === 0 && <p className="text-sm text-gray-400">ありません</p>}
          </ul>
        </Section>

        <Section title="公開中・交換中の出品">
          <ul className="space-y-2">
            {myListings.map((l) => (
              <li key={l.id} className="flex items-center gap-3 rounded-2xl bg-white p-3">
                <ToyEmoji listing={l} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold">{l.name}</p>
                  <p className="text-xs text-gray-500">{listingStatusLabel[l.status]}</p>
                </div>
                {l.status === "published" && (
                  <button
                    className="rounded-lg bg-gray-100 px-3 py-1 text-sm"
                    onClick={() => confirm("この出品を取り下げますか？") && setError(run((s, a) => withdrawListing(s, l.id, a)))}
                  >
                    取り下げ
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Section>

        {done.length > 0 && (
          <Section title="終わった交換">
            <ul className="space-y-3">
              {done.map((e) => (
                <li key={e.id}>
                  <ExchangeRow ex={e} />
                </li>
              ))}
            </ul>
          </Section>
        )}

        {/* 広告枠の場所（D-030：MVP では配信しない） */}
        <div className="mt-8 rounded-2xl border-2 border-dashed border-gray-300 p-4 text-center text-xs text-gray-400">広告枠（配信は利用者が増えてから）</div>

        {/* 応援ボタン（D-007, D-033：外部の支援サービスへのリンク。子供モードには出さない） */}
        <a href="#support" onClick={(e) => { e.preventDefault(); alert("プロトタイプでは、外部の支援サービスへのリンクの代わりです"); }} className="mt-4 block rounded-2xl bg-pink-100 py-3 text-center font-bold text-pink-700">
          💗 このアプリを応援する
        </a>
      </main>
    </div>
  );
}
