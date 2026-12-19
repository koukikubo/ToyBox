"use client";

import { useState } from "react";
import { applyExchangeAction, exchangeStatusChildLabel, isActive, type Exchange } from "@toy/shared";
import { useStore } from "@/lib/store";
import { ChildShell, ErrorText, useInboxCount, useRequireMode } from "@/components/ui";

function Toys({ ids }: { ids: string[] }) {
  const { state } = useStore();
  return (
    <span className="flex flex-wrap gap-1">
      {ids.map((id) => {
        const l = state.listings.find((x) => x.id === id);
        return (
          <span key={id} className="flex items-center gap-1 rounded-xl bg-amber-100 px-2 py-1">
            <span className="text-3xl">{l?.emoji}</span>
            <span className="text-sm">{l?.name}</span>
          </span>
        );
      })}
    </span>
  );
}

function Incoming({ ex }: { ex: Exchange }) {
  const { state, run } = useStore();
  const [error, setError] = useState<string | null>(null);
  const from = state.children.find((c) => c.id === ex.requesterChildId);
  const act = (action: "partner_child_accept" | "partner_child_decline") =>
    setError(run((s, actor, _id, now) => applyExchangeAction(s, ex.id, action, actor, now)));
  return (
    <li className="rounded-3xl bg-white p-4 shadow-sm">
      <p className="text-lg font-bold">
        {from?.avatar} {from?.nickname} から「こうかん したいな」
      </p>
      <div className="mt-3 space-y-2 text-base">
        <p>あなたが あげる：</p>
        <Toys ids={ex.getListingIds} />
        <p className="pt-2">あなたが もらう：</p>
        <Toys ids={ex.giveListingIds} />
      </div>
      <ErrorText error={error} />
      <div className="mt-4 grid grid-cols-2 gap-3">
        <button onClick={() => act("partner_child_decline")} className="rounded-2xl bg-gray-200 py-4 text-xl font-bold active:scale-95">
          🙅 いやだ
        </button>
        <button onClick={() => act("partner_child_accept")} className="rounded-2xl bg-amber-500 py-4 text-xl font-bold text-white active:scale-95">
          🙆 いいよ
        </button>
      </div>
      <p className="mt-2 text-center text-sm text-gray-500">「いいよ」のあと、おうちのひとが きめるよ</p>
    </li>
  );
}

export default function Inbox() {
  const ok = useRequireMode("child");
  const { state, session } = useStore();
  const badge = useInboxCount();
  if (!ok) return null;
  const me = session.childId;
  const incoming = state.exchanges.filter((e) => e.partnerChildId === me && e.status === "pending_partner_child");
  const others = state.exchanges
    .filter((e) => (e.requesterChildId === me || (e.partnerChildId === me && e.status !== "pending_own_parent")) && !incoming.includes(e))
    .sort((a, b) => Number(isActive(b.status)) - Number(isActive(a.status)));

  return (
    <ChildShell active="/child/inbox/" badge={badge}>
      <h1 className="text-2xl font-bold">とどいた こうかん</h1>
      <ul className="mt-4 space-y-4">
        {incoming.map((e) => (
          <Incoming key={e.id} ex={e} />
        ))}
      </ul>
      {incoming.length === 0 && <p className="mt-4 text-lg text-gray-500">いまは ないよ</p>}

      <h2 className="mt-8 text-xl font-bold">こうかんの ようす</h2>
      <ul className="mt-3 space-y-3">
        {others.map((e) => (
          <li key={e.id} className="rounded-3xl bg-white p-4">
            <Toys ids={e.requesterChildId === me ? e.getListingIds : e.giveListingIds} />
            <p className="mt-2 text-lg">{exchangeStatusChildLabel[e.status]}</p>
          </li>
        ))}
      </ul>
    </ChildShell>
  );
}
