"use client";

import {
  availableUntilRange,
  BLOCKED_PARENT_MESSAGE,
  CATCHPHRASE_KEYS,
  CATCHPHRASE_PARENT_MESSAGE,
  CATCHPHRASES,
  catchphraseLabel,
  checkCatchphrase,
  checkNameReading,
  type CatchphraseKey,
  conditionLabel,
  findBlocked,
  hasKanji,
  NAME_READING_PARENT_MESSAGE,
  LISTING_CHECKLIST,
  LISTING_DESCRIPTION_MAX,
  LISTING_NAME_MAX,
  LISTING_NAME_READING_MAX,
  listingStatusLabel,
  type ToyCondition,
} from "@toy/shared";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { RequireParent } from "@/components/parent-gate";
import { ErrorText, Field, InfoText, Loading, ParentPage } from "@/components/ui";
import { api, ApiError, errorMessage, type Category, type ListingDetail, type Me } from "@/lib/api";

/** P-02 出品の確認・P-05 出品の変更と取り下げ（FR-024, FR-025、BR-10, BR-13） */
export default function Page() {
  return (
    <Suspense>
      <RequireParent>{(me) => <ListingPage me={me} />}</RequireParent>
    </Suspense>
  );
}

function ListingPage({ me }: { me: Me }) {
  const id = useSearchParams().get("id") ?? "";
  const [l, setL] = useState<ListingDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    try {
      setL(await api<ListingDetail>(`/v1/listings/${encodeURIComponent(id)}`));
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 400)) setMissing(true);
      else setError(errorMessage(e));
    }
  }, [id]);
  useEffect(() => void load(), [load]);

  const run = async (path: string, done: string, ask?: string) => {
    if (ask && !confirm(ask)) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/v1/listings/${id}/${path}`, { method: "POST" });
      setInfo(done);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (missing || (l && !l.isMine)) {
    return (
      <ParentPage title="出品" household={me.household.displayName} back="/parent/">
        <p className="toy-card p-5 font-bold">この出品は表示できません。</p>
      </ParentPage>
    );
  }
  return (
    <ParentPage title="出品" household={me.household.displayName} back="/parent/">
      {info && <InfoText>{info}</InfoText>}
      <ErrorText error={error} />
      {!l ? (
        !error && <Loading />
      ) : (
        <>
          <section className="toy-card space-y-3 p-4">
            <span className="toy-sticker bg-sun">{listingStatusLabel[l.status]}</span>
            {/* 承認の前に、すべての写真を大きく見せる（FR-021） */}
            <div className="grid gap-3 sm:grid-cols-2">
              {l.images.map((img, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={img.url} src={img.url} alt={`写真 ${i + 1}`} className="w-full rounded-2xl border border-line" />
              ))}
            </div>
            <h2 className="text-xl font-extrabold">{l.name}</h2>
            {l.nameReading && <p className="text-sm text-ink-soft">よみがな：{l.nameReading}</p>}
            {l.catchphrase && (
              <p className="rounded-2xl bg-sun-light p-3 text-sm">
                <span className="font-extrabold">ひとこと：{catchphraseLabel(l.catchphrase, l.availableUntil ?? null)}</span>
                <span className="block text-ink-soft">
                  {l.catchphrase === "until"
                    ? "この日がすぎたら、自動で取り下げます。"
                    : "おもちゃの様子と合っているか（ほんとうか）を、お子さんと一緒に確かめてください。"}
                </span>
              </p>
            )}
            <p className="text-sm font-bold text-ink-soft">
              {l.child.nickname}・{l.category.name}・{conditionLabel[l.condition]}
            </p>
            {l.description && <p className="whitespace-pre-wrap rounded-2xl bg-cream p-3 text-sm">{l.description}</p>}
          </section>

          {l.status === "pending_approval" && (
            <section className="toy-card space-y-3 p-4">
              <h2 className="font-extrabold">公開してよいか確かめてください</h2>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {LISTING_CHECKLIST.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              <div className="grid grid-cols-2 gap-3">
                <button className="toy-btn" disabled={busy} onClick={() => void run("reject", "却下しました", "この出品を却下しますか？")}>却下</button>
                <button className="toy-btn toy-btn-green" disabled={busy} onClick={() => void run("approve", "公開しました")}>承認して公開</button>
              </div>
            </section>
          )}

          {l.status === "published" &&
            (editing ? (
              <EditForm
                listing={l}
                onClose={async (saved) => {
                  setEditing(false);
                  if (saved) {
                    setInfo("直しました");
                    await load();
                  }
                }}
              />
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <button className="toy-btn" onClick={() => { setInfo(null); setEditing(true); }}>直す</button>
                <button className="toy-btn toy-btn-red" disabled={busy} onClick={() => void run("withdraw", "取り下げました", "この出品を取り下げますか？申し込まれている交換は無効になります。")}>
                  取り下げる
                </button>
              </div>
            ))}
          {l.status === "reserved" && <p className="text-sm font-bold text-ink-soft">交換が成立しているあいだは、直したり取り下げたりできません。</p>}
          <Link href="/parent/" className="toy-btn w-full">ホームへ</Link>
        </>
      )}
    </ParentPage>
  );
}

function EditForm({ listing, onClose }: { listing: ListingDetail; onClose: (saved: boolean) => void }) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [name, setName] = useState(listing.name);
  const [nameReading, setNameReading] = useState(listing.nameReading ?? "");
  const [categoryId, setCategoryId] = useState(listing.category.id);
  const [condition, setCondition] = useState<ToyCondition>(listing.condition);
  const [catchphrase, setCatchphrase] = useState<CatchphraseKey | null>(listing.catchphrase ?? null);
  const [availableUntil, setAvailableUntil] = useState(listing.availableUntil ?? "");
  const [description, setDescription] = useState(listing.description);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 使ってはいけない言葉とよみがな（D-058）。API でももう一度確かめる
  const blocked = (text: string) => {
    const r = findBlocked(text);
    return r ? BLOCKED_PARENT_MESSAGE[r] : null;
  };
  const nameKanji = hasKanji(name);
  const reading = checkNameReading(name, nameReading);
  const nameProblem = blocked(name) ?? ("problem" in reading ? NAME_READING_PARENT_MESSAGE[reading.problem] : blocked(reading.reading));
  const descriptionProblem = blocked(description);
  // ひとこと（D-059 ①）。期限の日を変えていなければ、選べる範囲は確かめ直さない（API と同じ）
  const untilRange = availableUntilRange(new Date());
  const dateUnchanged = catchphrase === "until" && listing.catchphrase === "until" && availableUntil === listing.availableUntil;
  const phraseCheck = checkCatchphrase(catchphrase, condition, availableUntil, new Date());
  const phraseProblem =
    "problem" in phraseCheck && !(dateUnchanged && phraseCheck.problem === "date_out_of_range") ? CATCHPHRASE_PARENT_MESSAGE[phraseCheck.problem] : null;
  useEffect(() => {
    api<{ items: Category[] }>("/v1/categories").then((r) => setCategories(r.items)).catch(() => undefined);
  }, []);
  return (
    <form
      className="toy-card space-y-4 p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await api(`/v1/listings/${listing.id}`, {
            method: "PATCH",
            body: {
              name: name.trim(),
              nameReading: "reading" in reading ? reading.reading : "",
              categoryId,
              condition,
              description: description.trim(),
              catchphrase,
              availableUntil: catchphrase === "until" ? availableUntil : null,
            },
          });
          onClose(true);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-sm text-ink-soft">写真は直せません。写真を変えるときは、取り下げて出し直してください。</p>
      <Field label="名前">
        <input className="toy-input w-full" value={name} maxLength={LISTING_NAME_MAX} required onChange={(e) => setName(e.target.value)} />
      </Field>
      {nameKanji && (
        <Field label="よみがな" hint="子供の学年に合わせて、名前の上に出します">
          <input className="toy-input w-full" value={nameReading} maxLength={LISTING_NAME_READING_MAX} onChange={(e) => setNameReading(e.target.value)} />
        </Field>
      )}
      {name.trim() !== "" && nameProblem && <p className="rounded-2xl border border-cherry bg-cherry-light p-2 text-sm font-bold" role="status">⚠️ {nameProblem}</p>}
      <Field label="カテゴリ">
        <select className="toy-input w-full" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          {(categories.length ? categories : [listing.category]).map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </Field>
      <Field label="状態">
        <select className="toy-input w-full" value={condition} onChange={(e) => setCondition(e.target.value as ToyCondition)}>
          {(Object.keys(conditionLabel) as ToyCondition[]).map((c) => (
            <option key={c} value={c}>{conditionLabel[c]}</option>
          ))}
        </select>
      </Field>
      <Field label="説明" hint="傷・汚れ・足りない部品">
        <textarea className="toy-input w-full" rows={3} maxLength={LISTING_DESCRIPTION_MAX} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label="ひとこと" hint="決まった言葉から選びます。おもちゃの状態と合わないものは選べません">
        <select
          className="toy-input w-full"
          value={catchphrase ?? ""}
          onChange={(e) => setCatchphrase((e.target.value || null) as CatchphraseKey | null)}
        >
          <option value="">つけない</option>
          {CATCHPHRASE_KEYS.map((k) => (
            <option key={k} value={k} disabled={!(CATCHPHRASES[k].conditions as readonly string[]).includes(condition)}>
              {k === "until" ? "【○/○まで！】" : catchphraseLabel(k, null)}
            </option>
          ))}
        </select>
      </Field>
      {catchphrase === "until" && (
        <Field label="期限の日" hint="この日がすぎたら、自動で取り下げます">
          <input
            type="date"
            className="toy-input w-full"
            // 今の期限の日をそのままにするときは、その日も選べるようにする（範囲より前になっていても。API と同じ）
            min={listing.catchphrase === "until" && listing.availableUntil && listing.availableUntil < untilRange.min ? listing.availableUntil : untilRange.min}
            max={untilRange.max} value={availableUntil} onChange={(e) => setAvailableUntil(e.target.value)} />
        </Field>
      )}
      {phraseProblem && <p className="rounded-2xl border border-cherry bg-cherry-light p-2 text-sm font-bold" role="status">⚠️ {phraseProblem}</p>}
      {descriptionProblem && <p className="rounded-2xl border border-cherry bg-cherry-light p-2 text-sm font-bold" role="status">⚠️ {descriptionProblem}</p>}
      <ErrorText error={error} />
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className="toy-btn" onClick={() => onClose(false)}>やめる</button>
        <button className="toy-btn toy-btn-blue" disabled={busy || !!nameProblem || !!descriptionProblem || !!phraseProblem}>保存する</button>
      </div>
    </form>
  );
}
