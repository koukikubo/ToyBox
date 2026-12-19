"use client";

import Link from "next/link";
import { useState } from "react";
import { CATEGORIES, conditionLabel, createListingRequest, LISTING_CHECKLIST, type ToyCondition } from "@toy/shared";
import { useStore } from "@/lib/demo-store";
import { CATEGORY_ICON, CONDITION_ICON } from "@/lib/icons";
import { ChildShell, ChildTitle, ErrorText, useInboxCount, useRequireMode } from "@/components/demo/ui";

// プロトタイプでは写真の代わりに絵文字を選ぶ（本番は写真。FR-020, FR-023）
const EMOJIS = ["🚗", "🚒", "🚂", "✈️", "🚀", "🧸", "🐶", "🦖", "🧱", "🧩", "🎲", "🪀", "🍳", "🎨", "⚽", "🎹"];

// 1つの画面に1つの質問（12 §5.4）
const STEPS = ["しゃしん", "なまえ", "なかま", "ようす", "かくにん"] as const;

export default function NewListing() {
  const ok = useRequireMode("child");
  const { session, run } = useStore();
  const badge = useInboxCount();
  const [step, setStep] = useState(0);
  const [emoji, setEmoji] = useState("");
  const [photoChecked, setPhotoChecked] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>("");
  const [condition, setCondition] = useState<ToyCondition | "">("");
  const [description, setDescription] = useState("");
  const [finalChecks, setFinalChecks] = useState<boolean[]>([false, false]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  if (!ok) return null;

  // 写真の確認（顔・名札など）は写真の段階で、残りは最後に、保護者と一緒に確かめる
  const [photoRule, ...finalRules] = LISTING_CHECKLIST;

  const canNext = [emoji !== "" && photoChecked, name.trim() !== "", category !== "", condition !== "", finalChecks.every(Boolean)][step];

  const next = () => {
    setError(null);
    if (!canNext) {
      setError(step === 0 ? "えらんで、おうちのひとと たしかめてね" : step === 4 ? "おうちのひとと いっしょに、ぜんぶ たしかめてね" : "えらんでね");
      return;
    }
    if (step < STEPS.length - 1) {
      setStep(step + 1);
      return;
    }
    const e = run((s, actor, newId, now) =>
      createListingRequest(
        s,
        { childId: session.childId ?? "", name, category, condition: condition as ToyCondition, description, emoji },
        actor,
        newId,
        now,
      ),
    );
    setError(e);
    if (!e) setDone(true);
  };

  if (done) {
    return (
      <ChildShell active="/demo/child/mine/" badge={badge}>
        <div className="toy-card mt-8 p-6 text-center">
          <p className="text-7xl">{emoji}</p>
          <p className="mt-4 text-2xl font-extrabold">おうちのひとに みてもらおう</p>
          <p className="mt-2 text-lg text-ink-soft">おうちのひとが いいよって いったら、みんなに みえるよ</p>
          <Link href="/demo/child/mine/" className="toy-btn toy-btn-lg toy-btn-yellow mt-6 w-full">
            わたしの おもちゃへ
          </Link>
        </div>
      </ChildShell>
    );
  }

  const choice = (selected: boolean) =>
    `min-h-16 rounded-2xl border-[3px] p-3 text-lg font-bold ${selected ? "border-ink bg-sun shadow-[0_3px_0_var(--color-ink)]" : "border-ink/20 bg-white"}`;

  return (
    <ChildShell active="/demo/child/mine/" badge={badge}>
      <div className="flex items-center justify-between">
        {step === 0 ? (
          <Link href="/demo/child/mine/" className="toy-btn">← やめる</Link>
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
          <p className="mt-2 text-sm font-bold text-ink-soft">（みほんでは えを えらぶよ）</p>
          <div className="mt-4 grid grid-cols-4 gap-2">
            {EMOJIS.map((e) => (
              <button key={e} onClick={() => setEmoji(e)} className={choice(emoji === e)} aria-pressed={emoji === e}>
                <span className="text-4xl leading-none">{e}</span>
              </button>
            ))}
          </div>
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
            className="toy-input mt-4 min-h-16 text-xl"
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            placeholder="れい：あかい くるま"
            autoFocus
          />
        </section>
      )}

      {step === 2 && (
        <section className="mt-4">
          <ChildTitle>🧺 どれの なかま？</ChildTitle>
          <div className="mt-4 grid grid-cols-2 gap-3">
            {CATEGORIES.map((c) => (
              <button key={c} onClick={() => setCategory(c)} className={choice(category === c)} aria-pressed={category === c}>
                <span className="block text-4xl">{CATEGORY_ICON[c]}</span>
                {c}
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
                <span className="text-4xl">{CONDITION_ICON[c]}</span>
                {conditionLabel[c]}
              </button>
            ))}
          </div>
          <label className="mt-4 block">
            <span className="text-base font-bold">きず・よごれ・たりない ぶひん（おうちのひとと かこう）</span>
            <textarea className="toy-input mt-1" rows={3} maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
        </section>
      )}

      {step === 4 && (
        <section className="mt-4">
          <ChildTitle>👀 おうちのひとと かくにん</ChildTitle>
          <div className="toy-card mt-4 flex items-center gap-3 p-4">
            <span className="text-5xl">{emoji}</span>
            <div>
              <p className="text-xl font-extrabold">{name}</p>
              <p className="text-sm text-ink-soft">{category}・{condition && conditionLabel[condition]}</p>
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
      <button onClick={next} className={`toy-btn toy-btn-lg mt-5 w-full ${step === STEPS.length - 1 ? "toy-btn-red" : "toy-btn-blue"}`}>
        {step === STEPS.length - 1 ? "おうちのひとに みてもらう" : "つぎへ"}
      </button>
    </ChildShell>
  );
}
