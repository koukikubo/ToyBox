"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChildEmpty, ChildShell, ChildTitle, RequireChild, ToyGrid } from "@/components/child-shell";
import { ErrorText, Loading } from "@/components/ui";
import { api, errorMessage, type Category, type Child, type ListingCard, type Page } from "@/lib/api";
import { CATEGORY_ICON } from "@/lib/icons";

/** C-01 さがす（FR-030〜032）。同じ地域の、ほかの家庭のおもちゃ */
export default function ChildHome() {
  return <RequireChild>{({ child }) => <Search child={child} />}</RequireChild>;
}

function Search({ child }: { child: Child }) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [cat, setCat] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<ListingCard[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ items: Category[] }>("/v1/categories")
      .then((r) => setCategories(r.items))
      .catch(() => undefined);
  }, []);

  // 文字を打つたびに呼ばないよう、少し待ってから探す
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 400);
    return () => clearTimeout(t);
  }, [q]);

  // 条件を変えたあとに、前の条件の応答が遅れて届いても使わない
  const generation = useRef(0);
  const load = useCallback(
    async (cursor: string | null) => {
      const mine = cursor ? generation.current : ++generation.current;
      const p = new URLSearchParams({ limit: "20" });
      if (query) p.set("q", query);
      if (cat) p.set("categoryId", cat);
      if (cursor) p.set("cursor", cursor);
      try {
        const r = await api<Page<ListingCard>>(`/v1/listings?${p}`);
        if (mine !== generation.current) return;
        setItems((prev) => (cursor && prev ? [...prev, ...r.items] : r.items));
        setNext(r.nextCursor);
        setError(null);
      } catch (e) {
        if (mine === generation.current) setError(errorMessage(e));
      }
    },
    [query, cat],
  );
  useEffect(() => {
    setItems(null);
    void load(null);
  }, [load]);

  return (
    <ChildShell child={child} active="/child/">
      <ChildTitle>おもちゃを さがそう</ChildTitle>
      <label className="mt-4 flex items-center gap-2 rounded-2xl border-[3px] border-ink bg-white px-3">
        <span aria-hidden className="text-2xl">🔍</span>
        <input
          className="min-h-14 w-full bg-transparent text-lg outline-none"
          placeholder="なまえで さがす"
          aria-label="なまえで さがす"
          value={q}
          maxLength={40}
          onChange={(e) => setQ(e.target.value)}
        />
      </label>
      <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-2">
        {[null, ...categories].map((c) => {
          const on = cat === (c?.id ?? null);
          return (
            <button
              key={c?.id ?? "all"}
              onClick={() => setCat(c?.id ?? null)}
              aria-pressed={on}
              className={`flex min-h-12 shrink-0 items-center gap-1 rounded-full border-[3px] border-ink px-4 text-base font-bold ${on ? "bg-sun shadow-[0_3px_0_var(--color-ink)]" : "bg-white"}`}
            >
              <span aria-hidden>{c ? (CATEGORY_ICON[c.name] ?? "✨") : "🌈"}</span>
              {c?.name ?? "ぜんぶ"}
            </button>
          );
        })}
      </div>
      <ErrorText error={error} />
      {!items ? (
        !error && <Loading />
      ) : items.length === 0 ? (
        <ChildEmpty icon="🙈">みつからなかったよ</ChildEmpty>
      ) : (
        <>
          <ToyGrid items={items} />
          {next && (
            <button className="toy-btn toy-btn-lg mt-5 w-full" onClick={() => void load(next)}>
              もっと みる
            </button>
          )}
        </>
      )}
    </ChildShell>
  );
}
