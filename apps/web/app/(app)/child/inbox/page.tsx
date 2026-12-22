"use client";

import { exchangeStatusChildLabel, isActive } from "@toy/shared";
import { useCallback, useEffect, useState } from "react";
import { ChildShell, ChildTitle, incomingCount, RequireChild, ToyPhoto } from "@/components/child-shell";
import { EmptyNote, ErrorText, Loading } from "@/components/ui";
import { api, apiAll, errorMessage, newIdempotencyKey, type Child, type ChildExchange, type ExchangeItem, type Page } from "@/lib/api";
import { avatarEmoji } from "@/lib/avatar";
import { ToyName } from "@/components/toy-name";

/** C-05 とどいた（FR-041）。届いた申し込みに「いいよ」「いやだ」で答え、交換のようすを見る */
export default function Inbox() {
  return <RequireChild>{({ child }) => <InboxPage child={child} />}</RequireChild>;
}

function InboxPage({ child }: { child: Child }) {
  const [active, setActive] = useState<ChildExchange[] | null>(null);
  const [ended, setEnded] = useState<ChildExchange[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [a, e] = await Promise.all([
        apiAll<ChildExchange>("/v1/exchanges?state=active&limit=50"),
        api<Page<ChildExchange>>("/v1/exchanges?state=ended&limit=20"),
      ]);
      setActive(a);
      setEnded(e.items);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const incoming = active?.filter((e) => e.actions.includes("partner_child_accept")) ?? [];
  const others = [...(active ?? []).filter((e) => !incoming.includes(e)), ...ended];

  return (
    <ChildShell child={child} active="/child/inbox/" badge={active ? incomingCount(active) : 0}>
      <ChildTitle>📮 とどいた</ChildTitle>
      {notice && (
        <p role="status" className="toy-card mt-4 bg-sun-light p-4 text-center text-xl font-extrabold">{notice}</p>
      )}
      <ErrorText error={error} />
      {!active ? (
        !error && <Loading />
      ) : (
        <>
          <ul className="mt-4 space-y-5">
            {incoming.map((e) => (
              <Incoming
                key={e.id}
                ex={e}
                onAnswered={(m) => {
                  setNotice(m);
                  void load();
                }}
              />
            ))}
          </ul>
          {incoming.length === 0 && !notice && (
            <div className="mt-4">
              <EmptyNote>いまは ないよ 📭</EmptyNote>
            </div>
          )}
          <h2 className="mt-8 text-xl font-extrabold">こうかんの ようす</h2>
          <ul className="mt-3 space-y-3">
            {others.map((e) => (
              <li key={e.id} className={`toy-card p-3 ${isActive(e.status) ? "" : "opacity-70"}`}>
                {/* 自分が もらう おもちゃを見せる */}
                <Toys items={e.role === "requester" ? e.get : e.give} />
                <p className="mt-2 text-lg font-bold">{exchangeStatusChildLabel[e.status]}</p>
              </li>
            ))}
            {others.length === 0 && <EmptyNote>まだ ないよ</EmptyNote>}
          </ul>
        </>
      )}
    </ChildShell>
  );
}

function Toys({ items }: { items: ExchangeItem[] }) {
  return (
    <span className="flex flex-wrap gap-2">
      {items.map((i) => (
        <span key={i.listingId} className="flex items-center gap-2 rounded-2xl border-2 border-ink bg-white p-1 pr-2">
          <ToyPhoto id={i.listingId} url={i.coverImageUrl} size="sm" />
          <span className="text-sm font-bold"><ToyName name={i.name} reading={i.nameReading} /></span>
        </span>
      ))}
    </span>
  );
}

function Incoming({ ex, onAnswered }: { ex: ChildExchange; onAnswered: (message: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(newIdempotencyKey);
  const from = ex.requesterChild;

  const act = async (action: "partner_child_accept" | "partner_child_decline") => {
    setBusy(true);
    setError(null);
    try {
      await api(`/v1/exchanges/${ex.id}/actions`, {
        method: "POST",
        // 「いいよ」と「いやだ」で鍵を分ける（同じ鍵で別の操作を送らない）
        headers: { "Idempotency-Key": `${key}-${action === "partner_child_accept" ? "a" : "d"}` },
        body: { action },
      });
      onAnswered(action === "partner_child_accept" ? "おうちのひとが かくにんするよ" : "わかったよ。おともだちに つたえるね");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="toy-card p-4">
      <p className="flex items-center gap-2 text-lg font-extrabold">
        <span className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-ink bg-sun-light text-2xl" aria-hidden>
          {avatarEmoji(from.avatar)}
        </span>
        <span>
          {from.nickname} から
          <span className="block">「こうかん したいな」</span>
        </span>
      </p>
      {/* 自分のおもちゃがなくなることを先に分かってもらうため、「あげる」を上にする（12 §5.1） */}
      <div className="mt-3 rounded-2xl bg-cherry-light p-3">
        <p className="text-base font-extrabold">あげる</p>
        <Toys items={ex.get} />
      </div>
      <p className="my-1 text-center text-2xl" aria-hidden>⇅</p>
      <div className="rounded-2xl bg-leaf-light p-3">
        <p className="text-base font-extrabold">もらう</p>
        <Toys items={ex.give} />
      </div>
      <ErrorText error={error} />
      {/* 「いいよ」「いやだ」は同じ大きさ・同じ強さにして、どちらかに誘導しない（UX-03, D-044） */}
      <div className="mt-4 grid grid-cols-2 gap-3">
        <button disabled={busy} onClick={() => void act("partner_child_accept")} className="toy-btn toy-btn-lg">🙆 いいよ</button>
        <button disabled={busy} onClick={() => void act("partner_child_decline")} className="toy-btn toy-btn-lg">🙅 いやだ</button>
      </div>
    </li>
  );
}
