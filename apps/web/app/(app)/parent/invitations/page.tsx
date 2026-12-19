"use client";

import { INVITATION_VALID_DAYS, INVITATIONS_PER_HOUSEHOLD } from "@toy/shared";
import { useCallback, useEffect, useState } from "react";
import { RequireParent } from "@/components/parent-gate";
import { EmptyNote, ErrorText, Loading, ParentPage } from "@/components/ui";
import { api, errorMessage, type Invitation, type Me } from "@/lib/api";

/** P-09 招待コード（FR-001、D-053）。知り合いの家庭に渡して、登録してもらう */
export default function Invitations() {
  return <RequireParent>{(me) => <InvitationsPage me={me} />}</RequireParent>;
}

const STATUS = { active: "使えます", used: "使われました", expired: "期限切れ" } as const;

function InvitationsPage({ me }: { me: Me }) {
  const [items, setItems] = useState<Invitation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems((await api<{ items: Invitation[] }>("/v1/invitations")).items);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function issue() {
    setBusy(true);
    setError(null);
    try {
      await api("/v1/invitations", { method: "POST" });
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ParentPage title="招待コード" household={me.household.displayName} back="/parent/">
      <div className="toy-card space-y-2 p-5 text-sm">
        <p>このアプリは、招待された家庭だけが使えます。よく知っている家庭にだけ、コードを渡してください。</p>
        <p className="text-ink-soft">
          コードは {INVITATION_VALID_DAYS} 日間・1回だけ使えます。まだ使われていないコードは、同時に {INVITATIONS_PER_HOUSEHOLD} つまで持てます。
        </p>
      </div>
      <ErrorText error={error} />
      <button className="toy-btn toy-btn-blue w-full" disabled={busy} onClick={() => void issue()}>＋ 招待コードを作る</button>
      {!items ? (
        error ? null : <Loading />
      ) : items.length === 0 ? (
        <EmptyNote>まだ招待コードを作っていません。</EmptyNote>
      ) : (
        <ul className="space-y-3">
          {items.map((i) => (
            <li key={i.code} className={`toy-card space-y-2 p-4 ${i.status === "active" ? "" : "opacity-60"}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="select-all font-mono text-xl font-extrabold tracking-wider" translate="no">{i.code}</span>
                <span className="toy-sticker shrink-0 bg-white text-xs">{STATUS[i.status]}</span>
              </div>
              <p className="text-xs text-ink-soft">
                {i.status === "used" && i.usedAt ? `${day(i.usedAt)} に使われました` : `${day(i.expiresAt)} まで`}
              </p>
              {i.status === "active" && <Copy text={i.code} />}
            </li>
          ))}
        </ul>
      )}
    </ParentPage>
  );
}

function day(iso: string) {
  return new Date(iso).toLocaleDateString("ja-JP", { month: "long", day: "numeric" });
}

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="toy-btn w-full text-sm"
      onClick={async () => {
        await navigator.clipboard?.writeText(text).catch(() => undefined);
        setDone(true);
      }}
    >
      {done ? "✅ コピーしました" : "コピーする"}
    </button>
  );
}
