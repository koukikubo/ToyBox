"use client";

import { AVATARS, NICKNAME_MAX, type AvatarKey, isEligibleAge } from "@toy/shared";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { RequireParent } from "@/components/parent-gate";
import { EmptyNote, ErrorText, Field, InfoText, ParentPage } from "@/components/ui";
import { useAccount } from "@/lib/account";
import { api, ApiError, errorMessage, type Child, type Me } from "@/lib/api";
import { avatarEmoji } from "@/lib/avatar";

/** P-08 子供の登録・変更・削除（FR-005、FR-006） */
export default function Children() {
  return (
    <Suspense>
      <RequireParent>{(me) => <ChildrenPage me={me} />}</RequireParent>
    </Suspense>
  );
}

function ChildrenPage({ me }: { me: Me }) {
  const first = useSearchParams().get("first") === "1";
  const [editing, setEditing] = useState<string | "new" | null>(me.children.length === 0 ? "new" : null);
  return (
    <ParentPage title="子供の登録・変更" household={me.household.displayName} back="/parent/">
      {first && <InfoText>家庭ができました。つぎに、使う子供を登録してください。</InfoText>}
      {me.children.length === 0 && editing !== "new" && <EmptyNote>まだ子供が登録されていません。</EmptyNote>}
      {me.children.map((c) =>
        editing === c.id ? (
          <ChildForm key={c.id} child={c} onClose={() => setEditing(null)} />
        ) : (
          <div key={c.id} className="toy-card flex items-center gap-3 p-4">
            <span className="text-4xl" aria-hidden>{avatarEmoji(c.avatar)}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-lg font-extrabold">{c.nickname}</p>
              <p className="text-sm text-ink-soft">{c.birthMonth ? `${c.birthMonth.slice(0, 4)}年${Number(c.birthMonth.slice(5, 7))}月 生まれ` : ""}</p>
            </div>
            <button className="toy-btn text-sm" onClick={() => setEditing(c.id)}>変える</button>
          </div>
        ),
      )}
      {editing === "new" ? (
        <ChildForm onClose={() => setEditing(null)} />
      ) : (
        <button className="toy-btn toy-btn-blue w-full" onClick={() => setEditing("new")}>＋ 子供を追加する</button>
      )}
    </ParentPage>
  );
}

const thisYear = new Date().getFullYear();
const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));
// 選べる年は、業務ルール（2歳から小学6年生まで。D-065）に合う月が1つでもある年。1〜3月は、13年前の生まれの6年生もいる
const YEARS = Array.from({ length: 14 }, (_, i) => thisYear - 1 - i).filter((y) =>
  MONTHS.some((m) => isEligibleAge(`${y}-${m}`, new Date())),
);

function ChildForm({ child, onClose }: { child?: Child; onClose: () => void }) {
  const { reload } = useAccount();
  const [nickname, setNickname] = useState(child?.nickname ?? "");
  const [year, setYear] = useState(child?.birthMonth?.slice(0, 4) ?? "");
  const [month, setMonth] = useState(child?.birthMonth?.slice(5, 7) ?? "");
  const [avatar, setAvatar] = useState<string>(child?.avatar ?? "");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      await fn();
      await reload();
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields) setFieldErrors(e.fields);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(() => {
      const body = { nickname: nickname.trim(), birthMonth: year && month ? `${year}-${month}` : "", avatar };
      return child
        ? api(`/v1/children/${child.id}`, { method: "PATCH", body })
        : api("/v1/children", { method: "POST", body });
    });

  return (
    <form
      className="toy-card space-y-4 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 className="text-lg font-extrabold">{child ? `${child.nickname} を変える` : "子供を追加する"}</h2>
      <Field label="ニックネーム" hint={`${NICKNAME_MAX}文字まで。本名や学校名は入れないでください`} error={fieldErrors.nickname}>
        <input className="toy-input w-full" value={nickname} maxLength={NICKNAME_MAX} required onChange={(e) => setNickname(e.target.value)} />
      </Field>
      <Field label="生まれた年と月" hint="2歳から小学6年生まで。年齢に合ったおもちゃを見つけるのに使います" error={fieldErrors.birthMonth}>
        <div className="flex gap-2">
          <select className="toy-input flex-1" value={year} required onChange={(e) => setYear(e.target.value)} aria-label="生まれた年">
            <option value="">年</option>
            {YEARS.map((y) => (
              <option key={y} value={y}>{y}年</option>
            ))}
          </select>
          <select className="toy-input flex-1" value={month} required onChange={(e) => setMonth(e.target.value)} aria-label="生まれた月">
            <option value="">月</option>
            {MONTHS.map((m) => (
              <option key={m} value={m}>{Number(m)}月</option>
            ))}
          </select>
        </div>
      </Field>
      <Field label="アイコン" hint="写真は使いません" error={fieldErrors.avatar}>
        <div className="grid grid-cols-6 gap-2" role="radiogroup" aria-label="アイコン">
          {(Object.entries(AVATARS) as [AvatarKey, string][]).map(([key, emoji]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={avatar === key}
              aria-label={key}
              className={`rounded-2xl border-[3px] p-1 text-3xl ${avatar === key ? "border-ink bg-sun" : "border-transparent bg-white"}`}
              onClick={() => setAvatar(key)}
            >
              {emoji}
            </button>
          ))}
        </div>
      </Field>
      <ErrorText error={error} />
      <div className="flex gap-3">
        <button type="button" className="toy-btn flex-1" onClick={onClose}>やめる</button>
        <button className="toy-btn toy-btn-blue flex-1" disabled={busy || !avatar}>保存する</button>
      </div>
      {child &&
        (confirmDelete ? (
          <div className="space-y-2 rounded-2xl border-[3px] border-cherry bg-cherry-light p-3">
            <p className="text-sm font-bold">
              {child.nickname} を削除すると、出しているおもちゃは取り下げ、お気に入りも消えます。元に戻せません。
              （交換の途中なら、終わるまで削除できません）
            </p>
            <div className="flex gap-3">
              <button type="button" className="toy-btn flex-1" onClick={() => setConfirmDelete(false)}>やめる</button>
              <button type="button" className="toy-btn toy-btn-red flex-1" disabled={busy} onClick={() => void run(() => api(`/v1/children/${child.id}`, { method: "DELETE" }))}>
                削除する
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="w-full text-sm font-bold text-cherry underline" onClick={() => setConfirmDelete(true)}>
            この子供を削除する
          </button>
        ))}
    </form>
  );
}
