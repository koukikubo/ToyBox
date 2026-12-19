"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { DEMO_PARENT_PIN, type Listing } from "@toy/shared";
import { useStore } from "@/lib/store";

/** 子供モードの画面かどうかを確かめる。違えば移動する（本番ではサーバー側でも確かめる。NFR-SE-03） */
export function useRequireMode(mode: "parent" | "child") {
  const { session } = useStore();
  const router = useRouter();
  const ok = session.mode === mode;
  useEffect(() => {
    if (!ok) router.replace(session.mode === "child" ? "/child/" : "/parent/");
  }, [ok, router, session.mode]);
  return ok;
}

export function ToyEmoji({ listing, size = "md" }: { listing: Pick<Listing, "emoji">; size?: "sm" | "md" | "lg" }) {
  const cls = { sm: "h-12 w-12 text-3xl", md: "h-24 w-full text-6xl", lg: "h-48 w-full text-9xl" }[size];
  return (
    <div className={`flex items-center justify-center rounded-2xl bg-amber-100 ${cls}`} aria-hidden>
      {listing.emoji}
    </div>
  );
}

export function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
      {error}
    </p>
  );
}

/** プロトタイプ用の表示。家庭の切り替えとリセット（保護者モードでだけ表示） */
export function DemoBar() {
  const { state, session, setSession, reset } = useStore();
  const router = useRouter();
  return (
    <div className="flex items-center gap-2 bg-gray-800 px-3 py-2 text-xs text-white">
      <span className="shrink-0 rounded bg-amber-400 px-1.5 py-0.5 font-bold text-gray-900">デモ</span>
      <label className="flex min-w-0 flex-1 items-center gap-1">
        <span className="shrink-0">家庭:</span>
        <select
          className="min-w-0 flex-1 rounded bg-gray-700 px-1 py-1"
          value={session.familyId}
          onChange={(e) => {
            setSession({ familyId: e.target.value, mode: "parent" });
            router.push("/parent/");
          }}
        >
          {state.families.map((f) => (
            <option key={f.id} value={f.id}>
              {f.displayName}
            </option>
          ))}
        </select>
      </label>
      <button
        className="shrink-0 rounded bg-gray-600 px-2 py-1"
        onClick={() => {
          if (confirm("デモのデータを最初の状態に戻しますか？")) {
            reset();
            router.push("/parent/");
          }
        }}
      >
        リセット
      </button>
    </div>
  );
}

/** 保護者モードに戻るときの確認（FR-013）。プロトタイプでは固定の暗証番号 */
export function ParentGate({ onClose }: { onClose: () => void }) {
  const { session, setSession } = useStore();
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal>
      <div className="w-full max-w-md rounded-t-3xl bg-white p-6 sm:rounded-3xl">
        <h2 className="text-lg font-bold">保護者の確認</h2>
        <p className="mt-1 text-sm text-gray-500">暗証番号を入力してください（デモでは {DEMO_PARENT_PIN}）</p>
        <input
          className="mt-4 w-full rounded-xl border border-gray-300 p-3 text-center text-2xl tracking-[0.5em]"
          inputMode="numeric"
          type="password"
          maxLength={4}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
          autoFocus
        />
        <div className="mt-2">
          <ErrorText error={error} />
        </div>
        <div className="mt-4 flex gap-3">
          <button className="flex-1 rounded-xl bg-gray-100 py-3" onClick={onClose}>
            もどる
          </button>
          <button
            className="flex-1 rounded-xl bg-gray-800 py-3 font-bold text-white"
            onClick={() => {
              if (pin !== DEMO_PARENT_PIN) {
                setError("暗証番号が違います");
                return;
              }
              setSession({ familyId: session.familyId, mode: "parent" });
              router.push("/parent/");
            }}
          >
            保護者モードへ
          </button>
        </div>
      </div>
    </div>
  );
}

const NAV = [
  { href: "/child/", label: "さがす", icon: "🔍" },
  { href: "/child/favorites/", label: "すき", icon: "💛" },
  { href: "/child/inbox/", label: "とどいた", icon: "📮" },
  { href: "/child/mine/", label: "わたしの", icon: "🎁" },
];

/** 子供モードの共通の枠。上に子供の名前と「おうちのひと」ボタン、下にナビゲーション */
export function ChildShell({ active, children, badge = 0 }: { active: string; children: ReactNode; badge?: number }) {
  const { state, session } = useStore();
  const [gate, setGate] = useState(false);
  const child = state.children.find((c) => c.id === session.childId);
  return (
    <div className="flex min-h-dvh flex-col bg-amber-50">
      <header className="sticky top-0 z-10 flex items-center justify-between bg-amber-400 px-4 py-3">
        <div className="flex items-center gap-2 text-lg font-bold">
          <span className="text-3xl">{child?.avatar}</span>
          <span>{child?.nickname}</span>
        </div>
        <button className="rounded-full bg-white/80 px-3 py-2 text-sm" onClick={() => setGate(true)}>
          おうちのひと
        </button>
      </header>
      <main className="flex-1 p-4 pb-28">{children}</main>
      <nav className="fixed inset-x-0 bottom-0 mx-auto grid max-w-md grid-cols-4 border-t border-amber-200 bg-white pb-[env(safe-area-inset-bottom)]">
        {NAV.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            className={`relative flex flex-col items-center py-2 text-sm ${active === n.href ? "font-bold text-amber-600" : "text-gray-500"}`}
          >
            <span className="text-3xl">{n.icon}</span>
            {n.label}
            {n.href === "/child/inbox/" && badge > 0 && (
              <span className="absolute right-5 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-red-500 text-xs font-bold text-white">
                {badge}
              </span>
            )}
          </Link>
        ))}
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
