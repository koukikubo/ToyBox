"use client";

import { useCallback, useEffect, useState } from "react";
import { RequireParent } from "@/components/parent-gate";
import { ExchangeCard } from "@/components/parent-exchange";
import { EmptyNote, ErrorText, Loading, ParentPage } from "@/components/ui";
import { api, errorMessage, type Me, type Page, type ParentExchange } from "@/lib/api";

/** 終わった交換（完了・キャンセル・期限切れなど） */
export default function History() {
  return <RequireParent>{(me) => <HistoryPage me={me} />}</RequireParent>;
}

function HistoryPage({ me }: { me: Me }) {
  const [items, setItems] = useState<ParentExchange[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async (cursor: string | null) => {
    try {
      const r = await api<Page<ParentExchange>>(`/v1/exchanges?state=ended&limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      setItems((prev) => (cursor && prev ? [...prev, ...r.items] : r.items));
      setNext(r.nextCursor);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => void load(null), [load]);
  return (
    <ParentPage title="終わった交換" household={me.household.displayName} back="/parent/" width="wide">
      <ErrorText error={error} />
      {!items ? (
        !error && <Loading />
      ) : items.length === 0 ? (
        <EmptyNote>終わった交換はありません</EmptyNote>
      ) : (
        <ul className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((e) => (
            <li key={e.id}>
              <ExchangeCard ex={e} />
            </li>
          ))}
        </ul>
      )}
      {next && <button className="toy-btn w-full" onClick={() => void load(next)}>もっと見る</button>}
    </ParentPage>
  );
}
