"use client";

import { exchangeStatusLabel, formatJst, type ExchangeAction } from "@toy/shared";
import Link from "next/link";
import { useRef, type ReactNode } from "react";
import { ToyPhoto } from "@/components/child-shell";
import { api, ApiError, newIdempotencyKey, type ExchangeItem, type ParentExchange } from "@/lib/api";

const DAY_MS = 24 * 60 * 60 * 1000;

/** 保護者が押す操作の名前（09 §2.3） */
export const ACTION_LABEL: Partial<Record<ExchangeAction, string>> = {
  own_parent_approve: "承認して相手に送る",
  own_parent_reject: "却下する",
  partner_parent_approve: "承認して成立させる",
  partner_parent_reject: "拒否する",
  confirm_receipt: "受け取りを確認した",
  call_off: "その場で取りやめた",
  report_no_show: "相手が来なかった",
  cancel: "キャンセルする",
};

/** 押す前に確かめる操作（元に戻せない） */
export const CONFIRM_ACTIONS: ExchangeAction[] = ["cancel", "call_off", "report_no_show", "own_parent_reject", "partner_parent_reject"];

/** 自分が出す・もらうおもちゃ（申請した側か受けた側かで入れ替える） */
export function sides(ex: ParentExchange): { give: ExchangeItem[]; get: ExchangeItem[] } {
  return ex.role === "requester" ? { give: ex.give, get: ex.get } : { give: ex.get, get: ex.give };
}

/** 承認など、自分の番の操作があるか */
export function needsMe(ex: ParentExchange): boolean {
  return ex.actions.some((a) => a === "own_parent_approve" || a === "partner_parent_approve");
}

/** 期限が2日以内か（「やること」に出す。UX-05） */
export function isDeadlineSoon(ex: ParentExchange, now: Date): boolean {
  return !!ex.stepDeadlineAt && new Date(ex.stepDeadlineAt).getTime() - now.getTime() < 2 * DAY_MS;
}

/** 成立後に片方が受け取りを確認していれば、期限は「自動で完了」の時刻（09 §2.3 E-10） */
export function deadlineText(ex: ParentExchange): string | null {
  if (!ex.stepDeadlineAt) return null;
  const at = formatJst(new Date(ex.stepDeadlineAt));
  return ex.status === "established" && (ex.receipt.mine || ex.receipt.other) ? `${at} に自動で完了` : `期限 ${at} まで`;
}

/**
 * 交換の操作を送る。2回押しや送り直しで同じ操作が2回にならないよう、
 * 結果が分からない（つながらなかった）ときだけ同じ鍵を使い直す（09 T-03）
 */
export function useExchangeAction() {
  const keys = useRef(new Map<string, string>());
  return async (exchangeId: string, action: ExchangeAction, extra: Record<string, unknown> = {}) => {
    const name = `${exchangeId}:${action}:${JSON.stringify(extra)}`;
    const key = keys.current.get(name) ?? newIdempotencyKey();
    keys.current.set(name, key);
    try {
      const r = await api<ParentExchange>(`/v1/exchanges/${exchangeId}/actions`, {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: { action, ...extra },
      });
      keys.current.delete(name);
      return r;
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 0)) keys.current.delete(name);
      throw e;
    }
  };
}

function Thumbs({ items }: { items: ExchangeItem[] }) {
  return (
    // 数が多くても切れないよう、入りきらなければ折り返す（パソコンの複数列の表示。D-069）
    <span className="flex min-w-0 flex-wrap gap-1">
      {items.map((i) => (
        <ToyPhoto key={i.listingId} id={i.listingId} url={i.coverImageUrl} alt={i.name} size="sm" />
      ))}
    </span>
  );
}

/** 交換の1行。リンクはカードの上の部分だけにして、ボタンをリンクの中に入れない */
export function ExchangeCard({ ex, tag, actions }: { ex: ParentExchange; tag?: ReactNode; actions?: ReactNode }) {
  const { give, get } = sides(ex);
  const mine = ex.role === "requester" ? ex.requesterChild : ex.partnerChild;
  const theirs = ex.role === "requester" ? ex.partnerChild : ex.requesterChild;
  const deadline = deadlineText(ex);
  const soon = isDeadlineSoon(ex, new Date());
  return (
    <div className="toy-card overflow-hidden">
      <Link href={`/parent/exchange/?id=${ex.id}`} className="block p-4 transition hover:bg-sky-light/40 active:bg-sky-light">
        {tag && <div className="mb-2">{tag}</div>}
        <p className="text-sm font-bold text-ink-soft">
          {mine.nickname} ⇄ {theirs.nickname}さん（{ex.otherHousehold.displayName}）
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Thumbs items={give} />
          <span className="text-xl text-ink-soft" aria-label="と交換">⇄</span>
          <Thumbs items={get} />
        </div>
        <p className="mt-2 font-extrabold">{exchangeStatusLabel[ex.status]}</p>
        {deadline && <p className={`mt-1 text-sm font-bold ${soon ? "text-cherry-deep" : "text-ink-soft"}`}>{soon && "⏰ "}{deadline}</p>}
        <p className="mt-2 text-right text-xs font-extrabold text-ink-soft">くわしく見る ›</p>
      </Link>
      {actions && <div className="grid grid-cols-2 gap-3 border-t-2 border-dashed border-line px-4 py-3">{actions}</div>}
    </div>
  );
}
