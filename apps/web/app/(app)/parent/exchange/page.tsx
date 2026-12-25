"use client";

import {
  CALL_OFF_REASON_LABEL,
  endReasonLabel,
  exchangeStatusLabel,
  MEETING_SAFETY_TIPS,
  BLOCKED_PARENT_MESSAGE,
  findBlocked,
  MESSAGE_MAX_LENGTH,
  REPORT_CATEGORY_LABEL,
  type ExchangeAction,
  type ReportCategory,
} from "@toy/shared";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { ToyPhoto } from "@/components/child-shell";
import { RequireParent } from "@/components/parent-gate";
import { ACTION_LABEL, CONFIRM_ACTIONS, deadlineText, sides, useExchangeAction } from "@/components/parent-exchange";
import { ErrorText, InfoText, Loading, ParentPage } from "@/components/ui";
import { api, ApiError, errorMessage, type ExchangeItem, type Me, type Message, type ParentExchange } from "@/lib/api";
import { avatarEmoji } from "@/lib/avatar";

/** 成立のあと、うまくいかなかったときの操作（下にまとめて小さく出す） */
const TROUBLE_ACTIONS: ExchangeAction[] = ["call_off", "report_no_show", "cancel"];

/** P-03 交換の詳細（FR-042〜063、09 §2.3） */
export default function Page() {
  return (
    <Suspense>
      <RequireParent>{(me) => <ExchangePage me={me} />}</RequireParent>
    </Suspense>
  );
}

function ToyList({ items }: { items: ExchangeItem[] }) {
  return (
    <ul className="mt-2 space-y-2">
      {items.map((i) => (
        <li key={i.listingId} className="flex items-center gap-3">
          <ToyPhoto id={i.listingId} url={i.coverImageUrl} alt={i.name} size="sm" />
          <span className="font-extrabold leading-snug">{i.name}</span>
        </li>
      ))}
    </ul>
  );
}

function ExchangePage({ me }: { me: Me }) {
  const id = useSearchParams().get("id") ?? "";
  const act = useExchangeAction();
  const [ex, setEx] = useState<ParentExchange | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [callingOff, setCallingOff] = useState(false);

  const load = useCallback(async () => {
    try {
      setEx(await api<ParentExchange>(`/v1/exchanges/${encodeURIComponent(id)}`));
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 400)) setMissing(true);
      else setError(errorMessage(e));
    }
  }, [id]);
  useEffect(() => void load(), [load]);

  const run = async (a: ExchangeAction, extra: Record<string, unknown> = {}) => {
    if (CONFIRM_ACTIONS.includes(a) && a !== "call_off" && !confirm(`「${ACTION_LABEL[a]}」でよいですか？`)) return;
    setBusy(true);
    setError(null);
    try {
      setEx(await act(id, a, extra));
      setCallingOff(false);
    } catch (e) {
      setError(errorMessage(e));
      // 別のスマホや相手が先に進めていたら、今の状態を読み直して見せる（docs/16_edge-cases.md A3）
      if (e instanceof ApiError && e.status === 409) {
        setCallingOff(false);
        await load();
      }
    } finally {
      setBusy(false);
    }
  };

  if (missing) {
    return (
      <ParentPage title="交換の詳細" household={me.household.displayName} back="/parent/">
        <p className="toy-card p-5 font-bold">この交換は表示できません。</p>
      </ParentPage>
    );
  }
  if (!ex) {
    return (
      <ParentPage title="交換の詳細" household={me.household.displayName} back="/parent/">
        <ErrorText error={error} />
        {!error && <Loading />}
      </ParentPage>
    );
  }

  const { give, get } = sides(ex);
  const mineChild = ex.role === "requester" ? ex.requesterChild : ex.partnerChild;
  const theirChild = ex.role === "requester" ? ex.partnerChild : ex.requesterChild;
  const actions = ex.actions.filter((a): a is ExchangeAction => a in ACTION_LABEL) as ExchangeAction[];
  const deadline = deadlineText(ex);

  return (
    <ParentPage title="交換の詳細" household={me.household.displayName} back="/parent/">
      <section className="toy-card space-y-2 p-4">
        <span className="toy-sticker bg-sun text-sm">{exchangeStatusLabel[ex.status]}</span>
        <p className="text-sm font-bold text-ink-soft">相手：{ex.otherHousehold.displayName}</p>
        {ex.endReason && <p className="text-sm font-bold text-ink-soft">{endReasonLabel[ex.endReason]}</p>}
        {deadline && (
          <p className="rounded-2xl border border-sun-deep bg-sun-light p-3 text-sm font-bold">
            <span className="block text-base font-extrabold">⏰ {deadline}</span>
            {ex.status === "established" && (ex.receipt.mine || ex.receipt.other)
              ? "受け取っていない場合は「相手が来なかった」を押してください"
              : "過ぎると、この交換は終了します"}
          </p>
        )}
      </section>

      {/* 子供の画面（とどいた）と同じく、「出す」を上、「もらう」を下にする。パソコンでは左右に並べる（D-069） */}
      <div className="space-y-4 md:grid md:grid-cols-[1fr_auto_1fr] md:items-center md:gap-3 md:space-y-0">
        <section className="rounded-3xl border border-line bg-cherry-light p-3">
          <p className="text-xs font-extrabold">出す（{avatarEmoji(mineChild.avatar)} {mineChild.nickname}）</p>
          <ToyList items={give} />
        </section>
        <p className="text-center text-xl font-extrabold" aria-hidden><span className="md:hidden">⇅</span><span className="hidden md:inline">⇄</span></p>
        <section className="rounded-3xl border border-line bg-leaf-light p-3">
          <p className="text-xs font-extrabold">
            もらう（{avatarEmoji(theirChild.avatar)} {theirChild.nickname}さん{theirChild.ageBand && `・${theirChild.ageBand.replace("-", "〜")}さい`}）
          </p>
          <ToyList items={get} />
        </section>
      </div>

      <ErrorText error={error} />
      <div className="grid gap-3">
        {/* 主な操作を大きく、うまくいかなかったときの操作は下にまとめて小さくする */}
        {actions
          .filter((a) => !TROUBLE_ACTIONS.includes(a))
          .map((a) => (
            <button
              key={a}
              disabled={busy}
              onClick={() => void run(a)}
              className={`toy-btn ${a.endsWith("approve") || a === "confirm_receipt" ? "toy-btn-green toy-btn-lg" : ""}`}
            >
              {ACTION_LABEL[a]}
            </button>
          ))}
        {ex.status === "pending_partner_child" && <p className="text-sm font-bold text-ink-soft">相手のお子さんの返事を待っています。</p>}
        {ex.status === "established" && ex.receipt.mine !== ex.receipt.other && (
          <p className="text-sm font-bold text-ink-soft">{ex.receipt.mine ? "相手の受け取りの確認を待っています。" : "相手は受け取りを確認しました。"}</p>
        )}
        {actions.some((a) => TROUBLE_ACTIONS.includes(a)) && (
          <div className="rounded-3xl border border-dashed border-line bg-white/70 p-3">
            <p className="text-xs font-extrabold text-ink-soft">うまくいかなかったとき</p>
            <div className="mt-2 grid gap-2">
              {actions
                .filter((a) => TROUBLE_ACTIONS.includes(a))
                .map((a) =>
                  a === "call_off" && callingOff ? (
                    <div key={a} className="space-y-2 rounded-2xl bg-white p-3">
                      <p className="text-sm font-bold">取りやめた理由</p>
                      {(Object.keys(CALL_OFF_REASON_LABEL) as (keyof typeof CALL_OFF_REASON_LABEL)[]).map((r) => (
                        <button key={r} className="toy-btn w-full text-sm" disabled={busy} onClick={() => void run("call_off", { reason: r })}>
                          {CALL_OFF_REASON_LABEL[r]}
                        </button>
                      ))}
                      <button className="w-full text-sm font-bold underline" onClick={() => setCallingOff(false)}>やめる</button>
                    </div>
                  ) : (
                    <button key={a} disabled={busy} onClick={() => (a === "call_off" ? setCallingOff(true) : void run(a))} className="toy-btn text-sm">
                      {ACTION_LABEL[a]}
                    </button>
                  ),
                )}
            </div>
          </div>
        )}
      </div>

      {ex.status === "established" && <Messages exchangeId={ex.id} partner={ex.otherHousehold.displayName} />}
      <Report ex={ex} />
    </ParentPage>
  );
}

/** P-04 メッセージ（FR-060〜063）。成立から終わるまで。文字だけ */
function Messages({ exchangeId, partner }: { exchangeId: string; partner: string }) {
  const [items, setItems] = useState<Message[] | null>(null);
  const [text, setText] = useState("");
  // 使ってはいけない言葉と連絡先（SNS の ID・電話番号など）は送れない（D-058 ①）。API でももう一度確かめる
  const blockedReason = findBlocked(text, { contact: true });
  const problem = blockedReason ? BLOCKED_PARENT_MESSAGE[blockedReason] : null;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems((await api<{ items: Message[] }>(`/v1/exchanges/${exchangeId}/messages`)).items);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [exchangeId]);
  useEffect(() => void load(), [load]);

  return (
    <section className="toy-card space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-extrabold">💬 {partner}とのメッセージ</h2>
        <button className="toy-btn text-xs" onClick={() => void load()}>更新</button>
      </div>
      <p className="text-xs font-bold text-ink-soft">日時と場所を決めましょう。交換が終わると、メッセージは削除されます。</p>
      <ul className="space-y-1 rounded-2xl border border-line bg-sun-light p-3 text-xs font-bold">
        <li className="text-sm font-extrabold">🛡️ 安全のために</li>
        {MEETING_SAFETY_TIPS.map((t) => (
          <li key={t}>・{t}</li>
        ))}
      </ul>
      {!items ? (
        !error && <Loading />
      ) : (
        <ul className="space-y-2">
          {items.map((m) => (
            <li key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
              <span className={`max-w-[80%] whitespace-pre-wrap rounded-2xl border border-line px-3 py-2 text-sm ${m.mine ? "bg-sky-light" : "bg-white"}`}>
                {m.body}
              </span>
            </li>
          ))}
          {items.length === 0 && <li className="text-center text-sm text-ink-soft">まだメッセージはありません</li>}
        </ul>
      )}
      <ErrorText error={error} />
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!text.trim() || problem) return;
          setBusy(true);
          setError(null);
          try {
            const m = await api<Message>(`/v1/exchanges/${exchangeId}/messages`, { method: "POST", body: { body: text } });
            setItems((prev) => [...(prev ?? []), m]);
            setText("");
          } catch (err) {
            setError(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <input
          className="toy-input min-w-0 flex-1 text-base"
          value={text}
          maxLength={MESSAGE_MAX_LENGTH}
          onChange={(e) => setText(e.target.value)}
          placeholder="メッセージ（文字のみ）"
          aria-label="メッセージ"
        />
        <button className="toy-btn toy-btn-blue" disabled={busy || !!problem}>送信</button>
      </form>
      {problem && (
        <p className="rounded-2xl border border-cherry bg-cherry-light p-2 text-sm font-bold" role="status">⚠️ {problem}</p>
      )}
    </section>
  );
}

type Target = "exchange" | "household" | "message";
const TARGET_LABEL: Record<Target, string> = { exchange: "この交換", household: "相手の家庭", message: "メッセージ" };

/** P-06 通報（FR-070〜073）。運営が確かめる。重大なものは、おもちゃをすぐ非公開にする */
function Report({ ex }: { ex: ParentExchange }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Target>("exchange");
  const [category, setCategory] = useState<ReportCategory | "">("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const targets: Target[] = ex.status === "established" ? ["exchange", "household", "message"] : ["exchange", "household"];

  if (done) return <InfoText>通報しました。運営が確かめます。</InfoText>;
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="min-h-11 w-full text-sm font-bold text-cherry-deep underline">
        この交換・相手を通報する
      </button>
    );
  }
  return (
    <form
      className="toy-card space-y-3 border-cherry p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!category) return setError("理由を選んでください");
        setBusy(true);
        setError(null);
        try {
          await api("/v1/reports", { method: "POST", body: { target: { type: target, exchangeId: ex.id }, category, note: note.trim() } });
          setDone(true);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="font-extrabold">通報する</h2>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="通報するもの">
        {targets.map((t) => (
          <button key={t} type="button" role="radio" aria-checked={target === t}
            className={`toy-btn text-sm ${target === t ? "toy-btn-yellow" : ""}`} onClick={() => setTarget(t)}>
            {TARGET_LABEL[t]}
          </button>
        ))}
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-bold">理由</legend>
        {(Object.keys(REPORT_CATEGORY_LABEL) as ReportCategory[]).map((c) => (
          <label key={c} className="flex items-start gap-2 text-sm">
            <input type="radio" name="category" className="mt-1 h-5 w-5" checked={category === c} onChange={() => setCategory(c)} />
            {REPORT_CATEGORY_LABEL[c]}
          </label>
        ))}
      </fieldset>
      <textarea className="toy-input w-full" rows={3} maxLength={500} placeholder="くわしく（なくてもかまいません）" value={note} onChange={(e) => setNote(e.target.value)} />
      <ErrorText error={error} />
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className="toy-btn" onClick={() => setOpen(false)}>やめる</button>
        <button className="toy-btn toy-btn-red" disabled={busy}>通報する</button>
      </div>
    </form>
  );
}
