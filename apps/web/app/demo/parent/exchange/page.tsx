"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import {
  applyExchangeAction,
  canPerform,
  endReasonLabel,
  exchangeStatusLabel,
  nextDeadline,
  isVisibleTo,
  MEETING_SAFETY_TIPS,
  MESSAGE_MAX_LENGTH,
  formatJst,
  sendMessage,
  type ExchangeAction,
} from "@toy/shared";
import { useStore } from "@/lib/demo-store";
import { DemoBar, ErrorText, ToyEmoji, useRequireMode } from "@/components/demo/ui";

const ACTION_LABEL: Partial<Record<ExchangeAction, string>> = {
  own_parent_approve: "承認して相手に送る",
  own_parent_reject: "却下する",
  partner_parent_approve: "承認して成立させる",
  partner_parent_reject: "拒否する",
  confirm_receipt: "受け取りを確認した",
  call_off: "その場で取りやめた",
  report_no_show: "相手が来なかった",
  cancel: "キャンセルする",
};

const CONFIRM_ACTIONS: ExchangeAction[] = ["cancel", "call_off", "report_no_show", "own_parent_reject", "partner_parent_reject"];
/** 成立のあと、うまくいかなかったときの操作（下にまとめて小さく出す） */
const TROUBLE_ACTIONS: ExchangeAction[] = ["call_off", "report_no_show", "cancel"];

function Detail() {
  const ok = useRequireMode("parent");
  const id = useSearchParams().get("id");
  const { state, session, actor, run } = useStore();
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  if (!ok) return null;

  const ex = state.exchanges.find((e) => e.id === id);
  if (!ex || !isVisibleTo(ex, session.familyId)) {
    return (
      <div className="p-6">
        <div className="toy-card p-6 text-center">
          <p className="font-bold">この交換は表示できません。</p>
          <Link href="/demo/parent/" className="toy-btn mt-4 w-full">戻る</Link>
        </div>
      </div>
    );
  }
  const child = (cid: string) => state.children.find((c) => c.id === cid);
  const listing = (lid: string) => state.listings.find((l) => l.id === lid)!;
  const mineIsRequester = ex.requesterFamilyId === session.familyId;
  const myGive = mineIsRequester ? ex.giveListingIds : ex.getListingIds;
  const myGet = mineIsRequester ? ex.getListingIds : ex.giveListingIds;
  const partnerFamily = state.families.find((f) => f.id === (mineIsRequester ? ex.partnerFamilyId : ex.requesterFamilyId));

  const actions = (Object.keys(ACTION_LABEL) as ExchangeAction[]).filter(
    (a) =>
      canPerform(ex, a, actor) &&
      isAllowedNow(a) &&
      !(a === "confirm_receipt" && ex.receiptConfirmedBy.includes(session.familyId)),
  );
  const deadline = nextDeadline(ex);
  const fmt = formatJst;
  function isAllowedNow(a: ExchangeAction) {
    const map: Record<string, ExchangeAction[]> = {
      pending_own_parent: ["own_parent_approve", "own_parent_reject", "cancel"],
      pending_partner_child: ["cancel"],
      pending_partner_parent: ["partner_parent_approve", "partner_parent_reject", "cancel"],
      established: ["confirm_receipt", "call_off", "report_no_show", "cancel"],
    };
    return map[ex!.status]?.includes(a) ?? false;
  }

  const act = (a: ExchangeAction) => {
    if (a === "confirm_receipt" && ex.receiptConfirmedBy.includes(session.familyId)) return;
    if (CONFIRM_ACTIONS.includes(a) && !confirm(`「${ACTION_LABEL[a]}」でよいですか？`)) return;
    setError(run((s, ac, _id, now) => applyExchangeAction(s, ex.id, a, ac, now)));
  };

  const ToyList = ({ ids }: { ids: string[] }) => (
    <ul className="mt-2 space-y-2">
      {ids.map((lid) => (
        <li key={lid} className="flex items-center gap-3">
          <ToyEmoji listing={listing(lid)} size="sm" />
          <span className="font-extrabold leading-snug">{listing(lid).name}</span>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="bg-pop-stripes min-h-dvh">
      <DemoBar />
      <main className="mx-auto max-w-3xl px-4 pb-10 pt-4 md:px-8">
        <Link href="/demo/parent/" className="toy-btn text-sm">← ホーム</Link>
        <section className="toy-card mt-4 p-4">
          <h1 className="text-xl font-extrabold">交換の詳細</h1>
          <p className="mt-2"><span className="toy-sticker bg-sun text-sm">{exchangeStatusLabel[ex.status]}</span></p>
          {ex.endReason && <p className="mt-2 text-sm font-bold text-ink-soft">{endReasonLabel[ex.endReason]}</p>}
          {deadline && (
            <p className="mt-3 rounded-2xl border border-sun-deep bg-sun-light p-3 text-sm font-bold">
              <span className="block text-base font-extrabold">⏰ {fmt(deadline.at)}{deadline.kind === "auto_complete" ? " に自動で完了" : " まで"}</span>
              {deadline.kind === "auto_complete"
                ? "受け取っていない場合は「相手が来なかった」を押してください"
                : "過ぎると、この交換は終了します"}
            </p>
          )}
        </section>

        {/* 子供の画面（とどいた）と同じく、「出す」を上、「もらう」を下にする */}
        <section className="mt-4 rounded-3xl border border-line bg-cherry-light p-3">
          <p className="text-xs font-extrabold">出す（{child(mineIsRequester ? ex.requesterChildId : ex.partnerChildId)?.nickname}）</p>
          <ToyList ids={myGive} />
        </section>
        <p className="my-1 text-center text-xl font-extrabold" aria-hidden>⇅</p>
        <section className="rounded-3xl border border-line bg-leaf-light p-3">
          <p className="text-xs font-extrabold">もらう（{child(mineIsRequester ? ex.partnerChildId : ex.requesterChildId)?.nickname}さん）</p>
          <ToyList ids={myGet} />
        </section>

        <div className="mt-4">
          <ErrorText error={error} />
        </div>
        <div className="mt-5 grid gap-3">
          {/* 主な操作を大きく、うまくいかなかったときの操作は下にまとめて小さくする */}
          {actions.filter((a) => !TROUBLE_ACTIONS.includes(a)).map((a) => (
            <button
              key={a}
              onClick={() => act(a)}
              className={`toy-btn ${a.endsWith("approve") || a === "confirm_receipt" ? "toy-btn-green toy-btn-lg" : ""}`}
            >
              {ACTION_LABEL[a]}
            </button>
          ))}
          {actions.some((a) => TROUBLE_ACTIONS.includes(a)) && (
            <div className="mt-2 rounded-3xl border border-dashed border-line bg-white/70 p-3">
              <p className="text-xs font-extrabold text-ink-soft">うまくいかなかったとき</p>
              <div className="mt-2 grid gap-2">
                {actions.filter((a) => TROUBLE_ACTIONS.includes(a)).map((a) => (
                  <button key={a} onClick={() => act(a)} className="toy-btn text-sm">
                    {ACTION_LABEL[a]}
                  </button>
                ))}
              </div>
            </div>
          )}
          {ex.status === "pending_partner_child" && <p className="text-sm font-bold text-ink-soft">相手のお子さんの返事を待っています。</p>}
          {ex.status === "established" && ex.receiptConfirmedBy.length === 1 && (
            <p className="text-sm font-bold text-ink-soft">
              {ex.receiptConfirmedBy.includes(session.familyId) ? "相手の受け取りの確認を待っています。" : "相手は受け取りを確認しました。"}
            </p>
          )}
        </div>

        {ex.status === "established" && (
          <section className="toy-card mt-7 p-4">
            <h2 className="text-lg font-extrabold">💬 {partnerFamily?.displayName}とのメッセージ</h2>
            <p className="text-xs font-bold text-ink-soft">日時と場所を決めましょう。交換が終わると、メッセージは削除されます。</p>
            <ul className="mt-3 space-y-1 rounded-2xl border border-line bg-sun-light p-3 text-xs font-bold">
              <li className="text-sm font-extrabold">🛡️ 安全のために</li>
              {MEETING_SAFETY_TIPS.map((t) => (
                <li key={t}>・{t}</li>
              ))}
            </ul>
            <ul className="mt-3 space-y-2">
              {ex.messages.map((m) => {
                const mine = m.fromFamilyId === session.familyId;
                return (
                  <li key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                    <span className={`max-w-[80%] rounded-2xl border border-line px-3 py-2 text-sm ${mine ? "bg-sky-light" : "bg-white"}`}>{m.text}</span>
                  </li>
                );
              })}
            </ul>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const r = run((s, ac, newId, now) => sendMessage(s, ex.id, text, ac, newId, now));
                setError(r);
                if (!r) setText("");
              }}
            >
              <input
                className="toy-input min-w-0 flex-1 text-base"
                value={text}
                maxLength={MESSAGE_MAX_LENGTH}
                onChange={(e) => setText(e.target.value)}
                placeholder="メッセージ（文字のみ）"
              />
              <button className="toy-btn toy-btn-blue">送信</button>
            </form>
          </section>
        )}

        <button
          onClick={() => alert("プロトタイプのため、通報は送信されません。本番では運営が確認し、重大な内容は自動で非公開になります。")}
          className="mt-8 min-h-11 w-full text-sm font-bold text-cherry-deep underline"
        >
          この交換・相手を通報する
        </button>
      </main>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Detail />
    </Suspense>
  );
}
