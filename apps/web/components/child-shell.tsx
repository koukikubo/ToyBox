"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { schoolGrade } from "@toy/shared";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PinScreen } from "@/components/parent-gate";
import { Catchphrase, GradeContext, ToyName } from "@/components/toy-name";
import { Loading } from "@/components/ui";
import { useMe } from "@/lib/account";
import { api, childMode, type Child, type ChildExchange, type ListingCard, type Me, type Page } from "@/lib/api";
import { avatarEmoji } from "@/lib/avatar";

/**
 * 子供の画面を守る（11 §2.4）。保護者モードなら保護者の画面へ、子供が選ばれていなければ PIN を求める
 */
export function RequireChild({ children }: { children: (ctx: { me: Me; child: Child }) => ReactNode }) {
  const me = useMe();
  const router = useRouter();
  const [childId, setChildId] = useState<string | null | undefined>(undefined);
  useEffect(() => setChildId(childMode.get()), [me]);
  useEffect(() => {
    if (me?.mode === "parent") router.replace("/parent/");
  }, [me, router]);

  if (!me || childId === undefined || me.mode === "parent") return <Loading />;
  const child = me.children.find((c) => c.id === childId);
  if (!child) return <PinScreen />;
  // その子の学年で、まだ習っていない漢字によみがなを出す（D-058 ②）。生まれた月がなければ、すべてに出す
  const grade = child.birthMonth ? schoolGrade(child.birthMonth, new Date()) : 0;
  return <GradeContext.Provider value={grade}>{children({ me, child })}</GradeContext.Provider>;
}

const NAV = [
  { href: "/child/", label: "さがす", icon: "🔍", color: "bg-sky" },
  { href: "/child/favorites/", label: "すき", icon: "💛", color: "bg-sun" },
  { href: "/child/inbox/", label: "とどいた", icon: "📮", color: "bg-cherry-light" },
  { href: "/child/mine/", label: "わたしの", icon: "🎁", color: "bg-leaf-light" },
];

/** 返事が必要な申し込みの数（「とどいた」のバッジ） */
export function incomingCount(items: ChildExchange[]): number {
  return items.filter((e) => e.actions.includes("partner_child_accept")).length;
}

function useInboxBadge(skip: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (skip) return;
    api<Page<ChildExchange>>("/v1/exchanges?state=active&limit=50")
      .then((r) => setN(incomingCount(r.items)))
      .catch(() => undefined);
  }, [skip]);
  return n;
}

const LONG_PRESS_MS = 1000;

/** 保護者の画面へのボタン。子供がうっかり押さないよう、1秒の長押しで PIN の入力を出す（D-044） */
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
      className="relative flex h-11 w-11 select-none items-center justify-center overflow-hidden rounded-full border-2 border-ink/40 bg-white/60 text-lg"
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && !e.repeat) start();
      }}
      onKeyUp={stop}
    >
      <span
        aria-hidden
        className="absolute inset-x-0 bottom-0 bg-sun"
        style={{ height: pressing ? "100%" : "0%", transition: pressing ? `height ${LONG_PRESS_MS}ms linear` : "none" }}
      />
      <span className="relative">🔒</span>
    </button>
  );
}

/** 子供の画面の枠。上に子供の名前と保護者へのボタン、下にタブ（D-044） */
export function ChildShell({ child, active, badge, children }: { child: Child; active: string; badge?: number; children: ReactNode }) {
  const fetched = useInboxBadge(badge !== undefined);
  const count = badge ?? fetched;
  const [gate, setGate] = useState(false);
  if (gate) return <PinScreen onCancel={() => setGate(false)} />;
  return (
    <div className="bg-pop-dots flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b-[3px] border-ink bg-sky px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="flex h-12 w-12 items-center justify-center rounded-full border-[3px] border-ink bg-white text-3xl" aria-hidden>
            {avatarEmoji(child.avatar)}
          </span>
          <span className="text-xl font-extrabold">{child.nickname}</span>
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
              <span className="text-3xl leading-none" aria-hidden>{n.icon}</span>
              {n.label}
              {n.href === "/child/inbox/" && count > 0 && (
                <span className="absolute -top-1 right-2 flex h-7 w-7 items-center justify-center rounded-full border-2 border-ink bg-cherry text-sm font-extrabold text-white">
                  {count}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

/** 子供の画面の見出し */
export function ChildTitle({ children }: { children: ReactNode }) {
  return (
    <h1 className="inline-block rounded-2xl border-[3px] border-ink bg-white px-4 py-1 text-2xl font-extrabold shadow-[3px_3px_0_var(--color-ink)]">
      {children}
    </h1>
  );
}

const TILE_COLORS = ["bg-sun-light", "bg-sky-light", "bg-cherry-light", "bg-leaf-light", "bg-tangerine-light"];

function tileColor(seed: string): string {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TILE_COLORS[h % TILE_COLORS.length];
}

/** おもちゃの写真。写真がないときは色のついた枠だけ */
export function ToyPhoto({ id, url, alt = "", size = "md" }: { id: string; url: string | null; alt?: string; size?: "sm" | "md" | "lg" }) {
  const cls = {
    sm: "h-14 w-14 rounded-xl border-2",
    md: "aspect-square w-full rounded-2xl border-[3px]",
    lg: "aspect-square w-full rounded-3xl border-[3px]",
  }[size];
  return (
    <div className={`flex shrink-0 items-center justify-center overflow-hidden border-ink ${tileColor(id)} ${cls}`}>
      {url ? (
        // 写真は API から配る（D-051）。静的出力なので next/image の変換は使わない
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={alt} loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <span className="text-4xl" aria-hidden>🧸</span>
      )}
    </div>
  );
}

/** 子供向けの「ないよ」の表示 */
export function ChildEmpty({ icon, children }: { icon: string; children: ReactNode }) {
  return (
    <div className="mt-8 rounded-3xl border-[3px] border-dashed border-line bg-white/70 p-6 text-center">
      <p className="text-5xl" aria-hidden>{icon}</p>
      <p className="mt-2 text-lg font-bold">{children}</p>
    </div>
  );
}

/** おもちゃの一覧（2列） */
export function ToyGrid({ items }: { items: ListingCard[] }) {
  return (
    <ul className="mt-3 grid grid-cols-2 gap-4">
      {items.map((l) => (
        <li key={l.id}>
          <Link href={`/child/toy/?id=${l.id}`} className="toy-card block p-2.5 transition active:translate-y-1">
            <ToyPhoto id={l.id} url={l.coverImageUrl} />
            <Catchphrase value={l.catchphrase} until={l.availableUntil} className="mt-2 text-sm" />
            <p className="mt-1 line-clamp-2 min-h-12 text-base font-extrabold leading-snug"><ToyName name={l.name} reading={l.nameReading} /></p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
