"use client";

import { listingStatusLabel } from "@toy/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ToyPhoto } from "@/components/child-shell";
import { RequireParent } from "@/components/parent-gate";
import { ExchangeCard, isDeadlineSoon, needsMe, useExchangeAction } from "@/components/parent-exchange";
import { EmptyNote, ErrorText, Loading, ParentPage } from "@/components/ui";
import { useAccount } from "@/lib/account";
import { api, apiAll, ApiError, errorMessage, type Me, type MyListing, type ParentExchange } from "@/lib/api";
import { avatarEmoji } from "@/lib/avatar";

/** P-01 保護者のホーム（12 §3.2）。やること・進行中の交換・子供モード・出品 */
export default function ParentHome() {
  return <RequireParent>{(me) => <Home me={me} />}</RequireParent>;
}

function Section({ title, icon, count, children }: { title: string; icon: string; count?: number; children: ReactNode }) {
  return (
    <section className="mt-2">
      <h2 className="mb-3 flex items-center gap-2 text-lg font-extrabold">
        <span aria-hidden>{icon}</span>
        {title}
        {!!count && <span className="toy-sticker bg-cherry text-white">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

function Home({ me }: { me: Me }) {
  const { switchToChild } = useAccount();
  const router = useRouter();
  const act = useExchangeAction();
  const [listings, setListings] = useState<MyListing[] | null>(null);
  const [exchanges, setExchanges] = useState<ParentExchange[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [l, e] = await Promise.all([
        apiAll<MyListing>("/v1/my/listings?status=pending_approval,published,reserved,hidden&limit=50"),
        apiAll<ParentExchange>("/v1/exchanges?state=active&limit=50"),
      ]);
      setListings(l);
      setExchanges(e);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const now = new Date();
  const pending = listings?.filter((l) => l.status === "pending_approval") ?? [];
  const mine = exchanges?.filter(needsMe) ?? [];
  const soon = exchanges?.filter((e) => !needsMe(e) && isDeadlineSoon(e, now)) ?? [];
  const active = exchanges?.filter((e) => !mine.includes(e) && !soon.includes(e)) ?? [];
  const shown = listings?.filter((l) => ["published", "reserved", "hidden"].includes(l.status)) ?? [];
  const todo = pending.length + mine.length + soon.length;

  const quick = async (ex: ParentExchange, approve: boolean) => {
    const own = ex.actions.includes("own_parent_approve");
    const action = own ? (approve ? "own_parent_approve" : "own_parent_reject") : approve ? "partner_parent_approve" : "partner_parent_reject";
    const label = approve ? (own ? "承認して相手に送ります" : "承認すると交換が成立します") : "この申し込みを終わりにします";
    if (!confirm(`${label}。よろしいですか？`)) return;
    setBusy(true);
    setError(null);
    try {
      await act(ex.id, action);
      await load();
    } catch (e) {
      setError(errorMessage(e));
      // 別のスマホや相手が先に進めていたら、今の状態を読み直して見せる（docs/16_edge-cases.md A3）
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ParentPage title="ホーム" household={me.household.displayName} width="wide">
      <Link href="/parent/notifications/" className="toy-btn w-full justify-between">
        <span>🔔 お知らせ</span>
        {me.unreadNotifications > 0 ? (
          <span className="toy-sticker bg-cherry text-white">{me.unreadNotifications}件 未読</span>
        ) : (
          <span aria-hidden>›</span>
        )}
      </Link>
      {me.household.exchangeRestricted && (
        <p className="toy-card bg-cherry-light p-4 text-sm font-bold">
          「相手が来なかった」の報告が続いたため、新しい交換の承認を止めています。運営からの連絡をお待ちください。
        </p>
      )}
      <ErrorText error={error} />
      {!listings || !exchanges ? (
        !error && <Loading />
      ) : (
        <>
          <Section title="やること" icon="📌" count={todo}>
            <ul className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
              {pending.map((l) => (
                <li key={l.id} className="toy-card p-4">
                  <span className="toy-sticker bg-sun">出品の確認</span>
                  <div className="mt-3 flex items-center gap-3">
                    <ToyPhoto id={l.id} url={l.coverImageUrl} alt={l.name} size="sm" />
                    <div className="min-w-0">
                      <p className="font-extrabold">{l.name}</p>
                      <p className="text-xs font-bold text-ink-soft">{l.child.nickname}</p>
                    </div>
                  </div>
                  <Link href={`/parent/listing/?id=${l.id}`} className="toy-btn toy-btn-blue mt-3 w-full">写真を確かめる</Link>
                </li>
              ))}
              {mine.map((e) => (
                <li key={e.id}>
                  <ExchangeCard
                    ex={e}
                    tag={
                      <span className="toy-sticker bg-sun">
                        {e.actions.includes("own_parent_approve") ? "お子さんの交換の申し込み" : "届いた申し込み（お子さんは「いいよ」）"}
                      </span>
                    }
                    actions={
                      <>
                        <button className="toy-btn" disabled={busy} onClick={() => void quick(e, false)}>
                          {e.actions.includes("own_parent_approve") ? "却下" : "拒否"}
                        </button>
                        <button className="toy-btn toy-btn-green" disabled={busy} onClick={() => void quick(e, true)}>
                          {e.actions.includes("own_parent_approve") ? "承認して送る" : "承認して成立"}
                        </button>
                      </>
                    }
                  />
                </li>
              ))}
              {soon.map((e) => (
                <li key={e.id}>
                  <ExchangeCard ex={e} tag={<span className="toy-sticker bg-cherry text-white">期限が近い</span>} />
                </li>
              ))}
              {todo === 0 && <EmptyNote>いまは ありません 🎉</EmptyNote>}
            </ul>
          </Section>

          <Section title="進行中の交換" icon="🔁">
            <ul className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
              {active.map((e) => (
                <li key={e.id}>
                  <ExchangeCard ex={e} />
                </li>
              ))}
              {active.length === 0 && <EmptyNote>進行中の交換はありません</EmptyNote>}
            </ul>
            <Link href="/parent/history/" className="mt-3 block text-right text-sm font-bold text-ink-soft underline">終わった交換を見る</Link>
          </Section>
        </>
      )}

      <Section title="子供の画面にする" icon="🧒">
        {me.children.length === 0 ? (
          <EmptyNote>まだ子供が登録されていません。</EmptyNote>
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
            {me.children.map((c, i) => (
              <button
                key={c.id}
                className={`toy-btn flex-col gap-1 py-4 ${i % 2 ? "toy-btn-blue" : "toy-btn-yellow"}`}
                onClick={async () => {
                  await switchToChild(c.id);
                  router.push("/child/");
                }}
              >
                <span className="text-4xl" aria-hidden>{avatarEmoji(c.avatar)}</span>
                <span className="font-extrabold">{c.nickname}</span>
              </button>
            ))}
          </div>
        )}
        <p className="mt-2 text-xs font-bold text-ink-soft">子供の画面から戻るときは、右上の 🔒 を1秒長押しして PIN を入れます</p>
      </Section>

      {shown.length > 0 && (
        <Section title="公開中・交換中の出品" icon="🧸">
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {shown.map((l) => (
              <li key={l.id}>
                <Link href={`/parent/listing/?id=${l.id}`} className="toy-card flex items-center gap-3 p-3">
                  <ToyPhoto id={l.id} url={l.coverImageUrl} alt={l.name} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 font-extrabold leading-snug">{l.name}</p>
                    <p className="text-xs font-bold text-ink-soft">{l.child.nickname}・{listingStatusLabel[l.status]}</p>
                  </div>
                  <span aria-hidden>›</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <nav className="grid gap-3 pt-2 md:grid-cols-2">
        <Link href="/parent/children/" className="toy-btn justify-between">👧 子供の登録・変更 <span aria-hidden>›</span></Link>
        <Link href="/parent/settings/" className="toy-btn justify-between">⚙️ 設定 <span aria-hidden>›</span></Link>
      </nav>
    </ParentPage>
  );
}
