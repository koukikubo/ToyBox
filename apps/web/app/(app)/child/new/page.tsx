"use client";

import {
  availableUntilRange,
  BLOCKED_CHILD_MESSAGE,
  CATCHPHRASE_CHILD_MESSAGE,
  CATCHPHRASE_KEYS,
  CATCHPHRASES,
  catchphraseLabel,
  checkCatchphrase,
  checkNameReading,
  type CatchphraseKey,
  conditionLabel,
  findBlocked,
  hasKanji,
  NAME_READING_CHILD_MESSAGE,
  LISTING_CHECKLIST,
  LISTING_DESCRIPTION_MAX,
  LISTING_IMAGES_MAX,
  LISTING_NAME_MAX,
  LISTING_NAME_READING_MAX,
  type ToyCondition,
} from "@toy/shared";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChildShell, ChildTitle, RequireChild, ToyPhoto } from "@/components/child-shell";
import { Catchphrase, ToyName } from "@/components/toy-name";
import { ErrorText } from "@/components/ui";
import { api, errorMessage, type Category, type Child } from "@/lib/api";
import { CATEGORY_ICON, CONDITION_ICON } from "@/lib/icons";
import { ImageError, prepareImage } from "@/lib/image";

/** 使ってはいけない言葉の知らせ（D-058 ①）。書いている途中に出す。API でももう一度確かめる */
function wordWarning(text: string): string | null {
  const r = findBlocked(text);
  return r && r !== "contact" ? BLOCKED_CHILD_MESSAGE[r] : null;
}

/** よみがなの知らせ（D-058 ②、D-063）。名前に漢字があるときだけ */
function readingWarning(name: string, reading: string): string | null {
  const r = checkNameReading(name, reading);
  return "problem" in r ? NAME_READING_CHILD_MESSAGE[r.problem] : wordWarning(r.reading);
}

/** 1つの画面に1つの質問（12 §5.4） */
const STEPS = ["しゃしん", "なまえ", "なかま", "ようす", "ひとこと", "かくにん"] as const;

type Photo = { imageId: string; url: string };

/** C-07 だす（FR-020〜023）。保護者が承認するまで公開しない（BR-10） */
export default function NewListing() {
  return <RequireChild>{({ child }) => <NewListingPage child={child} />}</RequireChild>;
}

function NewListingPage({ child }: { child: Child }) {
  const [step, setStep] = useState(0);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [uploading, setUploading] = useState(false);
  const [photoChecked, setPhotoChecked] = useState(false);
  const [name, setName] = useState("");
  const [nameReading, setNameReading] = useState("");
  const [categories, setCategories] = useState<Category[]>([]);
  const [category, setCategory] = useState("");
  const [condition, setCondition] = useState<ToyCondition | "">("");
  const [description, setDescription] = useState("");
  const [catchphrase, setCatchphrase] = useState<CatchphraseKey | null>(null);
  const [availableUntil, setAvailableUntil] = useState("");
  const [finalChecks, setFinalChecks] = useState<boolean[]>([false, false]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<{ items: Category[] }>("/v1/categories")
      .then((r) => setCategories(r.items))
      .catch((e) => setError(errorMessage(e)));
  }, []);

  // 写真の確認（顔・名札など）は写真の段階で、残りは最後に、保護者と一緒に確かめる（FR-021, 022）
  const [photoRule, ...finalRules] = LISTING_CHECKLIST;
  const categoryName = categories.find((c) => c.id === category)?.name ?? "";

  const addPhoto = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const blob = await prepareImage(file);
      const r = await api<Photo>("/v1/images", { method: "POST", raw: blob });
      setPhotos((p) => [...p, { imageId: r.imageId, url: r.url }]);
    } catch (e) {
      setError(e instanceof ImageError ? e.message : errorMessage(e));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const nameKanji = hasKanji(name);
  const nameProblem = wordWarning(name) ?? readingWarning(name, nameReading);
  const descriptionProblem = wordWarning(description);
  // ひとこと（D-059 ①）。状態と合わないものは選べない
  const untilRange = availableUntilRange(new Date());
  const phraseCheck = condition === "" ? null : checkCatchphrase(catchphrase, condition, availableUntil, new Date());
  const catchphraseProblem = phraseCheck && "problem" in phraseCheck ? CATCHPHRASE_CHILD_MESSAGE[phraseCheck.problem] : null;
  const canNext = [
    photos.length > 0 && photoChecked,
    name.trim() !== "" && !nameProblem,
    category !== "",
    condition !== "" && !descriptionProblem,
    !catchphraseProblem,
    finalChecks.every(Boolean),
  ][step];

  const next = async () => {
    setError(null);
    if (!canNext) {
      setError(
        step === 0
          ? "しゃしんを とって、おうちのひとと たしかめてね"
          : step === 1
            ? (nameProblem ?? "なまえを いれてね")
            : step === 3 && descriptionProblem
              ? descriptionProblem
              : step === 4 && catchphraseProblem
                ? catchphraseProblem
              : step === 5
                ? "おうちのひとと いっしょに、ぜんぶ たしかめてね"
                : "えらんでね",
      );
      return;
    }
    if (step < STEPS.length - 1) return setStep(step + 1);
    setBusy(true);
    try {
      await api("/v1/listings", {
        method: "POST",
        body: {
          imageIds: photos.map((p) => p.imageId),
          name: name.trim(),
          ...(nameKanji && { nameReading: nameReading.trim() }),
          categoryId: category,
          condition,
          description: description.trim(),
          catchphrase,
          ...(catchphrase === "until" && { availableUntil }),
          checklistConfirmed: true,
        },
      });
      setDone(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <ChildShell child={child} active="/child/mine/">
        <div className="toy-card mt-8 p-6 text-center">
          <div className="mx-auto w-40">
            <ToyPhoto id="done" url={photos[0]?.url ?? null} alt={name} />
          </div>
          <p className="mt-4 text-2xl font-extrabold">おうちのひとに みてもらおう</p>
          <p className="mt-2 text-lg text-ink-soft">おうちのひとが いいよって いったら、みんなに みえるよ</p>
          <Link href="/child/mine/" className="toy-btn toy-btn-lg toy-btn-yellow mt-6 w-full">わたしの おもちゃへ</Link>
        </div>
      </ChildShell>
    );
  }

  const choice = (selected: boolean) =>
    `min-h-16 rounded-2xl border-[3px] p-3 text-lg font-bold ${selected ? "border-ink bg-sun shadow-[0_3px_0_var(--color-ink)]" : "border-ink/20 bg-white"}`;

  return (
    <ChildShell child={child} active="/child/mine/">
      <div className="flex items-center justify-between">
        {step === 0 ? (
          <Link href="/child/mine/" className="toy-btn">← やめる</Link>
        ) : (
          <button onClick={() => { setError(null); setStep(step - 1); }} className="toy-btn">← もどる</button>
        )}
        <span className="flex gap-1.5" aria-label={`${STEPS.length}このうち ${step + 1}こめ`}>
          {STEPS.map((_, i) => (
            <span key={i} className={`h-4 w-4 rounded-full border-2 border-ink ${i < step ? "bg-leaf" : i === step ? "bg-sun" : "bg-white"}`} />
          ))}
        </span>
      </div>

      {step === 0 && (
        <section className="mt-4">
          <ChildTitle>📷 しゃしんを とろう</ChildTitle>
          <p className="mt-2 text-sm font-bold text-ink-soft">{LISTING_IMAGES_MAX}まいまで。おもちゃだけが うつるように とってね</p>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {photos.map((p, i) => (
              <div key={p.imageId} className="relative">
                <ToyPhoto id={p.imageId} url={p.url} alt={`しゃしん ${i + 1}`} />
                <button
                  onClick={() => setPhotos(photos.filter((x) => x.imageId !== p.imageId))}
                  className="absolute -right-2 -top-2 flex h-8 w-8 items-center justify-center rounded-full border-2 border-ink bg-white font-extrabold"
                  aria-label={`しゃしん ${i + 1} を けす`}
                >
                  ×
                </button>
              </div>
            ))}
            {photos.length < LISTING_IMAGES_MAX && (
              <button
                onClick={() => fileInput.current?.click()}
                disabled={uploading}
                className="flex aspect-square flex-col items-center justify-center rounded-2xl border-[3px] border-dashed border-ink bg-white text-sm font-bold"
              >
                <span className="text-4xl" aria-hidden>{uploading ? "⏳" : "📷"}</span>
                {uploading ? "おくってるよ" : "とる"}
              </button>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void addPhoto(e.target.files?.[0])}
          />
          <label className="toy-card mt-4 flex min-h-16 items-center gap-3 bg-sun-light p-3 text-base font-bold">
            <input type="checkbox" className="h-6 w-6 shrink-0" checked={photoChecked} onChange={(e) => setPhotoChecked(e.target.checked)} />
            おうちのひと：{photoRule}
          </label>
        </section>
      )}

      {step === 1 && (
        <section className="mt-4">
          <ChildTitle>✏️ なまえは？</ChildTitle>
          <input
            className="toy-input mt-4 min-h-16 w-full text-xl"
            value={name}
            maxLength={LISTING_NAME_MAX}
            onChange={(e) => setName(e.target.value)}
            placeholder="れい：あかい くるま"
            autoFocus
          />
          <p className="mt-2 text-sm font-bold text-ink-soft">ひらがなで かくと、ちいさい こも よめるよ</p>
          {nameKanji && (
            <label className="mt-4 block">
              <span className="text-base font-bold">よみがな（ひらがなで）</span>
              <input
                className="toy-input mt-1 min-h-14 w-full text-lg"
                value={nameReading}
                maxLength={LISTING_NAME_READING_MAX}
                onChange={(e) => setNameReading(e.target.value)}
                placeholder="れい：しんかんせん"
              />
            </label>
          )}
          {name.trim() !== "" && nameProblem && (
            <p className="mt-2 rounded-2xl border-2 border-cherry bg-cherry-light p-2 text-base font-bold" role="status">⚠️ {nameProblem}</p>
          )}
        </section>
      )}

      {step === 2 && (
        <section className="mt-4">
          <ChildTitle>🧺 どれの なかま？</ChildTitle>
          <div className="mt-4 grid grid-cols-2 gap-3">
            {categories.map((c) => (
              <button key={c.id} onClick={() => setCategory(c.id)} className={choice(category === c.id)} aria-pressed={category === c.id}>
                <span className="block text-4xl" aria-hidden>{CATEGORY_ICON[c.name] ?? "✨"}</span>
                {c.name}
              </button>
            ))}
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="mt-4">
          <ChildTitle>🔎 どんな ようす？</ChildTitle>
          <div className="mt-4 grid gap-3">
            {(Object.keys(conditionLabel) as ToyCondition[]).map((c) => (
              <button key={c} onClick={() => setCondition(c)} className={`${choice(condition === c)} flex items-center gap-3 text-left`} aria-pressed={condition === c}>
                <span className="text-4xl" aria-hidden>{CONDITION_ICON[c]}</span>
                {conditionLabel[c]}
              </button>
            ))}
          </div>
          <label className="mt-4 block">
            <span className="text-base font-bold">きず・よごれ・たりない ぶひん（おうちのひとと かこう）</span>
            <textarea className="toy-input mt-1 w-full" rows={3} maxLength={LISTING_DESCRIPTION_MAX} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          {descriptionProblem && (
            <p className="mt-2 rounded-2xl border-2 border-cherry bg-cherry-light p-2 text-base font-bold" role="status">⚠️ {descriptionProblem}</p>
          )}
        </section>
      )}

      {step === 4 && (
        <section className="mt-4">
          <ChildTitle>📣 ひとこと つける？</ChildTitle>
          <p className="mt-2 text-sm font-bold text-ink-soft">みた ひとが「いいな」って おもう ことばを えらんでみよう。ほんとうの ことだけ だよ</p>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button onClick={() => setCatchphrase(null)} className={choice(catchphrase === null)} aria-pressed={catchphrase === null}>
              つけない
            </button>
            {CATCHPHRASE_KEYS.map((k) => {
              const fits = condition !== "" && (CATCHPHRASES[k].conditions as readonly string[]).includes(condition);
              return (
                <button
                  key={k}
                  disabled={!fits}
                  onClick={() => setCatchphrase(k)}
                  className={`${choice(catchphrase === k)} ${fits ? "" : "opacity-40"}`}
                  aria-pressed={catchphrase === k}
                >
                  {k === "until" ? "【○/○まで！】" : catchphraseLabel(k, null)}
                </button>
              );
            })}
          </div>
          {catchphrase === "until" && (
            <label className="mt-4 block">
              <span className="text-base font-bold">いつまで？（その ひが すぎたら、ひっこめるよ）</span>
              <input
                type="date"
                className="toy-input mt-1 min-h-14 w-full text-lg"
                min={untilRange.min}
                max={untilRange.max}
                value={availableUntil}
                onChange={(e) => setAvailableUntil(e.target.value)}
              />
            </label>
          )}
        </section>
      )}

      {step === 5 && (
        <section className="mt-4">
          <ChildTitle>👀 おうちのひとと かくにん</ChildTitle>
          <div className="toy-card mt-4 flex items-center gap-3 p-4">
            <ToyPhoto id="preview" url={photos[0]?.url ?? null} size="sm" />
            <div>
              <Catchphrase value={catchphrase} until={availableUntil || null} className="text-sm" />
              <p className="text-xl font-extrabold"><ToyName name={name} reading={nameKanji ? nameReading : ""} /></p>
              <p className="text-sm text-ink-soft">{categoryName}・{condition && conditionLabel[condition]}</p>
            </div>
          </div>
          <ul className="mt-3 space-y-2">
            {finalRules.map((c, i) => (
              <li key={c}>
                <label className="toy-card flex min-h-16 items-center gap-3 bg-sun-light p-3 text-base font-bold">
                  <input
                    type="checkbox"
                    className="h-6 w-6 shrink-0"
                    checked={finalChecks[i]}
                    onChange={(e) => setFinalChecks(finalChecks.map((v, j) => (j === i ? e.target.checked : v)))}
                  />
                  {c}
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-4">
        <ErrorText error={error} />
      </div>
      <button
        onClick={() => void next()}
        disabled={busy || uploading}
        className={`toy-btn toy-btn-lg mt-5 w-full ${step === STEPS.length - 1 ? "toy-btn-red" : "toy-btn-blue"}`}
      >
        {step === STEPS.length - 1 ? "おうちのひとに みてもらう" : "つぎへ"}
      </button>
    </ChildShell>
  );
}
