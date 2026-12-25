"use client";

import Link from "next/link";
import type { ReactNode } from "react";

/** ロゴ。1文字ずつ色を変える */
export function Logo({ size = "md" }: { size?: "md" | "lg" }) {
  // 落ち着いた見た目にするため、1色で、傾けない（D-069）。「or」だけ色を変える
  return (
    <span className={`font-bold tracking-tight text-ink ${size === "lg" ? "text-4xl" : "text-xl"}`}>
      Toy <span className="text-sky-deep">or</span> Toy
    </span>
  );
}

/** 「ありません」の表示。中身のあるカードより目立たないよう、点線の枠にする */
export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="col-span-full rounded-3xl border border-dashed border-line bg-white/70 p-4 text-center text-sm font-bold text-ink-soft">{children}</p>;
}

export function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="flex items-start gap-2 rounded-2xl border border-cherry bg-cherry-light p-3 text-sm font-bold text-cherry-deep">
      <span aria-hidden>⚠️</span>
      {error}
    </p>
  );
}

export function InfoText({ children }: { children: ReactNode }) {
  return <p className="rounded-2xl border border-sky-deep bg-sky-light p-3 text-sm font-bold">{children}</p>;
}

export function Loading() {
  return <div className="flex min-h-[50dvh] items-center justify-center font-bold text-ink-soft">よみこみちゅう…</div>;
}

/** 入力欄と、その説明・エラー */
export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="font-extrabold">{label}</span>
      {hint && <span className="mt-0.5 block text-xs text-ink-soft">{hint}</span>}
      <span className="mt-1 block">{children}</span>
      {error && <span className="mt-1 block text-sm font-bold text-cherry-deep">{error}</span>}
    </label>
  );
}

/** ログイン前の画面の枠 */
export function GuestPage({ title, children, back = "/" }: { title: string; children: ReactNode; back?: string }) {
  return (
    <div className="phone-column bg-pop-dots px-5 pb-12 pt-6">
      <Link href={back} className="toy-btn text-sm">← もどる</Link>
      <h1 className="mt-5 text-3xl font-extrabold">{title}</h1>
      <div className="mt-5 space-y-4">{children}</div>
    </div>
  );
}

/**
 * 保護者の画面の枠（上に家庭の名前と「保護者」の印）。
 * パソコンでは広く使う（D-069）。一覧の画面は wide、入力や詳しい内容の画面は読みやすい幅の narrow にする
 */
export function ParentPage({ title, household, children, back, width = "narrow" }: { title: string; household?: string; children: ReactNode; back?: string; width?: "wide" | "narrow" }) {
  return (
    <div className="bg-pop-stripes min-h-dvh pb-12">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 md:px-8">
          <div className="min-w-0">
            <Logo />
            {household && <p className="truncate text-sm font-bold text-ink-soft">{household}</p>}
          </div>
          <span className="toy-sticker shrink-0 bg-sky-light">👪 保護者</span>
        </div>
      </header>
      <main className={`mx-auto space-y-4 p-4 md:px-8 md:py-6 ${width === "wide" ? "max-w-6xl" : "max-w-3xl"}`}>
        {back && <Link href={back} className="toy-btn text-sm">← もどる</Link>}
        <h1 className="text-2xl font-extrabold">{title}</h1>
        {children}
      </main>
    </div>
  );
}

/** 4桁の PIN を押して入れるボタン（保護者モードに入るとき。P-11） */
export function PinPad({ length, onDigit, onBack, onCancel }: { length: number; onDigit: (d: string) => void; onBack: () => void; onCancel?: () => void }) {
  return (
    <div>
      <div className="flex justify-center gap-3" aria-label={`${length}けた入力済み`}>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`h-5 w-5 rounded-full border border-line ${i < length ? "bg-sky-deep" : "bg-white"}`} />
        ))}
      </div>
      <div className="mt-4 grid grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} type="button" className="toy-btn text-2xl" onClick={() => onDigit(d)}>
            {d}
          </button>
        ))}
        {onCancel ? (
          <button type="button" className="toy-btn text-sm" onClick={onCancel}>やめる</button>
        ) : (
          <span />
        )}
        <button type="button" className="toy-btn text-2xl" onClick={() => onDigit("0")}>0</button>
        <button type="button" className="toy-btn text-sm" onClick={onBack} aria-label="1文字消す">⌫</button>
      </div>
    </div>
  );
}

/** 復旧コードを見せる（D-051）。この画面でしか見られないことを伝え、控えたことを確かめる */
export function RecoveryCodeCard({ code, onDone, doneLabel }: { code: string; onDone: () => void; doneLabel: string }) {
  return (
    <div className="toy-card space-y-3 p-5">
      <p className="font-extrabold">🔑 復旧コード</p>
      <p className="text-sm">
        パスキーの入ったスマホをなくしたときに、このコードとメールアドレスでログインし直します。
        <strong>この画面でしか見られません。</strong>紙に書くか、パスワードの管理アプリに保存してください。
      </p>
      <p className="select-all rounded-2xl border border-line bg-sun-light p-3 text-center font-mono text-xl font-extrabold tracking-wider" translate="no">
        {code}
      </p>
      <CopyButton text={code} />
      <ConfirmAndGo label={doneLabel} onDone={onDone} />
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  return (
    <button
      type="button"
      className="toy-btn w-full text-sm"
      onClick={async (e) => {
        const b = e.currentTarget;
        try {
          await navigator.clipboard.writeText(text);
          b.textContent = "コピーしました";
        } catch {
          b.textContent = "コピーできませんでした。長押しで選んでください";
        }
      }}
    >
      コピーする
    </button>
  );
}

function ConfirmAndGo({ label, onDone }: { label: string; onDone: () => void }) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onDone();
      }}
      className="space-y-3"
    >
      <label className="flex items-start gap-2 text-sm font-bold">
        <input type="checkbox" required className="mt-0.5 h-5 w-5" />
        復旧コードを控えました
      </label>
      <button className="toy-btn toy-btn-lg toy-btn-blue w-full">{label}</button>
    </form>
  );
}
