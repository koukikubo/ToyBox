"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { RequireParent } from "@/components/parent-gate";
import { EmptyNote, ErrorText, Loading, ParentPage } from "@/components/ui";
import { useAccount } from "@/lib/account";
import { api, errorMessage, type Me, type Notification, type Page } from "@/lib/api";

/** P-07 お知らせ（D-051 のアプリの中の通知）。30日で消える */
export default function Notifications() {
  return <RequireParent>{(me) => <NotificationsPage me={me} />}</RequireParent>;
}

function NotificationsPage({ me }: { me: Me }) {
  const { reload } = useAccount();
  const router = useRouter();
  const [items, setItems] = useState<Notification[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (cursor: string | null) => {
    try {
      const r = await api<Page<Notification>>(`/v1/notifications?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      setItems((prev) => (cursor && prev ? [...prev, ...r.items] : r.items));
      setNext(r.nextCursor);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => void load(null), [load]);

  const markRead = async (body: { ids: string[] } | { all: true }) => {
    await api("/v1/notifications/read", { method: "POST", body }).catch(() => undefined);
    await reload();
  };

  const unread = items?.some((n) => !n.read) ?? false;
  return (
    <ParentPage title="お知らせ" household={me.household.displayName} back="/parent/">
      <ErrorText error={error} />
      {unread && (
        <button
          className="toy-btn w-full text-sm"
          onClick={async () => {
            await markRead({ all: true });
            setItems((prev) => prev?.map((n) => ({ ...n, read: true })) ?? null);
          }}
        >
          すべて読んだことにする
        </button>
      )}
      {!items ? (
        !error && <Loading />
      ) : items.length === 0 ? (
        <EmptyNote>お知らせはありません（30日たつと消えます）</EmptyNote>
      ) : (
        <ul className="space-y-3">
          {items.map((n) => (
            <li key={n.id}>
              <button
                className={`toy-card block w-full p-4 text-left ${n.read ? "opacity-70" : "bg-sun-light"}`}
                onClick={async () => {
                  if (!n.read) await markRead({ ids: [n.id] });
                  // 開く先は、この画面の中だけにする（念のため。サーバーは決まったパスしか作らない）
                  router.push(n.path.startsWith("/") && !n.path.startsWith("//") ? n.path : "/parent/");
                }}
              >
                <p className="flex items-center gap-2 font-extrabold">
                  {!n.read && <span className="h-3 w-3 shrink-0 rounded-full bg-cherry" aria-label="未読" />}
                  {n.title}
                </p>
                <p className="mt-1 text-sm">{n.body}</p>
                <p className="mt-1 text-xs text-ink-soft">{new Date(n.createdAt).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</p>
              </button>
            </li>
          ))}
        </ul>
      )}
      {next && (
        <button className="toy-btn w-full" onClick={() => void load(next)}>もっと見る</button>
      )}
    </ParentPage>
  );
}
