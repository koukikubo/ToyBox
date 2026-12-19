"use client";

import Link from "next/link";
import { useState } from "react";
import { CATEGORIES, conditionLabel, createListingRequest, LISTING_CHECKLIST, type ToyCondition } from "@toy/shared";
import { useStore } from "@/lib/store";
import { ChildShell, ErrorText, useInboxCount, useRequireMode } from "@/components/ui";

// プロトタイプでは写真の代わりに絵文字を選ぶ（本番は写真。FR-020, FR-023）
const EMOJIS = ["🚗", "🚒", "🚂", "✈️", "🚀", "🧸", "🐶", "🦖", "🧱", "🧩", "🎲", "🪀", "🍳", "🎨", "⚽", "🎹"];

export default function NewListing() {
  const ok = useRequireMode("child");
  const { session, run } = useStore();
  const badge = useInboxCount();
  const [emoji, setEmoji] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [condition, setCondition] = useState<ToyCondition>("good");
  const [description, setDescription] = useState("");
  const [checks, setChecks] = useState<boolean[]>(LISTING_CHECKLIST.map(() => false));
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  if (!ok) return null;

  const submit = () => {
    if (checks.some((c) => !c)) {
      setError("おうちのひとと いっしょに、ぜんぶ たしかめてね");
      return;
    }
    const e = run((s, actor, newId, now) =>
      createListingRequest(s, { childId: session.childId ?? "", name, category, condition, description, emoji }, actor, newId, now),
    );
    setError(e);
    if (!e) setDone(true);
  };

  if (done) {
    return (
      <ChildShell active="/child/mine/" badge={badge}>
        <div className="mt-10 text-center">
          <p className="text-7xl">{emoji}</p>
          <p className="mt-4 text-2xl font-bold">おうちのひとに みてもらおう</p>
          <p className="mt-2 text-lg text-gray-600">おうちのひとが いいよって いったら、みんなに みえるよ</p>
          <Link href="/child/mine/" className="mt-8 inline-block rounded-2xl bg-amber-500 px-6 py-4 text-lg font-bold text-white">
            わたしの おもちゃへ
          </Link>
        </div>
      </ChildShell>
    );
  }

  return (
    <ChildShell active="/child/mine/" badge={badge}>
      <Link href="/child/mine/" className="text-lg text-amber-700">← もどる</Link>
      <h1 className="mt-2 text-2xl font-bold">おもちゃを だす</h1>

      <section className="mt-4 rounded-3xl bg-white p-4">
        <h2 className="text-lg font-bold">① しゃしん（デモでは えを えらぶ）</h2>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {EMOJIS.map((e) => (
            <button
              key={e}
              onClick={() => setEmoji(e)}
              className={`rounded-2xl border-4 py-2 text-4xl ${emoji === e ? "border-amber-500 bg-amber-50" : "border-transparent bg-gray-50"}`}
              aria-pressed={emoji === e}
            >
              {e}
            </button>
          ))}
        </div>
      </section>

      <section className="mt-4 space-y-3 rounded-3xl bg-white p-4">
        <h2 className="text-lg font-bold">② おもちゃの こと</h2>
        <label className="block">
          <span>なまえ</span>
          <input className="mt-1 w-full rounded-xl border-2 border-amber-200 p-3 text-lg" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block">
          <span>しゅるい</span>
          <select className="mt-1 w-full rounded-xl border-2 border-amber-200 p-3 text-lg" value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <div>
          <span>じょうたい</span>
          <div className="mt-1 grid grid-cols-3 gap-2">
            {(Object.keys(conditionLabel) as ToyCondition[]).map((c) => (
              <button
                key={c}
                onClick={() => setCondition(c)}
                className={`rounded-xl p-2 text-sm ${condition === c ? "bg-amber-500 font-bold text-white" : "bg-gray-100"}`}
              >
                {conditionLabel[c]}
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span>せつめい（きず・よごれ・たりない ぶひん）</span>
          <textarea className="mt-1 w-full rounded-xl border-2 border-amber-200 p-3" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
      </section>

      <section className="mt-4 rounded-3xl bg-white p-4">
        <h2 className="text-lg font-bold">③ おうちのひとと たしかめよう</h2>
        <ul className="mt-2 space-y-2">
          {LISTING_CHECKLIST.map((c, i) => (
            <li key={c}>
              <label className="flex items-start gap-3 rounded-xl bg-gray-50 p-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 h-5 w-5 shrink-0"
                  checked={checks[i]}
                  onChange={(e) => setChecks(checks.map((v, j) => (j === i ? e.target.checked : v)))}
                />
                {c}
              </label>
            </li>
          ))}
        </ul>
      </section>

      <div className="mt-4">
        <ErrorText error={error} />
      </div>
      <button onClick={submit} className="mt-4 w-full rounded-3xl bg-amber-500 py-5 text-2xl font-bold text-white shadow active:scale-95">
        おうちのひとに みてもらう
      </button>
    </ChildShell>
  );
}
