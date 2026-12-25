"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ageAt,
  applyExchangeAction,
  decideListing,
  exchangeStatusLabel,
  formatJst,
  isActive,
  isVisibleTo,
  listingStatusLabel,
  nextDeadline,
  withdrawListing,
  type Exchange,
} from "@toy/shared";
import { useStore } from "@/lib/demo-store";
import { DemoBar, EmptyNote, ErrorText, Logo, ToyEmoji, useRequireMode } from "@/components/demo/ui";

const DAY_MS = 24 * 60 * 60 * 1000;
/** 「期限が近い」とする残り時間（12 §6） */
const SOON_MS = 2 * DAY_MS;

function Section({ title, icon, count, children }: { title: string; icon: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="mb-3 flex items-center gap-2 text-lg font-extrabold">
        <span aria-hidden>{icon}</span>
        {title}
        {count !== undefined && count > 0 && <span className="toy-sticker bg-cherry text-white">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

function Deadline({ ex, now }: { ex: Exchange; now: Date }) {
  const d = nextDeadline(ex);
  if (!d) return null;
  const soon = d.at.getTime() - now.getTime() < DAY_MS;
  return (
    <p className={`mt-1 text-sm font-bold ${soon ? "text-cherry-deep" : "text-ink-soft"}`}>
      {soon && "⏰ "}
      {d.kind === "auto_complete" ? `${formatJst(d.at)} に自動で完了` : `期限 ${formatJst(d.at)} まで`}
    </p>
  );
}

/** 交換の1行。tag は上の見出し、actions はカードの中の下に置くボタン */
function ExchangeRow({ ex, now, tag, actions }: { ex: Exchange; now: Date; tag?: React.ReactNode; actions?: React.ReactNode }) {
  const { state, session } = useStore();
  const name = (id: string) => state.children.find((c) => c.id === id)?.nickname;
  const emojis = (ids: string[]) => ids.map((id) => state.listings.find((l) => l.id === id)?.emoji).join("");
  const iAmRequester = ex.requesterFamilyId === session.familyId;
  const [mine, theirs] = iAmRequester ? [ex.giveListingIds, ex.getListingIds] : [ex.getListingIds, ex.giveListingIds];
  return (
    <div className="toy-card overflow-hidden">
      {/* ボタンをリンクの中に入れないよう、リンクはカードの上の部分だけにする */}
      <Link href={`/demo/parent/exchange/?id=${ex.id}`} className="block p-4 transition hover:bg-sky-light/40 active:bg-sky-light">
      {tag && <div className="mb-2">{tag}</div>}
      <p className="text-sm font-bold text-ink-soft">
        {iAmRequester ? `${name(ex.requesterChildId)} ⇄ ${name(ex.partnerChildId)}さん` : `${name(ex.partnerChildId)} ⇄ ${name(ex.requesterChildId)}さん`}
      </p>
      <p className="mt-1 text-3xl">
        {emojis(mine)} <span className="text-xl text-ink-soft">⇄</span> {emojis(theirs)}
      </p>
      <p className="mt-1 font-extrabold">{exchangeStatusLabel[ex.status]}</p>
      <Deadline ex={ex} now={now} />
      <p className="mt-2 text-right text-xs font-extrabold text-ink-soft">くわしく見る ›</p>
      </Link>
      {actions && <div className="grid grid-cols-2 gap-3 border-t-2 border-dashed border-line px-4 py-3">{actions}</div>}
    </div>
  );
}

// P-01 保護者のホーム
export default function ParentHome() {
  const ok = useRequireMode("parent");
  const { state, session, setSession, run } = useStore();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  if (!ok) return null;

  const now = new Date();
  const family = state.families.find((f) => f.id === session.familyId)!;
  const kids = state.children.filter((c) => c.familyId === family.id);
  const pendingListings = state.listings.filter((l) => l.familyId === family.id && l.status === "pending_approval");
  const visible = state.exchanges.filter((e) => isVisibleTo(e, family.id));
  const needsMe = visible.filter(
    (e) =>
      (e.status === "pending_own_parent" && e.requesterFamilyId === family.id) ||
      (e.status === "pending_partner_parent" && e.partnerFamilyId === family.id),
  );
  // 期限が近い交換も「やること」に出す（UX-05）
  const soon = visible.filter((e) => {
    if (needsMe.includes(e) || !isActive(e.status)) return false;
    const d = nextDeadline(e);
    return d && d.at.getTime() - now.getTime() < SOON_MS;
  });
  const active = visible.filter((e) => isActive(e.status) && !needsMe.includes(e) && !soon.includes(e));
  const done = visible.filter((e) => !isActive(e.status));
  const myListings = state.listings.filter((l) => l.familyId === family.id && ["published", "reserved", "hidden"].includes(l.status));
  const todo = pendingListings.length + needsMe.length + soon.length;

  const quick = (ex: Exchange, approve: boolean) => {
    const action =
      ex.status === "pending_own_parent"
        ? approve ? "own_parent_approve" : "own_parent_reject"
        : approve ? "partner_parent_approve" : "partner_parent_reject";
    const label = approve ? (ex.status === "pending_own_parent" ? "承認して相手に送ります" : "承認すると交換が成立します") : "この申し込みを終わりにします";
    if (!confirm(`${label}。よろしいですか？`)) return;
    setError(run((s, actor, _id, n) => applyExchangeAction(s, ex.id, action, actor, n)));
  };

  return (
    <div className="bg-pop-stripes min-h-dvh">
      <DemoBar />
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 md:px-8">
        <div>
          <Logo />
          <p className="mt-0.5 text-sm font-bold">
            {family.displayName}
            <span className="ml-2 text-xs text-ink-soft">保護者モード・{family.area}</span>
          </p>
        </div>
        <span className="toy-sticker bg-sky-light">👪 保護者</span>
        </div>
      </header>
      {/* パソコンでは広く使う（D-069） */}
      <main className="mx-auto max-w-6xl px-4 pb-12 md:px-8">
        <div className="mt-4">
          <ErrorText error={error} />
        </div>

        <Section title="やること" icon="📌" count={todo}>
          <ul className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
            {pendingListings.map((l) => (
              <li key={l.id} className="toy-card p-4">
                <span className="toy-sticker bg-sun">出品の確認</span>
                <div className="mt-3 flex gap-3">
                  <ToyEmoji listing={l} size="sm" />
                  <div className="min-w-0">
                    <p className="font-extrabold">{l.name}</p>
                    <p className="text-xs font-bold text-ink-soft">{state.children.find((c) => c.id === l.childId)?.nickname}・{l.category}</p>
                    {l.description && <p className="mt-1 text-sm">{l.description}</p>}
                  </div>
                </div>
                <p className="mt-3 rounded-xl bg-sun-light p-2 text-xs font-bold">写真に顔・名札・制服・住所が写っていないか、禁止品でないかを確かめてください</p>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <button className="toy-btn" onClick={() => confirm("この出品を却下しますか？") && setError(run((s, a) => decideListing(s, l.id, false, a)))}>
                    却下
                  </button>
                  <button className="toy-btn toy-btn-green" onClick={() => setError(run((s, a) => decideListing(s, l.id, true, a)))}>
                    承認して公開
                  </button>
                </div>
              </li>
            ))}
            {needsMe.map((e) => (
              <li key={e.id}>
                <ExchangeRow
                  ex={e}
                  now={now}
                  tag={
                    <span className="toy-sticker bg-sun">
                      {e.status === "pending_own_parent" ? "お子さんの交換の申し込み" : "届いた申し込み（お子さんは「いいよ」）"}
                    </span>
                  }
                  actions={
                    <>
                      <button className="toy-btn" onClick={() => quick(e, false)}>
                        {e.status === "pending_own_parent" ? "却下" : "拒否"}
                      </button>
                      <button className="toy-btn toy-btn-green" onClick={() => quick(e, true)}>
                        {e.status === "pending_own_parent" ? "承認して送る" : "承認して成立"}
                      </button>
                    </>
                  }
                />
              </li>
            ))}
            {soon.map((e) => (
              <li key={e.id}>
                <ExchangeRow ex={e} now={now} tag={<span className="toy-sticker bg-cherry text-white">期限が近い</span>} />
              </li>
            ))}
            {todo === 0 && <EmptyNote>いまは ありません 🎉</EmptyNote>}
          </ul>
        </Section>

        <Section title="進行中の交換" icon="🔁">
          <ul className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
            {active.map((e) => (
              <li key={e.id}>
                <ExchangeRow ex={e} now={now} />
              </li>
            ))}
            {active.length === 0 && <EmptyNote>進行中の交換はありません</EmptyNote>}
          </ul>
        </Section>

        <Section title="子供モードにする" icon="🧒">
          <ul className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-6">
            {kids.map((c, i) => (
              <li key={c.id}>
                <button
                  onClick={() => {
                    setSession({ familyId: family.id, mode: "child", childId: c.id });
                    router.push("/demo/child/");
                  }}
                  className={`toy-btn w-full flex-col py-4 ${i % 2 ? "toy-btn-blue" : "toy-btn-yellow"}`}
                >
                  <span className="text-5xl">{c.avatar}</span>
                  <span className="text-lg">{c.nickname}</span>
                  <span className="text-xs">{ageAt(c.birthMonth, now)}さい</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs font-bold text-ink-soft">子供モードから戻るときは、右上の 🔒 を1秒長押しして PIN を入れます</p>
        </Section>

        <Section title="公開中・交換中の出品" icon="🧸">
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {myListings.map((l) => (
              <li key={l.id} className="toy-card flex items-center gap-3 p-3">
                <ToyEmoji listing={l} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 font-extrabold leading-snug">{l.name}</p>
                  <p className="text-xs font-bold text-ink-soft">{listingStatusLabel[l.status]}</p>
                </div>
                {l.status === "published" && (
                  <button className="toy-btn text-sm" onClick={() => confirm("この出品を取り下げますか？") && setError(run((s, a) => withdrawListing(s, l.id, a)))}>
                    取り下げ
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Section>

        {done.length > 0 && (
          <Section title="終わった交換" icon="📦">
            <ul className="grid items-start gap-4 opacity-80 md:grid-cols-2 xl:grid-cols-3">
              {done.map((e) => (
                <li key={e.id}>
                  <ExchangeRow ex={e} now={now} />
                </li>
              ))}
            </ul>
          </Section>
        )}

        {/* 広告枠の場所（D-030, D-044：保護者モードのホームの下だけ。MVP では配信しない） */}
        <div className="mt-10 rounded-2xl border border-dashed border-line bg-white/70 p-5 text-center text-xs font-bold text-ink-soft">
          <span className="toy-sticker mb-1 bg-white">広告</span>
          <p>子供向けのコンテンツの広告枠（利用者が増えてから配信）</p>
        </div>

        {/* 応援ボタン（D-007, D-033：外部の支援サービスへのリンク。子供モードには出さない） */}
        <a
          href="#support"
          onClick={(e) => {
            e.preventDefault();
            alert("見本では、外部の支援サービスへのリンクの代わりです");
          }}
          className="toy-btn toy-btn-red mt-4 w-full"
        >
          💗 このアプリを応援する
        </a>
        <p className="mt-2 text-center text-xs text-ink-soft">応援しても、交換には何も影響しません</p>
      </main>
    </div>
  );
}
