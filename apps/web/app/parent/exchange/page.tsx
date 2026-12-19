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
  sendMessage,
  type ExchangeAction,
} from "@toy/shared";
import { useStore } from "@/lib/store";
import { DemoBar, ErrorText, ToyEmoji, useRequireMode } from "@/components/ui";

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
        <p>この交換は表示できません。</p>
        <Link href="/parent/" className="text-blue-600 underline">戻る</Link>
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
  const fmt = (d: Date) => `${d.getMonth() + 1}月${d.getDate()}日 ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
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
          <span className="font-bold">{listing(lid).name}</span>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="min-h-dvh bg-gray-50">
      <DemoBar />
      <main className="px-4 pb-10 pt-4">
        <Link href="/parent/" className="text-sm text-blue-600">← 保護者ホーム</Link>
        <h1 className="mt-2 text-xl font-bold">交換の詳細</h1>
        <p className="mt-1 inline-block rounded-full bg-amber-100 px-3 py-1 text-sm font-bold">{exchangeStatusLabel[ex.status]}</p>
        {ex.endReason && <p className="mt-1 text-sm text-gray-600">{endReasonLabel[ex.endReason]}</p>}
        {deadline && (
          <p className="mt-1 text-sm text-gray-600">
            {deadline.kind === "auto_complete"
              ? `${fmt(deadline.at)} に自動で完了します（受け取っていない場合は「相手が来なかった」を押してください）`
              : `期限：${fmt(deadline.at)}（過ぎると、この交換は終了します）`}
          </p>
        )}

        <div className="mt-4 grid grid-cols-2 gap-3">
          <section className="rounded-2xl bg-white p-3">
            <p className="text-xs text-gray-500">出す（{child(mineIsRequester ? ex.requesterChildId : ex.partnerChildId)?.nickname}）</p>
            <ToyList ids={myGive} />
          </section>
          <section className="rounded-2xl bg-white p-3">
            <p className="text-xs text-gray-500">もらう（{child(mineIsRequester ? ex.partnerChildId : ex.requesterChildId)?.nickname}さん）</p>
            <ToyList ids={myGet} />
          </section>
        </div>

        <div className="mt-4">
          <ErrorText error={error} />
        </div>
        <div className="mt-4 grid gap-2">
          {actions.map((a) => (
            <button
              key={a}
              onClick={() => act(a)}
              className={`rounded-xl py-3 font-bold ${a.endsWith("approve") || a === "confirm_receipt" ? "bg-gray-800 text-white" : "bg-white text-gray-700 shadow-sm"}`}
            >
              {ACTION_LABEL[a]}
            </button>
          ))}
          {ex.status === "pending_partner_child" && <p className="text-sm text-gray-500">相手のお子さんの返事を待っています。</p>}
          {ex.status === "established" && ex.receiptConfirmedBy.length === 1 && (
            <p className="text-sm text-gray-500">
              {ex.receiptConfirmedBy.includes(session.familyId) ? "相手の受け取りの確認を待っています。" : "相手は受け取りを確認しました。"}
            </p>
          )}
        </div>

        {ex.status === "established" && (
          <section className="mt-6 rounded-2xl bg-white p-4">
            <h2 className="font-bold">{partnerFamily?.displayName}とのメッセージ</h2>
            <p className="text-xs text-gray-500">日時と場所を決めましょう。交換が終わると、メッセージは削除されます。</p>
            <ul className="mt-3 space-y-1 rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
              {MEETING_SAFETY_TIPS.map((t) => (
                <li key={t}>・{t}</li>
              ))}
            </ul>
            <ul className="mt-3 space-y-2">
              {ex.messages.map((m) => {
                const mine = m.fromFamilyId === session.familyId;
                return (
                  <li key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                    <span className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${mine ? "bg-gray-800 text-white" : "bg-gray-100"}`}>{m.text}</span>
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
                className="min-w-0 flex-1 rounded-xl border border-gray-300 p-2"
                value={text}
                maxLength={MESSAGE_MAX_LENGTH}
                onChange={(e) => setText(e.target.value)}
                placeholder="メッセージ（文字のみ）"
              />
              <button className="rounded-xl bg-gray-800 px-4 font-bold text-white">送信</button>
            </form>
          </section>
        )}

        <button
          onClick={() => alert("プロトタイプのため、通報は送信されません。本番では運営が確認し、重大な内容は自動で非公開になります。")}
          className="mt-6 w-full rounded-xl py-2 text-sm text-red-600 underline"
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
