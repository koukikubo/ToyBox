"use client";

import { conditionLabel, MAX_ITEMS_PER_SIDE } from "@toy/shared";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ChildShell, RequireChild, ToyPhoto } from "@/components/child-shell";
import { ErrorText, Loading } from "@/components/ui";
import { api, apiAll, ApiError, errorMessage, newIdempotencyKey, type Child, type ListingDetail, type MyListing } from "@/lib/api";
import { avatarEmoji } from "@/lib/avatar";
import { CONDITION_ICON } from "@/lib/icons";
import { Catchphrase, ToyName } from "@/components/toy-name";

/** C-02 おもちゃ と C-03 こうかんの申し込み（FR-030, FR-040） */
export default function Page() {
  return (
    <Suspense>
      <RequireChild>{({ child }) => <ToyDetail child={child} />}</RequireChild>
    </Suspense>
  );
}

function ToyDetail({ child }: { child: Child }) {
  const id = useSearchParams().get("id") ?? "";
  const [toy, setToy] = useState<ListingDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<ListingDetail>(`/v1/listings/${encodeURIComponent(id)}`)
      .then(setToy)
      .catch((e) => (e instanceof ApiError && (e.status === 404 || e.status === 400) ? setMissing(true) : setError(errorMessage(e))));
  }, [id]);

  // 自分の家庭のおもちゃや、いま交換できないおもちゃは「みられない」と出す
  if (missing || (toy && (toy.isMine || toy.status !== "published"))) {
    return (
      <ChildShell child={child} active="/child/">
        <div className="toy-card mt-10 p-6 text-center">
          <p className="text-lg font-bold">このおもちゃは いま みられないよ</p>
          <Link href="/child/" className="toy-btn toy-btn-lg toy-btn-blue mt-4 w-full">もどる</Link>
        </div>
      </ChildShell>
    );
  }
  return (
    <ChildShell child={child} active="/child/">
      <Link href="/child/" className="toy-btn mb-3">← もどる</Link>
      <ErrorText error={error} />
      {!toy ? !error && <Loading /> : <Detail toy={toy} child={child} />}
    </ChildShell>
  );
}

function Detail({ toy, child }: { toy: ListingDetail; child: Child }) {
  const [photo, setPhoto] = useState(0);
  const [fav, setFav] = useState(toy.isFavorite ?? false);
  const [choosing, setChoosing] = useState(false);
  const [sent, setSent] = useState(false);

  const toggleFav = async () => {
    const next = !fav;
    setFav(next);
    try {
      await api(`/v1/favorites/${toy.id}`, { method: next ? "PUT" : "DELETE" });
    } catch {
      setFav(!next);
    }
  };

  if (sent) {
    return (
      <div className="toy-card mt-8 p-6 text-center">
        <p className="text-7xl" aria-hidden>📨</p>
        <p className="mt-4 text-2xl font-extrabold">おうちのひとに おねがいしたよ</p>
        <p className="mt-2 text-lg text-ink-soft">おうちのひとが いいよって いったら、おともだちに とどくよ</p>
        <Link href="/child/inbox/" className="toy-btn toy-btn-lg toy-btn-yellow mt-6 w-full">ようすを みる</Link>
      </div>
    );
  }

  const images = toy.images.length ? toy.images : [{ url: null }];
  return (
    <>
      <div className="toy-card p-4">
        <ToyPhoto id={toy.id} url={images[photo]?.url ?? null} alt={toy.name} size="lg" />
        {toy.images.length > 1 && (
          <div className="mt-2 flex justify-center gap-2">
            {toy.images.map((img, i) => (
              <button key={img.url} onClick={() => setPhoto(i)} aria-label={`しゃしん ${i + 1}`} aria-pressed={i === photo}
                className={`rounded-xl ${i === photo ? "ring-4 ring-sun" : ""}`}>
                <ToyPhoto id={`${toy.id}${i}`} url={img.url} size="sm" />
              </button>
            ))}
          </div>
        )}
        <Catchphrase value={toy.catchphrase} until={toy.availableUntil} className="mt-4 text-lg" />
        <h1 className="mt-1 text-2xl font-extrabold"><ToyName name={toy.name} reading={toy.nameReading} /></h1>
        <p className="mt-2 flex items-center gap-2 text-lg font-bold">
          <span className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-ink bg-sun-light text-2xl" aria-hidden>
            {avatarEmoji(toy.child.avatar)}
          </span>
          {toy.child.nickname} の おもちゃ
          {toy.child.ageBand && <span className="text-sm text-ink-soft">（{toy.child.ageBand.replace("-", "〜")}さい）</span>}
        </p>
        <p className="mt-3">
          <span className="toy-sticker bg-leaf-light text-sm">
            {CONDITION_ICON[toy.condition]} {conditionLabel[toy.condition]}
          </span>
        </p>
        {toy.description && <p className="mt-3 whitespace-pre-wrap rounded-2xl bg-cream p-3 text-base">{toy.description}</p>}
        <button onClick={() => void toggleFav()} aria-pressed={fav} className={`toy-btn mt-4 w-full ${fav ? "toy-btn-yellow" : ""}`}>
          {fav ? "💛 すき に はいってるよ" : "🤍 すき に いれる"}
        </button>
      </div>
      {!choosing ? (
        <button onClick={() => setChoosing(true)} className="toy-btn toy-btn-lg toy-btn-red mt-5 w-full">🔁 こうかん したい！</button>
      ) : (
        <ChooseMine toyId={toy.id} child={child} onSent={() => setSent(true)} />
      )}
    </>
  );
}

/** あげるおもちゃを選んで、申し込む（保護者の承認を待つ。BR-20） */
function ChooseMine({ toyId, child, onSent }: { toyId: string; child: Child; onSent: () => void }) {
  const [mine, setMine] = useState<MyListing[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 2回押しても申し込みが1つになるよう、同じ内容の送り直しには同じ鍵を使う（09 T-03）。
  // 結果が分からない（つながらなかった）ときは、選んだおもちゃを固定して、同じ内容でだけ送り直させる
  const [key, setKey] = useState(newIdempotencyKey);
  const [locked, setLocked] = useState<string[] | null>(null);

  useEffect(() => {
    apiAll<MyListing>(`/v1/my/listings?childId=${child.id}&status=published&limit=50`)
      .then(setMine)
      .catch((e) => setError(errorMessage(e)));
  }, [child.id]);

  const send = async () => {
    setBusy(true);
    setError(null);
    const ids = locked ?? picked;
    try {
      await api("/v1/exchanges", {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: { giveListingIds: ids, getListingIds: [toyId] },
      });
      onSent();
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) {
        setLocked(ids);
        setError("つながらなかったよ。もういちど おしてね");
      } else {
        // 申し込みは作られなかった。選び直してよいので、次は新しい鍵で送る
        setLocked(null);
        setKey(newIdempotencyKey());
        setError(errorMessage(e));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="toy-card mt-5 p-4">
      <h2 className="text-xl font-extrabold">どれと こうかんする？</h2>
      <p className="text-sm text-ink-soft">あげる おもちゃを えらんでね（{MAX_ITEMS_PER_SIDE}こ まで）</p>
      {!mine ? (
        !error && <Loading />
      ) : mine.length === 0 ? (
        <p className="mt-3 text-lg">
          こうかんに だせる おもちゃが ないよ。
          <Link href="/child/new/" className="font-bold text-ink underline">おもちゃを だす</Link>
        </p>
      ) : (
        <ul className="mt-3 grid grid-cols-3 gap-2">
          {mine.map((l) => {
            const on = picked.includes(l.id);
            const full = !on && picked.length >= MAX_ITEMS_PER_SIDE;
            const frozen = locked !== null;
            return (
              <li key={l.id}>
                <button
                  disabled={full || frozen}
                  onClick={() => setPicked(on ? picked.filter((x) => x !== l.id) : [...picked, l.id])}
                  className={`relative flex w-full flex-col items-center rounded-2xl border-[3px] p-2 ${on ? "border-ink bg-sun" : "border-ink/20 bg-white"} ${full ? "opacity-40" : ""}`}
                  aria-pressed={on}
                >
                  {on && (
                    <span className="absolute -right-2 -top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full border-2 border-ink bg-leaf font-extrabold">✓</span>
                  )}
                  <ToyPhoto id={l.id} url={l.coverImageUrl} size="sm" />
                  <span className="mt-1 line-clamp-2 block text-xs font-bold"><ToyName name={l.name} reading={l.nameReading} /></span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-3">
        <ErrorText error={error} />
      </div>
      <button disabled={picked.length === 0 || busy} onClick={() => void send()} className="toy-btn toy-btn-lg toy-btn-red mt-4 w-full flex-col gap-0 leading-tight">
        <span className="block">おうちのひとに</span>
        <span className="block">おねがいする</span>
      </button>
    </section>
  );
}
