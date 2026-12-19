"use client";

import { useState } from "react";
import { applyExchangeAction, exchangeStatusChildLabel, isActive, type Exchange } from "@toy/shared";
import { useStore } from "@/lib/demo-store";
import { ChildShell, ChildTitle, EmptyNote, ErrorText, useInboxCount, useRequireMode } from "@/components/demo/ui";

function Toys({ ids }: { ids: string[] }) {
  const { state } = useStore();
  return (
    <span className="flex flex-wrap gap-2">
      {ids.map((id) => {
        const l = state.listings.find((x) => x.id === id);
        return (
          <span key={id} className="flex items-center gap-1 rounded-2xl border-2 border-ink bg-white px-2 py-1">
            <span className="text-3xl">{l?.emoji}</span>
            <span className="text-sm font-bold">{l?.name}</span>
          </span>
        );
      })}
    </span>
  );
}

// C-05 とどいた：届いた申し込みに「いいよ」「いやだ」で答える
function Incoming({ ex, onAnswered }: { ex: Exchange; onAnswered: (message: string) => void }) {
  const { state, run } = useStore();
  const [error, setError] = useState<string | null>(null);
  const from = state.children.find((c) => c.id === ex.requesterChildId);
  const act = (action: "partner_child_accept" | "partner_child_decline") => {
    const e = run((s, actor, _id, now) => applyExchangeAction(s, ex.id, action, actor, now));
    setError(e);
    if (!e) onAnswered(action === "partner_child_accept" ? "おうちのひとが かくにんするよ" : "わかったよ。おともだちに つたえるね");
  };
  return (
    <li className="toy-card p-4">
      <p className="flex items-center gap-2 text-lg font-extrabold">
        <span className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-ink bg-sun-light text-2xl">{from?.avatar}</span>
        <span>
          {from?.nickname} から
          <span className="block">「こうかん したいな」</span>
        </span>
      </p>
      {/* 自分のおもちゃがなくなることを先に分かってもらうため、「あげる」を上にする（12 §5.1） */}
      <div className="mt-3 rounded-2xl bg-cherry-light p-3">
        <p className="text-base font-extrabold">あげる</p>
        <Toys ids={ex.getListingIds} />
      </div>
      <p className="my-1 text-center text-2xl" aria-hidden>⇅</p>
      <div className="rounded-2xl bg-leaf-light p-3">
        <p className="text-base font-extrabold">もらう</p>
        <Toys ids={ex.giveListingIds} />
      </div>
      <ErrorText error={error} />
      {/* 「いいよ」「いやだ」は同じ大きさ・同じ強さにして、どちらかに誘導しない（UX-03, D-044） */}
      <div className="mt-4 grid grid-cols-2 gap-3">
        <button onClick={() => act("partner_child_accept")} className="toy-btn toy-btn-lg">
          🙆 いいよ
        </button>
        <button onClick={() => act("partner_child_decline")} className="toy-btn toy-btn-lg">
          🙅 いやだ
        </button>
      </div>
    </li>
  );
}

export default function Inbox() {
  const ok = useRequireMode("child");
  const { state, session } = useStore();
  const badge = useInboxCount();
  const [notice, setNotice] = useState<string | null>(null);
  if (!ok) return null;
  const me = session.childId;
  const incoming = state.exchanges.filter((e) => e.partnerChildId === me && e.status === "pending_partner_child");
  const others = state.exchanges
    .filter((e) => (e.requesterChildId === me || (e.partnerChildId === me && e.status !== "pending_own_parent")) && !incoming.includes(e))
    .sort((a, b) => Number(isActive(b.status)) - Number(isActive(a.status)));

  return (
    <ChildShell active="/demo/child/inbox/" badge={badge}>
      <ChildTitle>📮 とどいた</ChildTitle>
      {notice && (
        <p role="status" className="toy-card mt-4 bg-sun-light p-4 text-center text-xl font-extrabold">
          {notice}
        </p>
      )}
      <ul className="mt-4 space-y-5">
        {incoming.map((e) => (
          <Incoming key={e.id} ex={e} onAnswered={setNotice} />
        ))}
      </ul>
      {incoming.length === 0 && !notice && <div className="mt-4"><EmptyNote big>いまは ないよ 📭</EmptyNote></div>}

      <h2 className="mt-8 text-xl font-extrabold">こうかんの ようす</h2>
      <ul className="mt-3 space-y-3">
        {others.map((e) => (
          <li key={e.id} className={`toy-card p-3 ${isActive(e.status) ? "" : "opacity-70"}`}>
            <Toys ids={e.requesterChildId === me ? e.getListingIds : e.giveListingIds} />
            <p className="mt-2 text-lg font-bold">{exchangeStatusChildLabel[e.status]}</p>
          </li>
        ))}
        {others.length === 0 && <EmptyNote big>まだ ないよ</EmptyNote>}
      </ul>
    </ChildShell>
  );
}
