"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DEMO_PARENT_PIN, type Listing } from "@toy/shared";
import { useStore } from "@/lib/demo-store";

/** その画面のモードかどうかを確かめる。違えば移動する（本番ではサーバー側でも確かめる。NFR-SE-03） */
export function useRequireMode(mode: "parent" | "child") {
  const { session } = useStore();
  const router = useRouter();
  const ok = session.mode === mode;
  useEffect(() => {
    if (!ok) router.replace(session.mode === "child" ? "/demo/child/" : "/demo/parent/");
  }, [ok, router, session.mode]);
  return ok;
}

/** ロゴ。1文字ずつ色を変える */
export function Logo({ size = "md" }: { size?: "md" | "lg" }) {
  const colors = ["text-cherry", "text-sun-deep", "text-sky-deep", "text-leaf", "text-tangerine"];
  const text = "Toy or Toy";
  let i = 0;
  return (
    <span className={`font-extrabold tracking-tight ${size === "lg" ? "text-5xl" : "text-2xl"}`} aria-label={text}>
      {text.split("").map((ch, k) =>
        ch === " " ? (
          <span key={k}> </span>
        ) : (
          <span key={k} aria-hidden className={`${colors[i++ % colors.length]} inline-block [text-shadow:2px_2px_0_var(--color-ink)] ${k % 2 ? "-rotate-3" : "rotate-3"}`}>
            {ch}
          </span>
        ),
      )}
    </span>
  );
}

const TILE_COLORS = ["bg-sun-light", "bg-sky-light", "bg-cherry-light", "bg-leaf-light", "bg-tangerine-light"];

function tileColor(seed: string): string {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TILE_COLORS[h % TILE_COLORS.length];
}

/** おもちゃの写真の代わり（プロトタイプでは絵文字）。おもちゃごとに背景の色を変える */
export function ToyEmoji({ listing, size = "md" }: { listing: Pick<Listing, "emoji" | "id">; size?: "sm" | "md" | "lg" }) {
  const cls = {
    sm: "h-14 w-14 text-3xl rounded-xl border-2",
    md: "h-28 w-full text-6xl rounded-2xl border-[3px]",
    lg: "h-56 w-full text-[7rem] rounded-3xl border-[3px]",
  }[size];
  return (
    <div className={`flex shrink-0 items-center justify-center border-ink ${tileColor(listing.id)} ${cls}`} aria-hidden>
      {listing.emoji}
    </div>
  );
}

/** 「ありません」の表示。中身のあるカードより目立たないよう、点線の枠にする */
export function EmptyNote({ children, big = false }: { children: ReactNode; big?: boolean }) {
  return (
    <p className={`rounded-3xl border-[3px] border-dashed border-line bg-white/70 text-center font-bold text-ink-soft ${big ? "p-6 text-lg" : "p-4 text-sm"}`}>
      {children}
    </p>
  );
}

export function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="flex items-start gap-2 rounded-2xl border-[3px] border-cherry bg-cherry-light p-3 text-sm font-bold text-cherry-deep">
      <span aria-hidden>⚠️</span>
      {error}
    </p>
  );
}

/** 見本の操作（保護者モードでだけ表示）：家庭の切り替えと、最初に戻す */
export function DemoBar() {
  const { state, session, setSession, reset } = useStore();
  const router = useRouter();
  return (
    <div className="flex items-center gap-2 border-b-[3px] border-ink bg-ink px-3 py-2 text-xs text-white">
      <span className="shrink-0 font-bold">見本の家庭</span>
      <select
        aria-label="見本の家庭を切り替える"
        className="min-h-9 min-w-0 flex-1 rounded-lg bg-white px-2 text-ink"
        value={session.familyId}
        onChange={(e) => {
          setSession({ familyId: e.target.value, mode: "parent" });
          router.push("/demo/parent/");
        }}
      >
        {state.families.map((f) => (
          <option key={f.id} value={f.id}>
            {f.displayName}
          </option>
        ))}
      </select>
      <button
        className="min-h-9 shrink-0 rounded-lg bg-white/20 px-3"
        onClick={() => {
          if (confirm("見本のデータを最初の状態に戻しますか？")) {
            reset();
            router.push("/demo/parent/");
          }
        }}
      >
        最初に戻す
      </button>
    </div>
  );
}

/** 保護者モードに戻るときの PIN の入力（FR-013, D-043）。見本では固定の PIN */
export function ParentGate({ onClose }: { onClose: () => void }) {
  const { session, setSession } = useStore();
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  const press = (d: string) => {
    setError(null);
    const next = (pin + d).slice(0, 4);
    setPin(next);
    if (next.length === 4) {
      if (next !== DEMO_PARENT_PIN) {
        setError("PIN が違います");
        setPin("");
        return;
      }
      setSession({ familyId: session.familyId, mode: "parent" });
      router.push("/demo/parent/");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 sm:items-center" role="dialog" aria-modal aria-labelledby="gate-title">
      <div className="toy-card w-full max-w-md rounded-b-none p-6 sm:rounded-b-3xl">
        <h2 id="gate-title" className="text-xl font-extrabold">保護者の確認</h2>
        <p className="mt-1 text-sm text-ink-soft">PIN を入力してください（見本では {DEMO_PARENT_PIN}）</p>
        <div className="mt-4 flex justify-center gap-3" aria-label={`${pin.length}けた入力済み`}>
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={`h-5 w-5 rounded-full border-[3px] border-ink ${i < pin.length ? "bg-sky-deep" : "bg-white"}`} />
          ))}
        </div>
        <div className="mt-3 min-h-6">
          <ErrorText error={error} />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-3">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
            <button key={d} className="toy-btn text-2xl" onClick={() => press(d)}>
              {d}
            </button>
          ))}
          <button className="toy-btn text-sm" onClick={onClose}>
            やめる
          </button>
          <button className="toy-btn text-2xl" onClick={() => press("0")}>
            0
          </button>
          <button className="toy-btn text-sm" onClick={() => setPin(pin.slice(0, -1))} aria-label="1文字消す">
            ⌫
          </button>
        </div>
      </div>
    </div>
  );
}

const NAV = [
  { href: "/demo/child/", label: "さがす", icon: "🔍", color: "bg-sky" },
  { href: "/demo/child/favorites/", label: "すき", icon: "💛", color: "bg-sun" },
  { href: "/demo/child/inbox/", label: "とどいた", icon: "📮", color: "bg-cherry-light" },
  { href: "/demo/child/mine/", label: "わたしの", icon: "🎁", color: "bg-leaf-light" },
];

const LONG_PRESS_MS = 1000;

/** 保護者モードに戻るボタン。子供がうっかり押さないよう、1秒の長押しで PIN の入力を出す（D-044） */
function ParentButton({ onOpen }: { onOpen: () => void }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pressing, setPressing] = useState(false);
  const start = () => {
    setPressing(true);
    timer.current = setTimeout(() => {
      setPressing(false);
      onOpen();
    }, LONG_PRESS_MS);
  };
  const stop = () => {
    setPressing(false);
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  return (
    <button
      aria-label="おうちのひと（1びょう ながおし）"
      title="おうちのひと（ながおし）"
      className={`relative flex h-11 w-11 select-none items-center justify-center overflow-hidden rounded-full border-2 border-ink/40 bg-white/60 text-lg`}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        // キーボードでは Enter を押し続けると同じ扱いにする
        if ((e.key === "Enter" || e.key === " ") && !e.repeat) start();
      }}
      onKeyUp={stop}
    >
      {/* 長押しの進み具合 */}
      <span
        aria-hidden
        className="toy-press-fill absolute inset-x-0 bottom-0 bg-sun"
        style={{ height: pressing ? "100%" : "0%", transition: pressing ? `height ${LONG_PRESS_MS}ms linear` : "none" }}
      />
      <span className="relative">🔒</span>
    </button>
  );
}

/** 子供モードの共通の枠。上に子供の名前と保護者に戻るボタン、下にナビゲーション */
export function ChildShell({ active, children, badge = 0 }: { active: string; children: ReactNode; badge?: number }) {
  const { state, session } = useStore();
  const [gate, setGate] = useState(false);
  const child = state.children.find((c) => c.id === session.childId);
  return (
    <div className="bg-pop-dots flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b-[3px] border-ink bg-sky px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="flex h-12 w-12 items-center justify-center rounded-full border-[3px] border-ink bg-white text-3xl">{child?.avatar}</span>
          <span className="text-xl font-extrabold">{child?.nickname}</span>
        </div>
        <ParentButton onOpen={() => setGate(true)} />
      </header>
      <main className="flex-1 p-4 pb-32">{children}</main>
      <nav className="fixed inset-x-0 bottom-0 mx-auto grid max-w-md grid-cols-4 gap-1 border-t-[3px] border-ink bg-white px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {NAV.map((n) => {
          const on = active === n.href;
          return (
            <Link
              key={n.href}
              href={n.href}
              aria-current={on ? "page" : undefined}
              className={`relative flex min-h-16 flex-col items-center justify-center rounded-2xl text-sm font-bold ${on ? `${n.color} border-[3px] border-ink` : "text-ink-soft"}`}
            >
              <span className="text-3xl leading-none">{n.icon}</span>
              {n.label}
              {n.href === "/demo/child/inbox/" && badge > 0 && (
                <span className="absolute -top-1 right-2 flex h-7 w-7 items-center justify-center rounded-full border-2 border-ink bg-cherry text-sm font-extrabold text-white">
                  {badge}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      {gate && <ParentGate onClose={() => setGate(false)} />}
    </div>
  );
}

/** 子供の画面で、返事が必要な申請の数（「とどいた」のバッジ） */
export function useInboxCount(): number {
  const { state, session } = useStore();
  return state.exchanges.filter((e) => e.partnerChildId === session.childId && e.status === "pending_partner_child").length;
}

/** 子供の画面の見出し */
export function ChildTitle({ children }: { children: ReactNode }) {
  return <h1 className="inline-block rounded-2xl border-[3px] border-ink bg-white px-4 py-1 text-2xl font-extrabold shadow-[3px_3px_0_var(--color-ink)]">{children}</h1>;
}
